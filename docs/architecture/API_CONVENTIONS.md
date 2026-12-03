# API conventions
Success: `{ "success": true, "data": {}, "meta": { "requestId": "..." } }`
Error: `{ "success": false, "error": { "code": "VALIDATION_ERROR", "message": "...", "details": [] }, "meta": { "requestId": "..." } }`
Statuses: 200/201 success, 400 validation/malformed, 401 unauthenticated, 403 forbidden, 404 not found, 409 conflict/duplicate/version, 413 too large, 429 rate-limited/locked, 500 unexpected, 503 not ready.
Pagination: `?page=&limit=&sort=` via `parsePagination` (max limit 100, sort allowlist; `-field` = descending). Clients never send MongoDB operators; all inputs go through strict Zod schemas.
`X-Request-Id` is accepted if it matches `[A-Za-z0-9._-]{8,64}`, otherwise generated, and is returned in header and `meta.requestId`.
Error codes: see `src/shared/constants/errorCodes.js`.
