# Centra release checks

## Current build

The clients target https://api.centraa.cv independently. Public DNS and deployment were left unchanged. Do not use the current builds for private production data until the deployment, migration, provider and device checks below pass. The Android package is signed with a dedicated local release key. The Apple Silicon application is ad hoc signed. It has no Apple Developer ID signature or notarization.

## Installation and updates

- Android 8 or newer. Transfer dist/Centra-release.apk to the intended device. Open the package with Android’s package installer. Permit installation for that source only if appropriate. Compare the checksum with dist/SHA256SUMS. For an update, keep package cv.centraa.app and the original signing identity and increase versionCode. A previous debug-signed build with the same package cannot be upgraded in place. Preserve any pending data before removing a previous installation.
- Apple Silicon, macOS 13 or newer. The disk image is dist/Centra.dmg. After signing and notarization, mount it, copy Centra to Applications and open it from there. The menu-bar item is the main interface. Quit is explicit. Launch at login may require approval under System Settings. Gatekeeper may block the current ad hoc package. Do not disable Gatekeeper.

## Signing and push

Android release builds use JDK 17, the checked-in Gradle wrapper and SDK 35. Run bash native/release.sh. The local identity is stored outside Git at ~/.local/share/centra/release.p12. The password is stored under cv.centraa.android.release in the login Keychain. Back up the keystore and password separately using protected storage. Never run native/key.sh to replace an existing identity. CI can provide ANDROID_KEYSTORE and CENTRA_PASS via its secret store. Debug builds have a separate .qa application ID and allow HTTP for emulator testing only.

Register cv.centraa.app as an Android app in Firebase. Set the Android client identifiers FIREBASE_APP_ID, FIREBASE_PROJECT_ID, FIREBASE_SENDER_ID and FIREBASE_API_KEY for the build. Restrict the client key to the intended Android package and signing certificate. Mount a server-only Firebase service account with messaging permission at GOOGLE_APPLICATION_CREDENTIALS for the worker. The signed local APK was built without Firebase identifiers. It requires rebuilding with these values for remote delivery.

For macOS, run bash native/mac.sh. Distribution requires Developer ID Application in the signing Keychain, an Apple team, the cv.centraa.mac App ID with push enabled, a Developer ID provisioning profile, an APNs token signing key and a notarytool Keychain profile. Set DEVELOPER_ID, APNS_PROFILE, APNS_TEAM_ID and NOTARY_PROFILE for builds. Supply APNS_KEY_PATH, APNS_KEY_ID and APNS_TEAM_ID separately to the worker. The distribution script signs with hardened runtime, submits the DMG and staples the notarization result. Production APNs is selected. No signing key belongs in the app.

On both platforms grant notification permission, sign in, sync, confirm registration under Settings, schedule a disposable reminder and inspect delivery in foreground, background and terminated states. Confirm duplicate suppression and revocation on physical devices. Local alerts after sync are separate from remote push. Live APNs, FCM, provider token rotation, notification actions and background behavior have not been acceptance tested.

## Repeatable checks

- Install locked dependencies in root, api and qa. Run npm run lint and npm run build from the root, with NEXT_PUBLIC_API_URL=http://localhost:4000 for the local Chrome suite. Run npm --prefix api test and npm --prefix qa test with local Chrome installed. Ports 3000, 4000 and 43898 must be free. The fixtures contain synthetic records. No provider credentials are needed.
- Run bash qa/mac.sh on macOS. This uses a temporary API, a dedicated cache and a test Keychain entry. It exercises the Swift model independently from the graphical menu.
- For Android tests use a dedicated disposable ARM API 35 emulator named CentraQA at emulator-5554. Build the debug variant with API_BASE=http://10.0.2.2:43901 and run python3 qa/android.py from the root. This clears only the QA application on that emulator. The test creates a task offline, force-stops the app, verifies the encrypted queue survives and reconnects. Verify the signed release separately with apksigner and installation.
- Before publication run staging checks for hosted Turso batch and transaction limits, backup restoration, TLS, real encrypted object round trips, login recovery and mail delivery. Confirm the intended domains and test representative redacted statement layouts. No real account data was used for QA.

## Known limits

The new workspace and the preserved Supabase routes are separate. Historical analytics stay in the migration archive. Daily view totals use incremental database rollups. Exact breakdowns query indexed events on demand. Website availability depends on the monitor allowlist. The private object migration requires a local copy of the old bucket. The PDF parser supports single-line transactions and some wrapped descriptions and can reject statements with unfamiliar headings, columns, dates or scan quality. INR is the only supported reporting currency.

