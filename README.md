# Centra

Everything, in one place.

## Deployment and release status

The website, web client, Android app and macOS menu-bar app can be built separately. The new workspace uses the independent API. No live deployment, provider verification or production migration has been performed. Keep the previous service and data until the new installation passes acceptance checks. See [legacy configuration](LEGACY.md) and [release checks](RELEASE.md).

| Component | Project or process | Configuration |
|---|---|---|
| Public site | Vercel static project rooted at website | centraa.cv |
| Private workspace | Vercel Next.js project at repository root, npm ci and npm run build | app.centraa.cv with NEXT_PUBLIC_API_URL=https://api.centraa.cv |
| API | Container with api as build context, port 4000, GET /health | api.centraa.cv with WEB_ORIGIN=https://app.centraa.cv |
| Delivery | API worker runs jobs.mjs every five minutes by default | Due dates and quiet hours use UTC |
| Website checks | The same worker runs monitor.mjs every five minutes by default | MONITOR_ORIGINS contains comma-separated exact HTTPS origins approved by the operator |

Set up the API before the clients. Use separate secrets, buckets, databases and hostnames in each environment. Set NODE_ENV=production and terminate HTTPS at a trusted gateway. Allow requests up to 8 MB plus HTTP overhead and limit request frequency. Only set TRUST_PROXY_HOPS when every incoming path traverses the configured number of proxies, which must replace untrusted forwarded headers. Use one replica until the in-memory rate limiter is replaced with a shared implementation.

The original dashboard is available to existing installations through the previous configuration. When NEXT_PUBLIC_SUPABASE_URL is set and NEXT_PUBLIC_API_URL is absent, the root redirects to the previous dashboard. Legacy routes still require Supabase and Auth.js and do not share sessions with the new client. Do not provide legacy credentials to new deployments. Set a separate high-entropy AUTH_SECRET for legacy Auth.js middleware. Use only the required variables from [.env.example](.env.example). No private server variable belongs in a client build.

## API accounts and data

1. Create an empty Turso database. Supply TURSO_DATABASE_URL and TURSO_AUTH_TOKEN to the API and scheduled processes. Startup initializes tables and indexes. For local testing use file:centra.db, no token, and WEB_ORIGIN=http://localhost:3000. Run npm ci and npm start inside api with environment variables loaded. Run npm run dev at the root with NEXT_PUBLIC_API_URL=http://localhost:4000.
2. Set BOOTSTRAP_EMAIL and a random BOOTSTRAP_PASSWORD of 16 to 512 characters only for the initial API start. Remove both after first login. The single admin row prevents a second bootstrap. Web sessions use HttpOnly cookies. Native sessions use bearer tokens. Settings lists active devices and can revoke individual sessions. An authenticated JSON POST to /revoke invalidates every session.
3. Configure a private S3-compatible bucket. Grant object read, put and delete under centra/ only. Set AWS_REGION, AWS_ACCESS_KEY_ID, AWS_SECRET_ACCESS_KEY, S3_BUCKET, optional S3_ENDPOINT and VAULT_KEY. The latter must be 32 random bytes encoded as base64. Back it up separately. Files use AES-GCM. Metadata stays in libSQL. Reauthentication grants 15 minutes of access.
4. Add centraa.cv in Resend and use the provider-issued DNS records for DKIM and SPF on the indicated hosts. Avoid duplicate SPF records. Configure a DMARC policy on _dmarc.centraa.cv with monitoring before enforcement. Verify the domain, set RESEND_API_KEY and EMAIL_FROM=notifications@centraa.cv on API and jobs, and use Settings to send a test. Sending-domain verification does not create an inbox. A successful password reset invalidates sessions.
5. After schema setup run `npm --prefix api run worker` as a separate persistent process with the API environment. Alternatively schedule `node api/scheduler.mjs --once` every minute. Use absolute database paths for local workers. DELIVERY_INTERVAL_MINUTES and MONITOR_INTERVAL_MINUTES control the intervals. Database leases prevent overlapping runs of the same job. Settings shows recent runs and supports retrying failed deliveries. Notification targets are deduplicated by reminder and channel. The worker retries transient failures up to five times and shows status in the inbox. Quiet hours and muted modules affect new deliveries. Monitor process exit codes separately.

## Analytics and infrastructure

Create a Sites record with an exact origin such as https://example.org without a path or trailing slash. Publish the indicated TXT value at _centra on that hostname. Verify in Sites, then copy its generated tag into the document head. For React or Next.js, load once in the root layout. The script handles history navigation. Custom events take simple event names such as window.centra("signup"). Never include personal details, form values or financial information in events or paths.

The API validates the site ID and origin against a DNS-verified record. Browser origins are not proof of a human visitor. Identifiers are pseudonymous and stored by the site in browser storage. Obtain consent where needed before loading the tracker. It respects Do Not Track and Global Privacy Control. RETENTION_DAYS defaults to 90 for raw events. Enable TRUST_EDGE_COUNTRY only when a trusted ingress sets the country header. The independent API serves /centra.js. Daily event totals are backfilled on first startup and maintained by database triggers. Dashboard views use UTC calendar days, including the current partial day. The worker prunes up to 20,000 expired events per run and the totals follow those deletions. Detailed visitor and session breakdowns query the selected time range and dimension to avoid adding daily unique counts. Uptime is the fraction of successful probes over the last 30 days. Benchmark hosted query cost and latency against expected traffic before enabling high-volume sites.

