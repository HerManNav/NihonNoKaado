import DeckSyncCore from "../deck-sync-core.js";
import { HttpError, MAX_BODY_BYTES, digest, googleFetch, randomKey, readJson } from "./protocol.mjs";

const DRIVE_API = "https://www.googleapis.com/drive/v3/files";
const DRIVE_UPLOAD = "https://www.googleapis.com/upload/drive/v3/files";
const FOLDER_NAME = "JapanCards";
const FOLDER_TYPE = "application/vnd.google-apps.folder";
const JSON_TYPE = "application/json";
const FIELDS = "id,name,mimeType,parents,trashed,description,appProperties,modifiedTime";
const FOLDER_QUERY = `'root' in parents and name = '${FOLDER_NAME}' and mimeType = '${FOLDER_TYPE}' and trashed = false and appProperties has { key='japanCardsSync' and value='folder-v1' }`;
const removedDeckKey = hash => `drive:removed:${hash}`;

function isOwned(file, type) {
  return file && !file.trashed && file.appProperties?.japanCardsSync === type;
}

function deckMetadata(file) {
  if (!isOwned(file, "deck-v1")) return null;
  try {
    const data = JSON.parse(file.description);
    if (typeof data?.deckId !== "string" || typeof data?.name !== "string") return null;
    return {
      deckId: data.deckId,
      name: data.name,
      cardCount: Number(file.appProperties.cardCount) || 0,
      updatedAt: typeof file.modifiedTime === "string" ? file.modifiedTime : null,
    };
  } catch {
    return null;
  }
}

function usableName(name) {
  return typeof name === "string" ? name.replace(/[\u0000-\u001f\u007f]/g, "").trim().slice(0, 120) : "";
}

export class DriveFiles {
  constructor(storage, upstream, accessToken) {
    this.storage = storage;
    this.upstream = upstream;
    this.accessToken = accessToken;
  }

  async request(url, init, acceptedStatuses = []) {
    const headers = new Headers(init?.headers);
    headers.set("Authorization", `Bearer ${this.accessToken}`);
    const response = await googleFetch(this.upstream, url, { ...init, headers });
    if (response.ok || acceptedStatuses.includes(response.status)) return response;
    if (response.status === 401) throw new HttpError(401, "drive_token_expired");
    if (response.status === 403) {
      const error = await response.json().catch(() => null);
      const reason = error?.error?.errors?.[0]?.reason;
      if (reason === "storageQuotaExceeded") throw new HttpError(507, "drive_storage_full");
      if (reason !== "rateLimitExceeded" && reason !== "userRateLimitExceeded") {
        throw new HttpError(403, "drive_access_denied");
      }
    }
    throw new HttpError(503, "drive_unavailable");
  }

  async list(query) {
    const url = new URL(DRIVE_API);
    url.search = new URLSearchParams({ q: query, spaces: "drive", fields: `nextPageToken,incompleteSearch,files(${FIELDS})`, pageSize: "1000" });
    const files = [];
    do {
      const response = await this.request(url);
      const page = await response.json();
      if (page.incompleteSearch || !Array.isArray(page.files)) throw new HttpError(503, "drive_unavailable");
      files.push(...page.files);
      if (!page.nextPageToken) return files;
      url.searchParams.set("pageToken", page.nextPageToken);
    } while (true);
  }

  async lookup(fileId) {
    const response = await this.request(`${DRIVE_API}/${encodeURIComponent(fileId)}?fields=${encodeURIComponent(FIELDS)}`, undefined, [404]);
    return response.status === 404 ? null : response.json();
  }

  async locate(key, query, isMatch) {
    let pointer = await this.storage.get(key);
    if (pointer) {
      const existing = await this.lookup(pointer.id);
      if (existing && isMatch(existing, pointer.parent)) {
        if (!pointer.parent) await this.remember(key, existing);
        return { file: existing };
      }
      if (existing || pointer.parent) {
        await this.storage.delete(key);
        pointer = null;
      }
    }
    const files = (await this.list(query)).filter((file) => isMatch(file));
    if (files.length > 1) throw new HttpError(409, "drive_duplicate_files");
    if (files.length === 1) {
      await this.remember(key, files[0]);
      return { file: files[0] };
    }
    return { reservedId: pointer?.id };
  }

