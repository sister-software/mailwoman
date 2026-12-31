# Google Cloud Run, Firebase Hosting, and Compute Engine Deployment

Deploy `deploy/gcp/service.yaml` to Cloud Run:

```sh
gcloud run services replace deploy/gcp/service.yaml --region us-central1
```

## Two Cloud Run Modes and the 5M/Month Crossover

- **Mode A — Scale-to-zero with GCS `ObjectRangeVFS` (`< 5M` geocodes/month):** Keep `autoscaling.knative.dev/minScale: "0"` and read `candidate.db` and `wof-polygons.db` over byte-range requests (`createGCSByteSource`). Zero local disk provisioning is required.
- **Mode B — Local ephemeral SSD (`5M–20M` geocodes/month, `geocoder` tier):** Set `minScale: "1"`, allocate a `10 GiB` ephemeral `/tmp` volume, and sync `candidate.db` (~5.4 GB) from GCS on container startup so `node:sqlite` serves lookups under `10 ms` p50 with zero per-lookup GCS Class B operations.
- **High volume (`> 20M`/month) or `+osm` (`33 GB`):** Run Mailwoman on Compute Engine (`e2-medium` or ARM `t2a-standard-1`) with a `pd-balanced` SSD (`50 GB`), which avoids Cloud Run's `10 GiB` in-memory/ephemeral cap.

## Storage and Egress Warnings

- **Do not mount GCS FUSE (`gcsfuse`) for SQLite databases.** Random B-tree page reads over FUSE pay full-object caching penalties and file-locking overhead. Use `ObjectRangeVFS` (`createGCSByteSource`) or sync the sealed SQLite file onto local SSD.
- **Do not serve high-egress public vector tiles through Firebase Hosting (`$0.15/GB`) or Cloud CDN (`$0.08/GiB`).** `deploy/gcp/firebase.json` is intended for API traffic rewrites. For public PMTiles above a few hundred GB/month, serve tiles from Cloudflare R2 (`$0/GB` egress) in a hybrid topology.
