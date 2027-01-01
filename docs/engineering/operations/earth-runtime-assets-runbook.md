# Mailwoman Earth Runtime Assets: Staging, Production, and Withdrawal Runbook

This runbook guides an operator provisioning, verifying, trialing, withdrawing, or rolling back restricted `service-runtime` 3D assets for Mailwoman Earth (`Nirrius LLC d/b/a Sister Software`). Do not run remote commands until the operator authorizes deployment and a non-test candidate asset clears rights review.

---

## 1. Local verification command (runnable now, zero remote writes)

Run the self-contained local integration test from the `mailwoman` monorepo root. It builds Tonka Tower (`test-earth-tower`) and `test-public-tower` through `mailwoman/ffs` into a temporary directory, starts the real `@mailwoman/tile-worker` Hono router against isolated local disk R2 adapters with a disposable 4-second HMAC secret, and drives Playwright Chromium with WebGL2 and the built Earth Service Worker:

```bash
yarn workspace @mailwoman/earth build && \
node packages/earth/test/e2e/earth-runtime-withdrawal.run.ts --report-dir /tmp/earth-runtime-e2e
```

This command never touches Cloudflare accounts, remote R2 buckets, live credentials, or tracked files.

---

## 2. Environment configuration (local, remote staging, and production)

Restricted delivery stays off by default. `packages/tile-worker/lib/routes/earth-runtime.ts` fails closed with `503` whenever `MAILWOMAN_EARTH_RUNTIME_BUCKET` or `MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET` is absent and never falls back to `MAILWOMAN_TILES_BUCKET`.

| Parameter              | Local test                                                                    | Remote staging (future)                                                            | Production (future)                                                           |
| ---------------------- | ----------------------------------------------------------------------------- | ---------------------------------------------------------------------------------- | ----------------------------------------------------------------------------- |
| Worker config          | Local Node HTTP harness (`createTileWorkerApp`)                               | `packages/tile-worker/wrangler.toml` (`[env.staging]`)                             | `packages/tile-worker/wrangler.toml` (`[env.production]`)                     |
| Private R2 binding     | Isolated temp directory adapter                                               | `MAILWOMAN_EARTH_RUNTIME_BUCKET` -> `mailwoman-earth-runtime-staging`              | `MAILWOMAN_EARTH_RUNTIME_BUCKET` -> `mailwoman-earth-runtime`                 |
| Public R2 binding      | Separate temp directory adapter                                               | `MAILWOMAN_TILES_BUCKET` -> `mailwoman-tiles-staging`                              | `MAILWOMAN_TILES_BUCKET` -> `mailwoman-tiles`                                 |
| Token issuer           | `POST /earth-runtime/v1/session`                                              | `POST https://tiles-staging.mailwoman.post/earth-runtime/v1/session`               | `POST https://tiles.mailwoman.post/earth-runtime/v1/session`                  |
| HMAC secret            | Disposable random bytes                                                       | `wrangler secret put MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET --env staging`         | `wrangler secret put MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET --env production` |
| Allowed origins        | `http://localhost:7771`                                                       | `MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS = "https://earth-staging.mailwoman.post"` | `MAILWOMAN_EARTH_RUNTIME_ALLOWED_ORIGINS = "https://earth.mailwoman.post"`    |
| Token TTL              | `4` seconds (tests live expiry)                                               | `MAILWOMAN_EARTH_RUNTIME_TOKEN_MAX_AGE_SECONDS = "300"`                            | `MAILWOMAN_EARTH_RUNTIME_TOKEN_MAX_AGE_SECONDS = "300"`                       |
| Rate limiter           | Optional mock                                                                 | `LIMITER` (`60` req / `60` s per client IP)                                        | `LIMITER` (`120` req / `60` s per client IP)                                  |
| Active catalog key     | `earth-runtime/v1/catalog.json`                                               | `earth-runtime/v1/catalog.json` in staging runtime bucket                          | `earth-runtime/v1/catalog.json` in production runtime bucket                  |
| Withdrawal kill switch | `earth-runtime/v1/withdrawn.json` and `MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS` | Both env var and `earth-runtime/v1/withdrawn.json`                                 | Both env var and `earth-runtime/v1/withdrawn.json`                            |

Reference templates live in `packages/tile-worker/wrangler.example.toml`.

### Secret rotation and bucket isolation verification