  async remember(key, file) {
    await this.storage.put(key, { id: file.id, parent: file.parents?.[0] });
  }

  async reserve(key, reservedId) {
    if (reservedId) return reservedId;
    const response = await this.request(`${DRIVE_API}/generateIds?count=1&space=drive`);
    const { ids } = await response.json();
    if (!ids?.[0]) throw new HttpError(503, "drive_unavailable");
    await this.storage.put(key, { id: ids[0] });
    return ids[0];
  }

  async folder(create = false) {
    const key = "drive:folder";
    const matchesFolder = (file, parent) => isOwned(file, "folder-v1")
      && file.name === FOLDER_NAME && file.mimeType === FOLDER_TYPE && (!parent || file.parents?.includes(parent));
    const { file, reservedId } = await this.locate(key, FOLDER_QUERY, matchesFolder);
    if (file || !create) return file;
    const id = await this.reserve(key, reservedId);
    const response = await this.request(`${DRIVE_API}?fields=${encodeURIComponent(FIELDS)}`, {
      method: "POST",
      headers: { "Content-Type": JSON_TYPE },
      body: JSON.stringify({ id, name: FOLDER_NAME, mimeType: FOLDER_TYPE, parents: ["root"], appProperties: { japanCardsSync: "folder-v1" } }),
    }, [409]);
    const created = response.status === 409 ? await this.lookup(id) : await response.json();
    if (!matchesFolder(created)) throw new HttpError(503, "drive_unavailable");
    await this.remember(key, created);
    return created;
  }

  queryDecks(folderId) {
    const escapedFolderId = folderId.replaceAll("\\", "\\\\").replaceAll("'", "\\'");
    return `'${escapedFolderId}' in parents and trashed = false and appProperties has { key='japanCardsSync' and value='deck-v1' }`;
  }

  async listDecks() {
    const folder = await this.folder();
    if (!folder) return [];
    const decks = (await this.list(this.queryDecks(folder.id))).map(deckMetadata).filter(Boolean);
    return decks.sort((left, right) => left.name.localeCompare(right.name) || left.deckId.localeCompare(right.deckId));
  }

  async locateDeck(folderId, hash, key) {
    const query = `${this.queryDecks(folderId)} and appProperties has { key='deckKey' and value='${hash}' }`;
    return this.locate(key, query, (file) => isOwned(file, "deck-v1") && file.parents?.includes(folderId)
      && file.appProperties.deckKey === hash);
  }

  async readDeck(file, deckId) {
    const metadata = deckMetadata(file);
    if (metadata?.deckId !== deckId) throw new HttpError(409, "drive_deck_invalid");
    const response = await this.request(`${DRIVE_API}/${encodeURIComponent(file.id)}?alt=media`);
    const deck = await readJson(response).catch(() => null);
    if (!DeckSyncCore.validate(deck) || deck.deckId !== deckId) {
      throw new HttpError(409, "drive_deck_invalid");
    }
    return { deck, name: metadata.name };
  }

  async getDeck(deckId) {
    const hash = await digest(deckId);
    const folder = await this.folder();
    const { file } = folder ? await this.locateDeck(folder.id, hash, `drive:deck:${folder.id}:${hash}`) : {};
    if (!file) {
      if (await this.storage.get(removedDeckKey(hash))) throw new HttpError(410, "deck_removed");
      throw new HttpError(404, "deck_not_found");
    }
    return this.readDeck(file, deckId);
  }

