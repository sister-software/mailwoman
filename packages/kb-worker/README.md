# `@mailwoman/kb-worker`

Cloudflare Worker (`mailwoman-kb`, deployed to `https://kb.mailwoman.post`) serving Mailwoman documentation search over Hono and `wa-sqlite` FTS5 range reads against the dedicated `mailwoman-kb` R2 bucket.

## Routes

- `GET /health`: reports Worker readiness, supported locales, and whether `kb/en/search-index.db` is present in R2.
- `GET /v1/search?q=<query>&locale=<locale>&limit=<n>`: executes lexical FTS5 search, alias/stopword fallback, and trigram typo correction against `kb/<locale>/search-index.db` in `mailwoman-kb`, returning the `SearchResponse` JSON shape consumed by `@mailwoman/react/search/SearchModal`.

## Index storage

The docs deploy workflow (`docs-build.yml`) inflates each built locale's `search-index.db.gz` and uploads it to the dedicated `mailwoman-kb` EU R2 bucket under `kb/<locale>/search-index.db` via `docs/scripts/upload-kb-indexes.mts`, authenticating with a bucket-scoped R2 S3 API token (`KB_R2_ACCESS_KEY_ID` and `KB_R2_SECRET_ACCESS_KEY` with Object Read & Write restricted to `mailwoman-kb`). The docs browser modal queries `https://kb.mailwoman.post/v1/search` in production and falls back automatically to the static `search-index.db.gz` when offline, on localhost, or when the Worker returns an error.