1. Rotate `MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET` with `wrangler secret put MAILWOMAN_EARTH_RUNTIME_SIGNING_SECRET --env <env>`. Connected Earth clients recover automatically via `EarthRuntimeSessionClient` on the next bounded session renewal (`401`/`403` responses are not cached as permanent failures).
2. Confirm public routes cannot serve private objects by requesting `GET https://tiles.mailwoman.post/landmarks/<private-id>/<hash>-lod0.glb` (must return `404`) and requesting `GET https://tiles.mailwoman.post/earth-runtime/v1/catalog.json` without `x-mailwoman-token` (must return `401`) or from a third-party `Origin` (must return `403` without `Access-Control-Allow-Origin`).

---

## 3. First production canary candidate

**Status: Pending operator selection.**

No production canary candidate is cleared for live staging yet:

- **Excluded test fixtures:** `test-earth-tower` (Tonka Tower) and `test-public-tower` declare `testOnly: true` and are rejected from unmocked live uploads.
- **Excluded held subject:** `cristo-redentor` stays on private hold (`status: "needs-review"`, `confirmedPublicDomainDate: null`, `br-rio-corcovado-reference` unchecked).
- **Recommended next candidate:** Author an original Mailwoman-designed structure or bespoke foliage specimen created from scratch with zero third-party depicted-work rights, record its FFS commit revision, uncompressed SHA-256, Teffen Ellis ownership, Nirrius LLC operating permission, scoped credit string, and base-map fallback, and validate it through `yarn release --target service-runtime --dry-run` before staging.

---

## 4. Future staged release and limited trial (do not execute without operator authorization)

1. **Build and dry-run in `mailwoman/ffs`:**

   ```bash
   node tools/build.run.ts --landmark <candidate-id> --target service-runtime --out /tmp/ffs-stage
   node tools/publish.run.ts --dist /tmp/ffs-stage --target service-runtime \
     --bucket mailwoman-earth-runtime-staging --landmark <candidate-id> --dry-run
   ```

2. **Upload while inactive:** Upload the gzipped LODs under `earth-runtime/v1/landmarks/<candidate-id>/...` into `mailwoman-earth-runtime-staging` while keeping `<candidate-id>` out of `earth-runtime/v1/catalog.json`. Verify direct uncataloged fetch returns `404`.
3. **Activate in staging:** Upload `earth-runtime/v1/catalog.json` listing `<candidate-id>` and verify anonymous viewing, token renewal, decoded SHA-256, `Cache-Control: private, no-store`, `Vary: Origin`, visible keyboard-focusable footer attribution, and Service Worker Cache Storage exclusion.
4. **Trial checks before production promotion:** Compare initial load, repeat pan, and LOD transitions on fixed desktop and mobile profiles. Track transferred bytes, Worker latency, `4xx`/`5xx` error counts, frame-time percentiles (p50 and p95), GPU memory where measurable, visible attribution, and base-map continuity when the runtime endpoint is disabled. Exclude credentials and viewer location from all telemetry and screenshots.

---

## 5. Immediate withdrawal and safe rollback

1. **Deny reads immediately (before deleting objects):** Add `<candidate-id>` to `earth-runtime/v1/withdrawn.json` (array of IDs in `MAILWOMAN_EARTH_RUNTIME_BUCKET`) and/or set `MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS` in Worker vars.
2. **Expected server latency:** The Worker immediately omits `<candidate-id>` from `POST /earth-runtime/v1/session` and `GET /earth-runtime/v1/catalog.json`, and returns `410 Gone` (`Cache-Control: private, no-store`) for `GET`, `HEAD`, `Range`, and `If-None-Match` on old GLB URLs, even when presented with a still-valid pre-withdrawal token.
3. **Connected-client removal:** Active tabs remove resident GPU buffers, clear building suppression, and drop footer credits upon the next catalog refresh (`mailwoman:earth-runtime-refresh` or page reload). Offline or suspended browser tabs retain resident memory only until they reconnect, refresh, or close.
4. **Safe rollback:** Never clear `withdrawn.json` or `MAILWOMAN_EARTH_RUNTIME_WITHDRAWN_IDS` during an application or catalog rollback. Because withdrawal checks run at higher priority than `catalog.json`, rolling back an older catalog cannot reactivate a withdrawn ID. Delete underlying R2 objects only after verifying `410 Gone` across all LOD keys and confirming unaffected public `/landmarks/` assets still return `200`.
5. **Residual copies:** Short-lived tokens and `private, no-store` headers enforce delivery policy and prevent Service Worker replay, but cannot retract bytes an authorized browser already received during an active session.
