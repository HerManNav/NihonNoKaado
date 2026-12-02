# JapanCards Drive sync Worker

Use the same sync Worker endpoint on the web and Android within each environment so both share a coordinator. Its per-account Durable Object serializes read, merge, and write against the user's Google Drive, then sends deck IDs as WebSocket invalidations.

`wrangler.toml` hosts the web app, public information, privacy policy, and testing sync API. `wrangler.production.toml` defines a separate production sync API at `sync.nihonnokaado.com`. Set its production Google client ID and configure its own `GOOGLE_CLIENT_SECRET` and `SYNC_SESSION_SECRET` before deployment. The exact production redirect is `https://sync.nihonnokaado.com/auth/callback`. After verifying that endpoint, set `data-production-endpoint` on the sync meta element in `index.html` and rebuild both bundles. Existing browser and Android deck data remain local during cutover. Users sign in again for production and can export and import test decks if they need to carry them over.

Cloudflare Workers Builds deploys the public frontend Worker `japancards-sync` from `main`. Its build root is `sync-server`, its build command is `node ../android-app/scripts/copy-web.mjs --browser`, and its deploy command is `npx --yes wrangler@4.170.0 deploy --config wrangler.toml`. Changes to the production sync API use a separate deployment with `wrangler.production.toml`.

## Setup

1. Enable the Google Drive API and configure the Google OAuth consent screen. Create a **Web application** OAuth client for the Worker callback and register its exact HTTPS redirect URI, such as `https://sync.example.com/auth/callback`. For consent in testing mode, add the Google accounts that will test sign-in. Use a domain you can verify if Google requires domain ownership for release. [Google setup](https://developers.google.com/workspace/guides/create-credentials) · [Domain verification](https://support.google.com/cloud/answer/13804266)
2. Set `GOOGLE_CLIENT_ID` and `GOOGLE_REDIRECT_URI` in [wrangler.toml](wrangler.toml). Set `GOOGLE_OAUTH_TESTING` to `"true"` when the Google project is in Testing mode so the app can explain Google's consent notice. Set `ALLOWED_ORIGINS` to a comma-separated list of exact frontend origins, including `https://localhost` for the default Android WebView and each HTTPS web origin.
3. Set `japancards-sync-endpoint` in the root [index.html](../index.html) to the Worker's HTTPS origin. From the repository root, generate the shared frontend bundle and deploy the Worker. Its root serves the browser app, and the same HTTPS origin serves the sync API. The `/decks` API requires authentication, while `/decks/manifest.json` and the bundled deck files are static assets. [Cloudflare static assets](https://developers.cloudflare.com/workers/static-assets/binding/)

   ```sh
   npm --prefix android-app run copy-web -- --browser
   npx wrangler deploy --config sync-server/wrangler.toml
   ```

4. On first setup, set the Google client secret and a separate, randomly generated session secret with at least 32 characters. Keep the session secret across deploys. Replacing it invalidates existing sessions and prevents decryption of their stored Google grants. [Cloudflare deployment](https://developers.cloudflare.com/workers/wrangler/commands/)

   ```sh
   npx wrangler secret put GOOGLE_CLIENT_SECRET --config sync-server/wrangler.toml
   npx wrangler secret put SYNC_SESSION_SECRET --config sync-server/wrangler.toml
   ```

5. Rebuild Android from the same checkout and install the app on the phone.

The Worker requests `openid` and `drive.file`. The latter lets it discover and write the folder and files created by this application. If a separate folder named `JapanCards` already exists, the Worker creates its own tagged folder. Direct edits to the Drive sync files can interrupt sync. The app preserves data when it detects damaged or ambiguous Drive content. [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

Google credentials are encrypted before Durable Object storage. Deck contents persist in Drive. Toggling sync off retains the JapanCards session. Logging out revokes that installation's session. When the last installation logs out, the Worker removes its stored Google credentials. Google may independently expire or revoke authorization, in which case sync asks for sign-in again. Google issues seven-day refresh grants for external apps in testing mode that request Drive access. [Google refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

## Verification

Open the Worker's root URL in a browser and the Android app on your phone. Select **Sync decks** and **Continue with Google**, then sign in with the same Google test account on both. Turn on sync with a deck loaded in one instance, then select that deck under **Import deck → Google Drive decks** on the other. Add, edit, and delete cards from either instance and verify the changes appear in both.

The local integration harness uses the actual Worker and Durable Objects with a simulated Google API. See [the sync spec](../docs/specs/deck-sync.md) for merge and client behavior.