  async trashDeck(deckId, notify) {
    const hash = await digest(deckId);
    const removed = removedDeckKey(hash);
    const folder = await this.folder();
    const key = folder && `drive:deck:${folder.id}:${hash}`;
    const { file } = folder ? await this.locateDeck(folder.id, hash, key) : {};
    if (file) {
      if (deckMetadata(file)?.deckId !== deckId) throw new HttpError(409, "drive_deck_invalid");
      // Record the removal before mutating Drive, including when its response is lost.
      await this.storage.put(removed, true);
      await this.request(`${DRIVE_API}/${encodeURIComponent(file.id)}?fields=id,trashed`, {
        method: "PATCH",
        headers: { "Content-Type": JSON_TYPE },
        body: JSON.stringify({ trashed: true }),
      });
    } else if (!await this.storage.get(removed)) {
      throw new HttpError(404, "deck_not_found");
    }
    if (key) await this.storage.delete(`pending:${key}`);
    notify(deckId);
  }

  async upload(file, metadata, deckJson) {
    const updatePath = file ? `/${encodeURIComponent(file.id)}` : "";
    const method = file ? "PATCH" : "POST";
    const fields = encodeURIComponent(FIELDS);
    const size = new TextEncoder().encode(deckJson).byteLength;
    if (size > MAX_BODY_BYTES) throw new HttpError(413, "deck_too_large");
    if (size <= 5_000_000) {
      const boundary = `JapanCards-${randomKey()}`;
      const body = `--${boundary}\r\nContent-Type: application/json; charset=UTF-8\r\n\r\n${JSON.stringify(metadata)}\r\n--${boundary}\r\nContent-Type: application/json\r\n\r\n${deckJson}\r\n--${boundary}--\r\n`;
      return this.request(`${DRIVE_UPLOAD}${updatePath}?uploadType=multipart&fields=${fields}`, {
        method, headers: { "Content-Type": `multipart/related; boundary=${boundary}` }, body,
      }, [409]);
    }
    const start = await this.request(`${DRIVE_UPLOAD}${updatePath}?uploadType=resumable&fields=${fields}`, {
      method,
      headers: { "Content-Type": JSON_TYPE, "X-Upload-Content-Type": JSON_TYPE, "X-Upload-Content-Length": String(size) },
      body: JSON.stringify(metadata),
    }, [409]);
    if (start.status === 409) return start;
    const location = start.headers.get("Location");
    if (!location || new URL(location).origin !== "https://www.googleapis.com") throw new HttpError(503, "drive_unavailable");
    return this.request(location, { method: "PUT", headers: { "Content-Type": JSON_TYPE }, body: deckJson }, [409]);
  }

  async sync(incoming, name, notify) {
    const { deckId } = incoming;
    const hash = await digest(deckId);
    const removed = await this.storage.get(removedDeckKey(hash));
    const folder = await this.folder(!removed);
    if (!folder) throw new HttpError(410, "deck_removed");
    const key = `drive:deck:${folder.id}:${hash}`;
    const pending = `pending:${key}`;
    const { file, reservedId } = await this.locateDeck(folder.id, hash, key);
    if (removed && !file) throw new HttpError(410, "deck_removed");
    const remote = file ? await this.readDeck(file, deckId) : null;
    const deck = DeckSyncCore.merge(remote?.deck ?? null, incoming);
    const deckJson = JSON.stringify(deck);
    const suppliedName = usableName(name);
    const title = remote?.name || suppliedName || "JapanCards deck";
    if (!remote || JSON.stringify(remote.deck) !== deckJson || title !== remote.name) {
      const id = file?.id ?? await this.reserve(key, reservedId);
      const metadata = {
        name: `${title}.json`,
        description: JSON.stringify({ deckId, name: title }),
        appProperties: { japanCardsSync: "deck-v1", deckKey: hash, cardCount: String(DeckSyncCore.materialize(deck).length) },
      };
      if (!file) Object.assign(metadata, { id, parents: [folder.id], mimeType: JSON_TYPE });
      await this.storage.put(pending, true);
      const response = await this.upload(file, metadata, deckJson);
      if (response.status === 409) {
        // A prior create may have reached Drive even if the request failed locally.
        // The retry reads and merges the reserved file before writing anything.
        throw new HttpError(503, "drive_unavailable");
      }
      await this.remember(key, await response.json());
    }
    if (await this.storage.get(pending)) {
      notify(deckId);
      await this.storage.delete(pending);
    }
    return { deck, name: title };
  }
}
