# Deployment notes
Set NODE_ENV=staging|production, a unique 48+ byte JWT_ACCESS_SECRET from a secret manager, MONGODB_URI (Atlas), CORS_ORIGINS to the exact frontend origin(s), TRUST_PROXY to the number of proxies, and keep COOKIE_SECURE unset (defaults true). Serve over HTTPS only. Run `npm run sync-indexes` on deploy (autoIndex is off in production). Probes: `/api/v1/health` (liveness), `/api/v1/health/ready` (DB). MAIL_PROVIDER=log does NOT deliver mail; implement a real adapter before enabling password reset in production. Run `npm run audit:deps` in CI. Backups: Atlas Cloud Backup with point-in-time restore; test restores quarterly.
## Known limitations
Only Phases A–B exist. No file storage, payments, email/SMS providers, background jobs, or business modules yet. Mongo transactions need a replica set (Atlas provides one).

## Exports and imports (Phase O)
- Export and import files are stored through the same private storage adapter as documents (`STORAGE_DIR` for the local adapter; use object storage with private ACLs in production). Exports expire after 7 days and are purged by the `exports-cleanup` job.
- Download links for exports are short-lived (5 minutes) and signed with a key derived from `JWT_ACCESS_SECRET`; rotating that secret invalidates outstanding links.
- Imports accept CSV up to 2 MB and 2,000 rows, validate everything first, and only ever add records.
- Run the job cycle (`JOBS_ENABLED=true` or `npm run jobs`) or scheduled work, overdue handling and cleanup will not happen.
- Create indexes once after deploying: `npm run sync-indexes`.
