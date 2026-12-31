# Replicable Cloudflare Workers Deployment Kit

This directory reproduces the hosted `mailwoman.post` architecture on your own Cloudflare account with zero hardcoded `mailwoman.post` URLs.

## Architecture and Zone-Level Routing

One public hostname (`api.<YOUR_DOMAIN>`, backed by a proxied DNS record in `<YOUR_ZONE>`) fans out by path across three public Workers plus one private compute Worker:

| Route pattern                                                                        | Worker                | Role                                                                                                                                       |
| ------------------------------------------------------------------------------------ | --------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| `api.<YOUR_DOMAIN>/*`                                                                | `mailwoman-api`       | Stateless OGC discovery (`/`, `/conformance`, `/openapi.json`, `/collections`, `/dggs/*`), admission, and forwarding to `mailwoman-engine` |
| `api.<YOUR_DOMAIN>/collections/*/tiles*`, `/tileMatrixSets*`, `/tiles*`, `/styles/*` | `mailwoman-tiles`     | OGC API - Tiles 1.0 and MapLibre TileJSON 3.0 from R2 PMTiles                                                                              |
| `api.<YOUR_DOMAIN>/collections/*/items*`                                             | `mailwoman-gazetteer` | OGC API - Features item browsing and `/v1/*` lookups over R2 SQLite                                                                        |
| Service binding `API_BACKEND`                                                        | `mailwoman-engine`    | Neural parsing, geocoding, standardization, and reverse geocoding                                                                          |

Do not replace zone-level `routes` with `custom_domain = true` when splitting one hostname across multiple Workers. Cloudflare custom domains claim the entire hostname.

## R2 Bucket Isolation and Browser CORS

Create two separate R2 buckets so OpenStreetMap ODbL databases never sit behind a public R2 domain:

1. `<YOUR_PUBLIC_BUCKET>` holds permissive artifacts (`mailwoman/en-us/`, `mailwoman/gazetteer/*/candidate.db`, `mailwoman/gazetteer/*/admin-h3.db`, `mailwoman/polygons/*/wof-polygons.db`).
2. `<YOUR_OSM_PRIVATE_BUCKET>` holds `osm-planet/` ODbL databases (`places-osm.db`, `poi-osm.db`, `streets.db`) and stays private to `mailwoman-gazetteer`.

If you expose `<YOUR_PUBLIC_BUCKET>` for local browser geocoding (`?geocoder=local`), attach an R2 CORS rule permitting `GET` and `HEAD`, allowed headers `Range`, and exposed headers `Accept-Ranges, Content-Length, Content-Range, ETag`.

## Bootstrap and Deploy Steps

1. Stage and upload your R2 artifacts with S3 multipart upload (handles 5+ GB databases beyond `wrangler r2 object put` limits):

```sh
mailwoman cloudflare bootstrap --bucket <YOUR_PUBLIC_BUCKET> --profile geocoder --src ./staged-public
```

2. Replace `<YOUR_DOMAIN>`, `<YOUR_ZONE>`, and `<YOUR_*_BUCKET>` in all four `.wrangler.toml` files.
3. Set any optional secrets consistently across the public Workers (`MAILWOMAN_API_KEY`, `REQUEST_SIGNING_SECRET`, and `MAILWOMAN_LICENSE_KEY` on `mailwoman-engine`).
4. Deploy in dependency order:

```sh
wrangler deploy --config deploy/cloudflare/gazetteer-worker.wrangler.toml
wrangler deploy --config deploy/cloudflare/engine-worker.wrangler.toml
wrangler deploy --config deploy/cloudflare/tile-worker.wrangler.toml
wrangler deploy --config deploy/cloudflare/api-worker.wrangler.toml
```

5. Run a smoke verification against your live endpoint:

```sh
curl -sS "https://api.<YOUR_DOMAIN>/health"
curl -sS -X POST "https://api.<YOUR_DOMAIN>/parse" -H "content-type: application/json" -d '{"address":"350 Fifth Ave, New York, NY 10118"}'
curl -sS "https://api.<YOUR_DOMAIN>/reverse?lat=40.7484&lon=-73.9857"
```

## Five Operator Persona Quickstarts

- **Quick CLI endpoint:** `mailwoman serve --profile parse-only` (zero data directory) or `mailwoman serve --enable parse,geocode,reverse`.
- **Docker / Podman / Compose / Kubernetes:** `docker compose --profile parse-only up mailwoman-parse-only` or `kubectl apply -f docker/k8s/`.
- **Hono / Fastify embedder:** `app.route("/geo", mailwomanHono({ profile: "geocoder" }))` (Node) or `fastify.register(mailwomanFastify, { profile: "geocoder", prefix: "/geo" })`. Edge Hono runtimes mount `createMailwomanAPI` from `@mailwoman/api/app`.
- **Self-hosted geocoder + tile server:** `mailwoman serve --profile full --tiles-dir ./tiles` or `docker compose --profile full-with-tiles up mailwoman-full`.
- **Cloudflare replica:** Follow the four `wrangler deploy` commands above with `mailwoman cloudflare bootstrap`.