Optional Settings connections use the [Cloudflare zone list](https://developers.cloudflare.com/api/zones/methods/list/) with CLOUDFLARE_READ_TOKEN and the [Vercel Web Analytics API](https://vercel.com/changelog/web-analytics-api) with VERCEL_READ_TOKEN, VERCEL_PROJECT_ID and optional VERCEL_TEAM_ID. Grant only read access. Cloudflare imports missing zones after confirmation. Vercel reports a provider count separately. Registrar information remains manual. The monitor uses HEAD requests and checks DNS and TLS for explicitly configured origins only. Sites that reject HEAD may report failures.

## Data migration and recovery

Keep a read-only Supabase export and private object copy outside the repository. Supply a JSON object keyed by table name containing arrays of rows including IDs, one users record matching the bootstrap email, and the original owner IDs. Run node migrate.mjs /private/export.json from api on an isolated staging database after API startup. The importer validates ownership, archives source rows excluding named password hashes, and maps tasks, notes, calendar events, bookmarks and exams into workspace records. It compares archive payloads and checks mapped IDs. Treat the archive as private. Existing records are skipped. Check target counts and investigate any mismatch before cutover. Historical analytics are archived separately.

Run node migrate-files.mjs /private/bucket-copy with files in the original user-id subdirectories. The destination must support conditional object creation. It verifies size when available, encrypts each document, reads it back, authenticates it and compares bytes before adding metadata. No source data is deleted. Large exports must be staged within hosted batch and transaction limits. Production scale and limits have not been validated.

To recover, pause writes, restore a database snapshot and corresponding private bucket versions to isolated infrastructure and recover the matching vault key. Verify owner identity, counts, sample content, decryption, transaction totals and login. Switch the API to the validated restore only after testing. Retain the old database, objects and key together for rollback.

## Finance

Use comma, tab, semicolon or pipe separated text or an XLSX first sheet with date, description, signed amount in INR or debit and credit columns. Optional fields include reference, category, posting_date, balance, merchant, currency and type. Use ISO or day-first dates. The importer recognizes narration, particulars, value dates, CR/DR markers and Indian digit grouping. Complete running balances must reconcile in forward or reverse order. Text and scanned PDFs need a date and description on each transaction line with a decimal amount and optional reference. Split debit and credit layouts need recognizable headers and aligned text columns, placeholders or explicit signs. For a protected PDF, enter the password in Finance before selecting the file. The full workspace sends it with the document in the authenticated request body to the API for temporary processing. Use HTTPS. Check the review screen before committing. OCR runs locally on the backend with bundled English data. Review every extracted value. No bank-specific accuracy guarantee is made. The API keeps uploads in memory, separate from vault storage. Limit imports to 1,000 rows and 8 MB, with a 1 MB JSON limit on the extracted payload. Scanned PDFs have a 20-page limit.

Duplicate fingerprints use account, date, amount, reference and description. Preview lists potential matches separately. Select Separate transaction only for a genuine repeat. Confirmations are fingerprinted by occurrence and balance to prevent duplicate replay. Review equal and opposite transfers across distinct accounts within two days before excluding both atomically. Transactions marked failed or pending are excluded. Use type posted to reverse a mistaken transfer classification on each record.


## Additional statement formats

The importer accepts single-account INR OFX and QFX bank lists with posted dates and signed amounts. It reads the supplied name, memo and transaction identifier. QIF bank, cash and card exports must use day-first or ISO dates and INR amounts. QIF files often omit currency. Confirm the source currency before importing. Split QIF records require a tabular export. Review all amounts and dates, especially OCR results and ambiguous numeric dates.

## Offline editing

Sign in online first. Open the full workspace on each device while connected to populate its encrypted local copy. Create, edit, complete and delete records, link tasks to projects and record habit check-ins without connectivity. The queue is stored with the native session using AES-GCM and a device key in Keychain or Android Keystore. The quick action and full workspace queues sync separately. Reopen the corresponding view to finish outstanding changes before signing out or changing devices.

Financial records, accounts, bills, goals, subscriptions and budgets require explicit opt-in in the full workspace. Turn on Offline finance while connected and wait for sync. Turning it off removes those records from the active offline copy after pending financial edits have synced. Vault contents and raw bank statements are excluded. Use the full workspace for offline financial edits.

Sync now retries pending edits. The full workspace checks again after reconnecting and periodically while offline. Version conflicts pause replay. Keep as copy preserves an edited record separately, while Discard change drops the selected pending operation. Confirm other linked edits after resolving a conflict. The native clients need a connection for authentication, account and provider settings, vault access, statement processing, cross-account transfer confirmation, analytics and delivery services. The browser client needs the API for edits.


## Portable backups and account recovery

In Settings, open Backup and recovery. Sync all devices first. Enter a unique backup passphrase of at least 16 characters and leave the file field empty to download a .centra archive. The server receives the passphrase over HTTPS and uses Argon2id and AES-256-GCM. Keep the passphrase separately. Losing it prevents recovery from that archive. The separate JSON export is plaintext.

To restore, sign in with the same account email, select the archive and enter its passphrase. Review the missing and skipped counts before confirming. The transaction inserts missing records and their habit check-ins. Existing IDs and imported financial fingerprints are skipped. Deleted sites require fresh DNS verification. Refresh the workspace after a restore.

The portable format supports up to 10,000 rows including habit check-ins and 740,000 bytes before encryption. It excludes attachments, vault metadata, analytics, preferences, credentials, notifications and history. Use the database and object-store recovery process above for complete recovery. Changing the login password in Settings signs out other devices. Recovery through a one-time code signs out all devices.
