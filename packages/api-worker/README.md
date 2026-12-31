# @mailwoman/api-worker

This private workspace holds the public Hono entry point (`mailwoman-api`, served at `https://api.mailwoman.post`) for
hosted native parsing and geocoding. It forwards `POST /parse` and `POST /geocode` to a private backend, and
`GET /health` reports whether that backend answers. The backend validates requests and emits the existing
`@mailwoman/api` responses. Other API routes, including `/reload`, answer 404.

## Bindings and admission

The Worker selects its backend from the environment:

- `API_BACKEND` (production default): service binding to the plain Cloudflare Worker `mailwoman-engine`
  (`wrangler.toml`). Takes precedence over `ENGINE_ORIGIN`.
- `ENGINE_ORIGIN`: HTTP origin of a `mailwoman serve` host for local development. Without either binding, every request
  answers 503.
- `LIMITER`: per-IP rate limiter (`[[ratelimits]]`, 60 requests per 60 seconds, keyed by `CF-Connecting-IP`, returning
  HTTP 429 with `Retry-After: 60`).
- `ANALYTICS` (optional): Workers Analytics Engine dataset recording route, status, resolution tier, latency, Cloudflare
  colo, and country without ever logging raw address text.
- `REQUEST_SIGNING_SECRET` (optional): HMAC-SHA256 secret enforcing signed `x-mailwoman-token` headers on `/parse` and `/geocode`.

The Worker caps each request body at 64 KiB, enforces a 10-second backend deadline (HTTP 504 on timeout), injects
request-location bias from Cloudflare's `request.cf` metadata, and replaces the backend's CORS headers with its own
origin list (the Earth and docs origins, `dev.mailwoman.post`, and localhost).

## Run it locally

1. Start the engine: `node packages/mailwoman/out/cli/main.js serve --port 3917 --host 127.0.0.1 --cpus 1`.
2. Start the Worker from this directory: `yarn wrangler dev --port 8797 --var ENGINE_ORIGIN:http://127.0.0.1:3917`.
3. Open Earth with `?geocoder-api=http://127.0.0.1:8797/`. Earth then sends each address to the Worker and downloads no
   model, FST, or gazetteer database.

## Deployment

`wrangler.toml` binds custom domain `api.mailwoman.post` and disables `workers.dev`. The `api` target is registered in
`lib/release-kit/deploy/targets.ts` and deployed by `.github/workflows/deploy.yml` with health receipt
`https://api.mailwoman.post/health`. See [`docs/engineering/reference/hosted-and-browser-runtime.mdx`](../../docs/engineering/reference/hosted-and-browser-runtime.mdx).
