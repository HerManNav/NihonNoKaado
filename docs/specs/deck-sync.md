# Google Drive deck sync

## Settings and Drive

Settings has a Google Drive sync switch and a Log out button. First enable prepares a **Continue with Google** link. Selecting it opens Google consent in a browser tab or Android's external browser. The switch stays off until sign-in succeeds. The test Worker identifies its Google OAuth Testing configuration so Settings can explain Google's verification notice before the user opens consent. Turning sync off clears the status line, closes observation, and stops uploads while retaining the installation session. Log out is available only while signed in. It removes the local session and invalidates it on the server. An authenticated installation can load a Drive deck by selecting it on the existing Import deck screen. Updates to a different deck never replace the deck being studied.

The checked switch indicates that sync is enabled. The status line displays connection progress, sign-in messages, and errors, and clears after a successful sync.

The Google Drive decks heading in Import matches the Default decks heading's responsive font size. Each Drive deck shows its total card count and the last modification time returned by Drive, formatted in the app language and device time zone. Descriptive deck names appear above those details. For unnamed decks, the card count replaces the generic JapanCards title. The `/decks` response includes `cardCount` and `updatedAt`, which can be null when Drive has no timestamp.

Loading a different Drive deck over a nonempty current deck asks for confirmation in the same in-app dialog as device-file import. Cancel, Escape, and Android Back keep the current deck and the import list open.

When sync is off, the Drive section points to Settings. Each listed deck has a separate trash button with an in-app confirmation dialog on web and Android. Cancel, Escape, and Android Back leave the deck in Drive and keep the import list open. After confirmation, `DELETE /deck` moves the Drive file to Trash and notifies the other installations. An account-scoped removal marker prevents devices from recreating the file while it is missing. Copies already loaded stay on their devices. Restoring the file in Google Drive makes it available again on the next sync or import catalog refresh.

Before opening Google sign-in, Settings explains that JapanCards uses Drive only for the folder and deck files it creates for sync and asks the user to select Google's Drive file permission. Google can return a successful identity authorization with only part of the requested permissions. An identity-only grant leaves sync off, and both the callback page and Settings explain which permission to select on the next attempt.

After a new Google sign-in, JapanCards automatically opens the last Drive deck used on another signed-in installation. Practice, edits, drafts, and confirmations defer the switch until it is safe. The client journals the outgoing deck first and leaves it active if the account's catalog is empty. The restore runs once per sign-in and retries transient failures. Re-enabling an existing session resumes normal sync. Other decks remain available under **View deck → Deck tools → Import deck → Google Drive decks**.

Opening the current deck, starting practice, or explicitly importing a deck records use under the signed-in account. Background refresh and automatic restore leave this history alone. The client sends `loadedAt` and an opaque installation ID through the existing `/sync` request. The Worker retains the two newest distinct sources per deck, so `/decks?excludeLoadActor=…` can return the newest use even when the requesting installation used that deck more recently. Catalogs with no matching recorded use fall back to Drive modification time. Old timestamp-only events remain readable as unattributed history. Older clients cannot report past opens retroactively.

Google OAuth uses a public browser, verified state, PKCE, and an installation-held polling secret. The sync Worker retains the refresh grant server-side and authenticates app installations with opaque sessions. A Durable Object keyed by the Google subject serializes Drive reads, merges, and writes across installations. It sends invalidation hints to authenticated WebSocket observers after successful writes. Clients fetch the latest state on reconnect and foreground return. An inactive or suspended app catches up when it runs again.

A new installation asks Google to select an account. Google handles any initial consent. If Google omits a refresh token for a previously authorized account, the Worker verifies the stored grant for that account and reuses it. If the stored grant is missing or revoked, the same browser flow can request consent once with fresh OAuth state and PKCE. The retry stays bound to the selected Google account, and the installation keeps the original polling secret. The last logout still clears the account's stored grant.

The frontend Worker binds `nihonnokaado.com` and `www.nihonnokaado.com` as custom domains and serves the public app information, privacy policy, and terms of service. Cloudflare upgrades HTTP to HTTPS and redirects `www` to the root domain, preserving paths and query strings. The public web app and native Android use `sync.nihonnokaado.com` for production sync and keep separate local sign-in preferences and journals for it. The `workers.dev` test endpoint still uses its original OAuth credentials, session secret, and Durable Objects. The app’s active deck and portable exports are independent of these sync settings.

Drive stores one identified sync document per deck in an app-owned `JapanCards` folder under My Drive. Scope is limited to files the application can access. File names aid browsing and never determine identity. A portable `deckId` or the stable catalog ID determines lineage. Exact legacy imports can share a deterministic content-based ID. Two already divergent legacy copies without a shared ID or known baseline cannot be matched reliably.

Card IDs survive text changes and portable export/import. A deterministic seed lets two devices start from a common starter or portable deck. Each installation records local card changes before sign-in or while disabled when the backend is configured. A merge combines independent changes, keeps a meaning list and its examples aligned, and resolves conflicting edits deterministically. Deletion wins over a concurrent edit. Reloading a raw JSON or starter copy of an existing deck contributes baseline cards without treating omissions as intentional deletions. Clear deck starts a new local deck and leaves the previous Drive deck available in Import.

## Local changes and incoming updates

The client saves the visible deck through existing storage and tracks per-deck sync state asynchronously in IndexedDB. The journal retains the last visible snapshot for recovery. A deck switch waits for the previous deck's journal and stages the replacement before changing the visible deck. A short local write marker reconnects a replacement to its identity if the browser shuts down between the two writes. The client scopes queued uploads to the installation's Google account and starts from visible cards when a different account connects. It keeps prior accounts' journal history local.

During learning, an open card edit, an inline draft, or the tutorial, incoming changes are saved in the journal and held from the visible deck. The sign-in restore waits until it can safely switch decks. Finishing or leaving practice applies queued changes to the current deck. Learning history stays on the installation.

## Code ownership

| Source | Responsibility |
| --- | --- |
| [app.js](../../app.js) | Deck persistence, Settings, Drive Import, and when the UI can apply remote changes |
| [deck-sync.js](../../deck-sync.js) | Local journal, installation session, sync requests, and WebSocket invalidations |
| [deck-sync-core.js](../../deck-sync-core.js) | Shared card identity, merge rules, and sync document validation |
| [worker.mjs](../../sync-server/worker.mjs) | OAuth login and API routing, account sessions, serialized sync work, and observer notifications |
| [google-drive.mjs](../../sync-server/google-drive.mjs) | Drive file lookup, catalog metadata, uploads, trash, and removal markers |

## Verification

The [Worker setup](../../sync-server/README.md) lists deployment settings and live acceptance steps. The local browser harness uses two app origins, a real local Worker with Durable Objects, and a simulated Google API. It checks automatic restore on sign-in, load order versus modification order, and deferral while an edit is open.
