# Kubernetes and Rootless Podman Deployment

Apply the baseline parse-only Deployment and ClusterIP Service:

```sh
kubectl apply -f docker/k8s/deployment.yaml -f docker/k8s/service.yaml
```

The default manifest boots with `MAILWOMAN_PROFILE=parse-only`, `readOnlyRootFilesystem: true`, liveness on `/health`, and readiness on `/ready` without requiring a PersistentVolumeClaim.

To enable geocoding, reverse geocoding, or local PMTiles:

1. Populate a read-only volume with `mailwoman data pull` (`/data/db/wof/candidate.db` and optional `wof-polygons.db`).
2. Uncomment the `mailwoman-data` PVC mount in `deployment.yaml` and set `MAILWOMAN_PROFILE=geocoder` (or `full` with `MAILWOMAN_TILES_DIR=/tiles`).

For rootless Podman on SELinux hosts, append `:ro,Z` to host volume mounts:

```sh
podman run --rm -p 9895:9895 -v ./data:/data:ro,Z \
  -e MAILWOMAN_PROFILE=geocoder \
  -e MAILWOMAN_CANDIDATE_DB=/data/db/wof/candidate.db \
  ghcr.io/sister-software/mailwoman:latest
```
