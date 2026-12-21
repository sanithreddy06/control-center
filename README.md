# Centra

Everything, in one place.

## Deployment

The implementation is partial. Retain the original database and storage until migration and acceptance testing finish. The previous deployment is documented in [LEGACY.md](LEGACY.md).

| Component | Deployment | Configuration |
| --- | --- | --- |
| Public site | Vercel static project rooted at website | centraa.cv |
| Private workspace | Vercel Next.js project at repository root, npm ci and npm run build | app.centraa.cv with NEXT_PUBLIC_API_URL=https://api.centraa.cv |
| API | Container built with api as build context, port 4000, GET /health | api.centraa.cv with WEB_ORIGIN=https://app.centraa.cv |
| Reminders | Scheduled process in API image running node jobs.mjs every hour | Due dates use UTC days |
| Website checks | Scheduled process in API image running node monitor.mjs every five minutes | MONITOR_ORIGINS contains approved exact HTTPS origins separated by commas |

Configure HTTPS and a stable host for the API before client cutover. Set trusted ingress limits on request size and traffic. Run a single replica until shared rate limiting is configured. Use distinct databases, keys and buckets per environment. Avoid passing API secrets to web builds. The original protected dashboard remains available when NEXT_PUBLIC_SUPABASE_URL is set and NEXT_PUBLIC_API_URL is absent. Legacy routes still need Supabase, Auth.js and a unique AUTH_SECRET. The new root workspace uses the separate API. Do not publish the old routes without a secure Auth.js configuration.

## Service accounts

- Create a Turso database and supply its libsql URL and database-scoped token as TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to the API and jobs. Startup creates missing tables. For local development use file:centra.db and no token. Run npm ci and npm start from api with the environment set. Run npm run dev from the repository root with NEXT_PUBLIC_API_URL=http://localhost:4000. Local WEB_ORIGIN is http://localhost:3000.
- On first API startup only, provide BOOTSTRAP_EMAIL and a unique BOOTSTRAP_PASSWORD of 16 to 512 characters through the secret manager. Remove both after login. The single admin row prevents another bootstrap. Browser sessions use HttpOnly cookies. Native apps receive bearer tokens. POST /revoke with authenticated JSON invalidates all sessions.
- Verify the sender domain in Resend. Set RESEND_API_KEY and EMAIL_FROM on the API and jobs. Recovery codes expire after 15 minutes. A reset invalidates all sessions. Confirm delivery before depending on recovery.
- Provision a private S3-compatible bucket. Grant read, write and delete only under centra/. Set AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_BUCKET and optional S3_ENDPOINT. Set VAULT_KEY to 32 random bytes encoded as base64. Back it up separately. Losing the key prevents document recovery. Files are encrypted with AES-GCM before upload. Metadata remains in libSQL. Reauthentication grants 15 minutes of access.
- Add a Sites item with an exact origin such as https://example.org. Include the following script on that origin. The server accepts simple event names and counts by origin. Origin matching cannot establish site ownership or prevent fabricated events.

```html
<script defer src="https://app.centraa.cv/centra.js" data-api="https://api.centraa.cv"></script>
```

## Migration and recovery

Use a private JSON export outside the repository with one array per Supabase table keyed by table name. Include one users row matching the bootstrap email. Run node migrate.mjs /private/export.json from api against a fresh staging database after startup. It validates ownership and archives source rows excluding the two named password hash fields. Treat the archive as sensitive. It maps notes, todos, exams, bookmarks and calendar_events into workspace items. It checks archived payload equality and mapped IDs on reread. Existing target records are skipped. A mismatch requires investigation before cutover. Large exports may exceed hosted batch limits. Documents and analytics are archived metadata only. Object bytes must still be migrated and verified. No live migration has run.

Before a release, pause writes, retain a database snapshot, versioned private object backup and independent key backup. Restore to isolated infrastructure first. Validate counts, sample content, owner identity, login, document decryption and transaction totals before switching the API environment. Roll back by restoring the previous database, matching bucket and key together.

## Finance

CSV and the first XLSX sheet require date,description,amount with optional reference,category. Use ISO dates and signed amounts in INR. PDF support is limited to text rows with ISO date, description, signed decimal amount and optional reference. Other layouts and scans need additional parsers. The API processes statement bytes in memory. Confirm the preview before writing. Imports are limited to 1000 rows. Duplicate fingerprints include account, date, amount, reference and description. Review skipped entries and enter genuine repeats manually. Use Transfers as the category to exclude internal movements. Automatic reconciliation is incomplete.

## Native clients

Run bash native/mac.sh on an Apple Silicon Mac with Swift and bash native/android.sh with JDK 17, SDK 35, build-tools 35.0.0 and an Android debug keystore. API_BASE defaults to https://api.centraa.cv. Outputs are dist/Centra-mac.zip and dist/Centra-debug.apk. The Mac app is ad hoc signed and has no notarization. The APK uses a development key. Neither is a store release.

The native clients list records, create tasks, toggle completion, cache an encrypted snapshot and request local notification permission on sync. Offline edits, full module parity, device management and APNs/FCM delivery remain unfinished. Provider credentials alone will not enable push.

## Verification and remaining work

Run npm run lint and npm run build in the root and npm test in api. Integration tests use a disposable database and mock object storage. Device QA, remote Turso transactions and service limits, delivery providers, production DNS, release signing and live data integrity remain unverified. Projects, goals, budgets, habits and domains use basic records. Advanced workflows, comprehensive analytics, provider integrations, push, offline conflict resolution and feature parity remain open.
