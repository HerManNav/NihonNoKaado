(function exposeDeckSyncCore(root, factory) {
  if (typeof module === "object" && module.exports) {
    module.exports = factory(require("./deck-core.js"));
  } else {
    root.JapaneseCardsDeckSyncCore = factory(root.JapaneseCardsCore);
  }
})(globalThis, function createDeckSyncCore({ normalizeWordMeanings }) {
  const VERSION = 1;
  const CONTROL_CHARACTERS = /[\u0000-\u001f\u007f]/;
  const ACTOR_ID = /^[A-Za-z0-9._:-]{1,128}$/;
  const FIELDS = ["japanese", "hiragana", "content", "position"];

  function isDeckId(value) {
    return typeof value === "string" && value.length > 0 && value.length <= 200 && !CONTROL_CHARACTERS.test(value);
  }

  function isSyncId(value) {
    return typeof value === "string" && value.length <= 1024 && !CONTROL_CHARACTERS.test(value)
      && /^(?:card|long-card):.+:[1-9]\d*$/s.test(value);
  }

  function cardIdBase(card) {
    const word = card.japanese.trim().normalize("NFC").toLowerCase();
    const escaped = JSON.stringify(word).slice(1, -1);
    if (escaped.length > 0 && escaped.length <= 960 && !CONTROL_CHARACTERS.test(escaped)) return `card:${escaped}`;

    // Keep arbitrarily long imported headwords from creating oversized record keys.
    let hash = 14695981039346656037n;
    for (let index = 0; index < word.length; index += 1) {
      hash = BigInt.asUintN(64, (hash ^ BigInt(word.charCodeAt(index))) * 1099511628211n);
    }
    return `long-card:${hash.toString(16)}`;
  }

  function assignIds(cards, preferredIds) {
    const reserved = new Set();
    const occurrences = new Map();
    const ids = preferredIds.map((id) => {
      if (!isSyncId(id) || reserved.has(id)) return null;
      reserved.add(id);
      return id;
    });
    return cards.map((card, index) => {
      let id = ids[index];
      if (!id) {
        const base = cardIdBase(card);
        let occurrence = occurrences.get(base) || 0;
        do {
          occurrence += 1;
          id = `${base}:${occurrence}`;
        } while (reserved.has(id));
        occurrences.set(base, occurrence);
        reserved.add(id);
      }
      return card.syncId === id ? card : { ...card, syncId: id };
    });
  }

  function identifyCards(previousCards, nextCards) {
    const previous = assignIds(previousCards, previousCards.map((card) => card.syncId));
    if (nextCards === undefined) return previous;

    const previousIds = new Map();
    for (const card of previous) {
      if (card.id === undefined || card.id === null) continue;
      previousIds.set(card.id, previousIds.has(card.id) ? null : card.syncId);
    }
    return assignIds(nextCards, nextCards.map((card) => previousIds.get(card.id) || card.syncId));
  }

  function cardFields(card) {
    const meanings = Array.isArray(card.meanings) ? card.meanings : [card.english];
    return {
      japanese: card.japanese,
      hiragana: card.hiragana || "",
      content: meanings.map((meaning, index) => {
        const example = card.examples?.[index];
        const romaji = example?.romaji || "";
        const annotations = normalizeWordMeanings(example?.wordMeanings, romaji);
        return [meaning, {
          romaji,
          hiragana: example?.hiragana || "",
          english: example?.english || "",
          ...(annotations ? { wordMeanings: annotations } : {}),
        }];
      }),
    };
  }

  function liveRecord(card, position, clock, actor) {
    const fields = cardFields(card);
    return {
      presence: [clock, actor, true],
      japanese: [clock, actor, fields.japanese],
      hiragana: [clock, actor, fields.hiragana],
      content: [clock, actor, fields.content],
      position: [clock, actor, position],
    };
  }

  function compare(left, right) {
    return left < right ? -1 : left > right ? 1 : 0;
  }

  function sortedRecords(entries) {
    return Object.fromEntries([...entries].sort(([left], [right]) => compare(left, right)));
  }

  function snapshot(deckId, cards) {
    if (!isDeckId(deckId)) throw new TypeError("Invalid sync deck ID.");
    const entries = identifyCards(cards).map((card, index) => [card.syncId, liveRecord(card, index, 0, "")]);
    return { version: VERSION, deckId, clock: 0, records: sortedRecords(entries) };
  }

  function insertionPositions(next, isInsertion, records) {
    const positions = new Map();
    let previousPosition;
    let index = 0;
    while (index < next.length) {
      const { syncId } = next[index];
      if (!isInsertion(syncId)) {
        const position = records[syncId]?.position?.[2];
        if (position !== undefined) previousPosition = position;
        index += 1;
        continue;
      }

      const start = index;
      while (index < next.length && isInsertion(next[index].syncId)) index += 1;
      const followingPosition = records[next[index]?.syncId]?.position?.[2];
      const count = index - start;
      if (previousPosition === undefined) {
        previousPosition = followingPosition === undefined ? -1 : followingPosition - count - 1;
      }
      const step = followingPosition > previousPosition ? (followingPosition - previousPosition) / (count + 1) : 1;
      for (let offset = 0; offset < count; offset += 1) {
        positions.set(next[start + offset].syncId, previousPosition + step * (offset + 1));
      }
    }
    return positions;
  }

  function recordChanges(state, previousCards, nextCards, actor) {
    if (typeof actor !== "string" || !ACTOR_ID.test(actor)) throw new TypeError("Invalid sync actor ID.");
    const previous = identifyCards(previousCards);
    const next = identifyCards(previous, nextCards);
    const before = new Map(previous.map((card) => [card.syncId, card]));
    const after = new Set(next.map((card) => card.syncId));
    const updates = new Map();
    const { records } = state;
    const clock = state.clock + 1;
    const isInsertion = (id) => !before.has(id) || !records[id];
    const positions = insertionPositions(next, isInsertion, records);

    for (const id of before.keys()) {
      if (!after.has(id) && records[id]?.presence[2]) updates.set(id, { presence: [clock, actor, false] });
    }
    for (const card of next) {
      const { syncId } = card;
      if (isInsertion(syncId)) {
        updates.set(syncId, liveRecord(card, positions.get(syncId), clock, actor));
        continue;
      }
      const current = records[syncId];
      const previousCard = before.get(syncId);
      if (!current.presence[2] || previousCard === card) continue;
      const previousFields = cardFields(previousCard);
      const fields = cardFields(card);
      for (const field of ["japanese", "hiragana", "content"]) {
        if (JSON.stringify(fields[field]) === JSON.stringify(previousFields[field])) continue;
        if (!updates.has(syncId)) updates.set(syncId, { ...current });
        updates.get(syncId)[field] = [clock, actor, fields[field]];
      }
    }
    if (!updates.size) return state;
    if (!Number.isSafeInteger(clock)) throw new RangeError("Deck sync clock overflow.");
    const entries = new Map(Object.entries(records));
    for (const [id, record] of updates) entries.set(id, record);
    return { version: VERSION, deckId: state.deckId, clock, records: sortedRecords(entries) };
  }

  function compareStamps(left, right) {
    return compare(left[0], right[0]) || compare(left[1], right[1]);
  }

  function chooseField(left, right) {
    if (left === right) return left;
    const stamp = compareStamps(left, right);
    if (stamp) return stamp > 0 ? left : right;
    if (typeof left[2] === "number") return left[2] <= right[2] ? left : right;
    return compare(JSON.stringify(left[2]), JSON.stringify(right[2])) >= 0 ? left : right;
  }

  function mergeRecord(left, right) {
    if (!left || !right) return left || right;
    const generation = compareStamps(left.presence, right.presence);
    if (generation) return generation > 0 ? left : right;
    // Field edits belong to one card generation. Delete and re-add replace that generation.
    if (!left.presence[2] || !right.presence[2]) return left.presence[2] ? right : left;
    return {
      presence: left.presence,
      ...Object.fromEntries(FIELDS.map((field) => [field, chooseField(left[field], right[field])])),
    };
  }

  function merge(left, right) {
    if (!left || !right) return left || right;
    if (left.deckId !== right.deckId) throw new Error("Cannot merge different decks.");
    const ids = new Set([...Object.keys(left.records), ...Object.keys(right.records)]);
    const entries = [...ids].map((id) => [id, mergeRecord(left.records[id], right.records[id])]);
    return { version: VERSION, deckId: left.deckId, clock: Math.max(left.clock, right.clock), records: sortedRecords(entries) };
  }

  function materialize(state) {
    return Object.entries(state.records)
      .filter(([, record]) => record.presence[2])
      .sort(([leftId, left], [rightId, right]) => compare(left.position[2], right.position[2]) || compare(leftId, rightId))
      .map(([syncId, record]) => {
        const content = record.content[2];
        return {
          id: syncId,
          syncId,
          japanese: record.japanese[2],
          hiragana: record.hiragana[2],
          english: content[0][0],
          meanings: content.map(([meaning]) => meaning),
          examples: content.map(([, example]) => example),
        };
      });
  }

  const isObject = (value) => value !== null && typeof value === "object" && !Array.isArray(value);
  const isString = (value) => typeof value === "string";
  const isNonemptyString = (value) => isString(value) && Boolean(value.trim());

  function validExample(example) {
    if (!isObject(example) || !isString(example.romaji) || !isString(example.hiragana) || !isString(example.english)) return false;
    if (example.wordMeanings === undefined) return Object.keys(example).length === 3;
    const annotations = normalizeWordMeanings(example.wordMeanings, example.romaji);
    return Object.keys(example).length === 4 && annotations !== null
      && annotations.every((annotation, index) => {
        const keys = Object.keys(annotation);
        const original = example.wordMeanings[index];
        return Object.keys(original).length === keys.length && keys.every((key) => original[key] === annotation[key]);
      });
  }

  function validContent(content) {
    return Array.isArray(content) && content.length > 0 && content.every((sense) => (
      Array.isArray(sense) && sense.length === 2 && isNonemptyString(sense[0]) && validExample(sense[1])
    ));
  }

  function validStamp(stamp, clock, validateValue) {
    return Array.isArray(stamp) && stamp.length === 3 && Number.isSafeInteger(stamp[0]) && stamp[0] >= 0 && stamp[0] <= clock
      && isString(stamp[1]) && (stamp[0] === 0 ? stamp[1] === "" : ACTOR_ID.test(stamp[1])) && validateValue(stamp[2]);
  }

  function validRecord(record, clock) {
    if (!isObject(record) || !validStamp(record.presence, clock, (value) => typeof value === "boolean")) return false;
    if (!record.presence[2]) return record.presence[0] > 0 && Object.keys(record).length === 1;
    return Object.keys(record).length === 5
      && validStamp(record.japanese, clock, isNonemptyString) && validStamp(record.hiragana, clock, isString)
      && validStamp(record.content, clock, validContent) && validStamp(record.position, clock, Number.isFinite)
      && FIELDS.every((field) => compareStamps(record[field], record.presence) >= 0);
  }

  function validate(state) {
    return isObject(state) && Object.keys(state).length === 4 && state.version === VERSION && isDeckId(state.deckId)
      && Number.isSafeInteger(state.clock) && state.clock >= 0 && isObject(state.records)
      && Object.entries(state.records).every(([id, record]) => isSyncId(id) && validRecord(record, state.clock));
  }

  return { identifyCards, isSyncId, snapshot, recordChanges, merge, materialize, validate };
});
