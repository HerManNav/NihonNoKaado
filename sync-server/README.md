# JapanCards Drive sync Worker

## Deployments

| Surface | Worker or package | Release path |
| --- | --- | --- |
| `nihonnokaado.com` and `www.nihonnokaado.com` | `japancards-sync`, [wrangler.toml](wrangler.toml) | Cloudflare Workers Builds from GitHub `main` |
| Testing API on the same Worker's `workers.dev` address | `japancards-sync`, [wrangler.toml](wrangler.toml) | Same Workers Builds release, with its own Google OAuth project and secrets |
| Production API at `sync.nihonnokaado.com` | `japancards-sync-production`, [wrangler.production.toml](wrangler.production.toml) | Separate Wrangler deployment |
| Android | `com.example.japanesecards` | Build and distribute the APK separately. The packaged app uses the production sync API. |

The public browser app and the installed APK use the production sync endpoint selected by `data-production-endpoint` in [index.html](../index.html). The fallback endpoint is for testing. Both devices must use the same endpoint and Google account to share decks. Sessions and journals are scoped to the endpoint. Switching environments can require a new sign-in, and portable exports can carry decks between environments. See the [sync spec](../docs/specs/deck-sync.md) for local storage and merge behavior.

### Web release from GitHub

In Cloudflare, open **Workers & Pages → japancards-sync → Settings → Builds**. The Git repository is `HerManNav/NihonNoKaado`, the production branch is `main`, and preview builds are off. The root is `sync-server`. Cloudflare runs these commands from that directory with a build token stored in Cloudflare. [Workers Builds configuration](https://developers.cloudflare.com/workers/ci-cd/builds/configuration/)

```sh
node ../android-app/scripts/copy-web.mjs --browser
npx --yes wrangler@4.170.0 deploy --config wrangler.toml
```

After a push, check **Workers Builds: japancards-sync** on the exact GitHub commit. The separate **Cloudflare Pages** check belongs to another project. In the Worker's **Deployments → View Build History**, verify the commit, successful deploy, and active Worker version. Then check the public URL and one changed asset or behavior. The **Retry build** action reruns a failed build using the saved configuration. [Build history and troubleshooting](https://developers.cloudflare.com/workers/ci-cd/builds/troubleshoot/)

For a local build check, run the following from the repository root. In an emergency, the same Wrangler command without `--dry-run` uploads the local bundle directly. Record the source commit because this path can deploy files outside Git. Keep subsequent Git builds in mind when recovering an incident.

```sh
node android-app/scripts/copy-web.mjs --browser
npx --yes wrangler@4.170.0 deploy --dry-run --config sync-server/wrangler.toml
```

### Production API and Android release

Run the API tests first. Deploy compatible API changes before a web or APK release that depends on them. Invoke this command from the repository root with the production Cloudflare account. The frontend build leaves this Worker on its current version.

```sh
node --test sync-server/worker.test.mjs tests/deck-sync-core.test.js
npx --yes wrangler@4.170.0 deploy --config sync-server/wrangler.production.toml
```

Build Android from the same commit using [the Android platform instructions](../docs/specs/platforms.md#capacitor-android). For a connected test phone, `adb install -r android-app/android/app/build/outputs/apk/debug/app-debug.apk` updates the app in place when the package and signing key match. Confirm that the app launches and its existing deck and sync preference are present.

### Post-release Google Drive sign-in

After every website deployment or APK installation, open **Settings → Google Drive sync** in the user's usual browser profile or on their phone when available. Reuse the existing app session when active. Use the normal Google sign-in flow if reconnection is needed. If Google requires the user's sign-in or consent, remind them to open **Settings → Google Drive sync**, turn on **Sync decks**, and choose **Continue with Google**. Report the result for each updated platform. If the user's browser or phone was unavailable, remind them to check their sign-in there.

### Rollback

Use the affected Worker's **Deployments** page to identify a known-good version. Check compatibility with the deployed clients before rolling back the production API. A Worker rollback changes which version serves traffic. Drive files and Durable Object state still reflect writes made by the newer release. Follow up with the corresponding fix or revert on `main` so a later push preserves the intended behavior. [Cloudflare rollback documentation](https://developers.cloudflare.com/workers/versions-and-deployments/rollbacks/)

## Google Cloud and secrets

For a new environment, enable the Google Drive API and create a **Web application** OAuth client. The callback must exactly match `GOOGLE_REDIRECT_URI` in the target Wrangler config. Production uses `https://sync.nihonnokaado.com/auth/callback` and a published consent screen on the verified domain. Keep the public support address, homepage, and privacy policy current. For Testing mode, set `GOOGLE_OAUTH_TESTING` to `"true"` and add approved test users in Google Cloud. These users still authorize their own Drive accounts. [Google OAuth client setup](https://developers.google.com/workspace/guides/create-credentials) · [Domain verification](https://support.google.com/cloud/answer/13804266)

Google supplies the policy and terms links on its consent screen from **Google Auth Platform → Branding**. When the JapanCards terms are approved and their public URL responds, add that URL as the **Application terms of service link**. Review, verify, and publish the draft branding for the change to appear on the consent screen. The success message after sign-in is served separately by the sync Worker's callback. [Google OAuth branding](https://support.google.com/cloud/answer/15549049)

The Worker requests `openid` and `drive.file`. The latter lets it discover and write its own tagged `JapanCards` folder and files. If a separate folder has the same name, the Worker creates its own. Set `ALLOWED_ORIGINS` to the exact browser origins plus `https://localhost` for the Android WebView. [Google Drive scopes](https://developers.google.com/workspace/drive/api/guides/api-specific-auth)

The OAuth client ID is public configuration. Store the client secret and a separate random session secret of at least 32 characters as Cloudflare Worker secrets. On initial production setup, enter the values when prompted by these commands. For the testing Worker, use `sync-server/wrangler.toml` and separate values. Preserve each session secret through routine releases. Replacing it invalidates that environment's sessions and prevents decryption of its stored Google grants. [Wrangler command reference](https://developers.cloudflare.com/workers/wrangler/commands/)

```sh
npx --yes wrangler@4.170.0 secret put GOOGLE_CLIENT_SECRET --config sync-server/wrangler.production.toml
npx --yes wrangler@4.170.0 secret put SYNC_SESSION_SECRET --config sync-server/wrangler.production.toml
```

Google refresh credentials are encrypted in Durable Object storage, and deck contents persist in Drive. Turning sync off keeps the installation session. Logging out revokes that installation's session. The last logout removes the server's stored Google credentials for that environment. Google can also expire or revoke authorization independently. [Google refresh token expiration](https://developers.google.com/identity/protocols/oauth2#expiration)

## Verification and troubleshooting

1. Use a disposable deck and sign both the webapp and Android into the same Google account. Select the same synced deck through **Import deck → Google Drive decks** on both. Confirm the card count and last-update time are visible.
2. Add, edit, and delete a card from each device. Verify each change on the other with both devices in the foreground. In a separate check, leave a practice session open and verify a remote change appears after leaving it.
3. Use the bin on the disposable deck. Cancel once and check it remains listed. Confirm once and verify it disappears from the Drive catalog while the loaded local copy still works. A stale device upload should leave the file in Trash. Restore the file from Google Drive Trash if needed.
4. Turn sync off and verify the setup guidance in Import. Re-enable it to check that the existing installation session is reused.

| Symptom | Check |
| --- | --- |
| GitHub reports success but the website is stale | Check the Workers Builds job for `japancards-sync`, confirm the live deployment version and domain, then reload the browser or installed PWA. |
| Google sign-in completes but sync stays off | Check the Drive file permission on the consent screen. A Google identity grant alone leaves sync off. Confirm the OAuth environment and exact callback if sign-in cannot start. |
| Two devices show different decks | Check the endpoint, account, and selected deck on each. Drive Import loads the shared deck ID. Two separately edited legacy JSON files can remain distinct. |
| A local deck is still present after cloud removal | The bin moves only the Drive file to Trash. The API returns `410 deck_removed` for attempts to sync that ID while the cloud file is missing. Restore the file in Drive to resume syncing that ID. |
| The API reports a damaged or duplicate Drive file | Back up the local deck by exporting it first. Inspect the Drive folder and identifiers before editing or moving anything. The Worker stops on ambiguous or damaged data. |

The [test map](../docs/specs/test-map.md) covers the local browser harness, which runs the real Worker and Durable Objects against a simulated Google API. Use the live checks above for OAuth, the public domain, and the installed APK.