Run `npm ci` at the repository root before building either app. Each build bundles the shared workspace locally alongside platform quick actions. Open the full workspace from either app or use Command-O on Mac. WKWebView and Android WebView use the native session through an API bridge. The web deployment can be offline while the API remains reachable. The shared screens include the project board, statement review, vault revision history, project links, reports, connections and automation controls. Run `node qa/bundle.mjs` after packaging to check the local bundle. Version 1.3 adds encrypted offline record editing, linked records, habit check-ins and opt-in financial storage. The full workspace retries queued changes while open. See [offline editing](README.md#offline-editing) for scope and conflict handling. The apps do not offer an automatic update service. Vault documents stay online. No live deployment, production data import, release notarization or third-party delivery has been certified.

## Local verification record

| Area | Observed result |
|---|---|
| Web | Production compilation, TypeScript and lint passed. Chrome exercised authentication, persistence after reload, project task movement, habits, expense entry, preferences, keyboard palette, mobile viewport width and logout. |
| Database and API | Synthetic libSQL integration passed. Coverage includes wrong origin, invalid login, session invalidation after recovery, recovery replay, rejected stale updates, duplicate operation replay, offline creation, editing, relaunch, sync and deletion across all 18 record types, recurrence, transfer pairing, malformed imports, scheduler leases, notification deduplication, vault revision reads, lock enforcement and encrypted storage against a mock server. |
| Migration | Repeated synthetic row imports and an encrypted document round trip passed. No access to the production source was used. |
| Statements | OFX, QFX, QIF, XLSX, password-protected PDF, text PDF and local OCR on a synthetic scanned PDF passed. No real bank layout was certified. |
| Android | Signed release APK verified, installed and launched on an API 35 emulator. A separate debug build connected to a local API. Bundled dashboard loading, offline task creation, force-stop, encrypted restoration and reconnect passed. |
| Apple Silicon | Menu-bar executable launched. The Swift integration passed offline project recovery and replay, dashboard loading, sign-in, note creation, Keychain-backed cache restore, update and logout. Ad hoc signature and disk image checks passed. |
| Dependencies | npm audit --omit=dev reported zero known findings for the root and API lockfiles during verification. |
| External | No live DNS, hosted Turso, private bucket, Resend, Firebase, APNs, Cloudflare, Vercel provider or Apple notarization validation. The Docker daemon was unavailable. API integration ran directly under Node. |


## Version 1.4 master prompt audit

| Scope | Implementation and local evidence | Remaining acceptance work |
|---|---|---|
| Identity, architecture and migration, sections 1–5 and 21–23 | Separate public site, Next client, API, worker and bundled native clients. Synthetic repeat migrations and encrypted document recovery passed. Existing routes and source data are preserved. Family sharing and display hardware remain future scope. | Validate a read-only production export and backup against the actual source. |
| Security and settings, sections 6 and 20 | Private bootstrap, account recovery, password change, session revocation, security history and encrypted record backup. Tests cover incorrect passwords, damaged archives, preview without writes, repeat restore and revoked sessions. | Verify hosted cookie and proxy settings, private bucket policies and operational backups. |
| Interface, dashboard and workspace, sections 7–12 | Chrome checked every module at 390 px, saved dashboard visibility, rendered note formatting safely, filtered folders, selected a calendar date, moved project tasks and tested statement review. OCR and password-protected fixtures passed. | Test actual bank layouts and physical-device usability. The note preview supports headings, lists and bold text. |
| Notifications and infrastructure, sections 13–16 | Scheduler deduplication, retry after simulated throttling, monitored outage and recovery, TLS deduplication, tracker navigation, invalid events, site isolation, daily aggregates and retention passed locally. The API serves the tracker separately from Next. | Live DNS, provider quotas, Resend delivery, analytics load and remote notification receipt remain unverified. Vercel traffic is a separate provider count. |
| Native clients and offline behavior, sections 17–19 | Version 1.4 adds native sharing for selected records, Mac notification routing, Android foreground delivery handling and notification links. Swift tested offline replay and inbox routing. The Android emulator tested queue restoration, sync and deep links. The signed APK launched. The Mac executable launched with LSUIElement configured. | Confirm physical device behavior, signing, APNs and FCM. The Mac bundle has an ad hoc signature. No automatic updater is configured. |
| Engineering and handoff, sections 24–31 | Lint, TypeScript, production web build, API and browser suites, release packaging and checksums passed. The three npm production dependency audits reported zero findings. | Both local Docker sockets were unavailable. API tests ran under Node. Deployment and live migration remain separate. |

Deploy the API before version 1.4 clients. The new daily totals and triggers initialize automatically. Back up the database first and allow for a one-time scan of retained events. The standalone worker must use the same database as the API. The generated distributables and SHA256SUMS stay in the ignored dist directory.
