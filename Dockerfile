# syntax=docker/dockerfile:1
#
# ghcr.io/sister-software/mailwoman — "docker run → geocoding endpoint" for non-JS stacks.
#
# The image installs the published @mailwoman/* packages from npm rather than building the monorepo:
# mailwoman, the native API and the drop-in servers, with the weights. What runs here is what a consumer
# installs. docker/package.json lists the packages, and docker/server.ts is the entrypoint, a unified HTTP
# and OGC API that answers parse requests when no data volume is mounted.
#
# MAILWOMAN_VERSION sets the version of every package. The publish workflow passes the release version,
# so a tagged image holds the packages of that release. A build without the argument installs `latest`.
#
# Model WEIGHTS ship IN the image (they arrive with @mailwoman/neural-weights-en-us). The gazetteer /
# resolver DBs are volume-mounted read-only at $MAILWOMAN_DATA_ROOT (=/data): `-v <host-data>:/data:ro`.
# Parse works with no volume; geocode lights up when /data holds a gazetteer.
#
# Multi-arch (linux/amd64 and linux/arm64) — @mailwoman/neural ships prebuilt Rust N-API addons for linux
# x64 and arm64 (glibc and musl) with an embedded WebAssembly SIMD fallback, so no ONNX Runtime or libgomp1
# is required.
#
# Targets:
#   - runtime (default, last stage): node:24.24-trixie-slim, UID 1000 (`node`), CMD ["node", "server.ts"]
#   - runtime-distroless (opt-in):   gcr.io/distroless/nodejs24-debian13:nonroot, UID 65532, CMD ["server.ts"]

# ---- install stage: resolve + fetch the published npm packages ----
FROM docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS install

ARG MAILWOMAN_VERSION=latest

WORKDIR /app

COPY docker/package.json ./package.json

# Every package in docker/package.json is set to MAILWOMAN_VERSION before the install. The release
# moves all @mailwoman/* packages in lockstep, so one version names a consistent set.
RUN node -e "const fs = require('node:fs'); const manifest = JSON.parse(fs.readFileSync('package.json', 'utf8')); for (const name of Object.keys(manifest.dependencies)) manifest.dependencies[name] = process.env.MAILWOMAN_VERSION; fs.writeFileSync('package.json', JSON.stringify(manifest, null, 2))" \
	&& npm install --omit=dev --no-audit --no-fund --ignore-scripts --loglevel=error \
	&& npm cache clean --force \
	&& mkdir -p /data-empty \
	&& chmod -R a+rX /app /data-empty

# ---- opt-in distroless runtime stage (no shell, no package manager, UID 65532) ----
# Build with: docker build --target runtime-distroless ...
# Distroless sets ENTRYPOINT ["/nodejs/bin/node"], so CMD passes script paths without a leading `node`.
FROM gcr.io/distroless/nodejs24-debian13:nonroot@sha256:5fdb66b60fd1637afb585b529db7d4a3c58df77d6deecae93e6fb918844497fe AS runtime-distroless

ENV NODE_ENV=production \
	MAILWOMAN_DATA_ROOT=/data

WORKDIR /app

COPY --from=install --chown=65532:65532 /app/node_modules ./node_modules
COPY --from=install --chown=65532:65532 /app/package.json ./package.json
COPY --chown=65532:65532 --chmod=0644 docker/server.ts ./server.ts
COPY --from=install --chown=65532:65532 /data-empty /data

VOLUME ["/data"]

USER 65532:65532

EXPOSE 9895

HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
	CMD ["/nodejs/bin/node", "-e", "((p=process.env.MAILWOMAN_PORT||process.env.PORT||9895,h=(process.env.MAILWOMAN_HOST||process.env.HOST||'').trim().replace(/^\\[([^\\]]*:[^\\]]*)\\]$/,'$1'))=>Promise.any((h&&h!=='::'?[`http://${h==='0.0.0.0'?'127.0.0.1':h.includes(':')?`[${h}]`:h}:${p}/health`]:[`http://127.0.0.1:${p}/health`,`http://[::1]:${p}/health`]).map(u=>fetch(u).then(r=>r.ok||Promise.reject()))).then(()=>process.exit(0),()=>process.exit(1)))()"]

LABEL org.opencontainers.image.title="mailwoman" \
	org.opencontainers.image.description="Mailwoman postal-address parser + geocoder (distroless variant) — unified HTTP and OGC API (parse, geocode, batch, format, OGC API Common/Features/Search/DGGS). Weights baked in; gazetteer volume-mounted at /data." \
	org.opencontainers.image.source="https://github.com/sister-software/mailwoman" \
	org.opencontainers.image.url="https://mailwoman.post" \
	org.opencontainers.image.documentation="https://mailwoman.post/docs" \
	org.opencontainers.image.licenses="AGPL-3.0-only OR LicenseRef-Commercial" \
	org.opencontainers.image.vendor="Sister Software" \
	org.opencontainers.image.resource.cpu="1000m" \
	org.opencontainers.image.resource.memory="1Gi" \
	org.opencontainers.image.resource.ephemeral-storage="128Mi"

CMD ["server.ts"]

# ---- default slim runtime stage (kept last so `docker build .` preserves existing CMD overrides) ----
FROM docker.io/library/node:26.15.0-trixie-slim@sha256:d1bc497dd8ceb2b022365a924f667bca16d1cfe64079911ede70f426a8346818 AS runtime

ENV NODE_ENV=production \
	MAILWOMAN_DATA_ROOT=/data

WORKDIR /app

COPY --from=install --chown=node:node /app/node_modules ./node_modules
COPY --from=install --chown=node:node /app/package.json ./package.json
# Node 24 strips the types of a .ts file outside node_modules, so the entrypoint runs as source.
COPY --chown=node:node --chmod=0644 docker/server.ts ./server.ts

# Strip unused bundled package managers (npm/corepack/yarn) from the runtime layer so their
# transitive libraries do not ship in the image, and prepare the read-only mount point for /data.
# Empty (the default) → the server boots parse-only.
RUN rm -rf /usr/local/lib/node_modules/npm /usr/local/lib/node_modules/corepack \
		/usr/local/bin/npm /usr/local/bin/npx /usr/local/bin/corepack \
		/opt/yarn* /usr/local/bin/yarn /usr/local/bin/yarnpkg \
	&& mkdir -p /data && chown node:node /data && chmod 0755 /data
VOLUME ["/data"]

# node:24-slim ships an unprivileged `node` user (uid 1000) — run as it, never root.
USER node

# Default port is 9895 (override with MAILWOMAN_PORT or PORT); binds `::` by default (override with MAILWOMAN_HOST or HOST).
EXPOSE 9895

# Node 24 has global fetch, so the healthcheck needs no curl/wget in the slim image.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
	CMD ["node", "-e", "((p=process.env.MAILWOMAN_PORT||process.env.PORT||9895,h=(process.env.MAILWOMAN_HOST||process.env.HOST||'').trim().replace(/^\\[([^\\]]*:[^\\]]*)\\]$/,'$1'))=>Promise.any((h&&h!=='::'?[`http://${h==='0.0.0.0'?'127.0.0.1':h.includes(':')?`[${h}]`:h}:${p}/health`]:[`http://127.0.0.1:${p}/health`,`http://[::1]:${p}/health`]).map(u=>fetch(u).then(r=>r.ok||Promise.reject()))).then(()=>process.exit(0),()=>process.exit(1)))()"]

LABEL org.opencontainers.image.title="mailwoman" \
	org.opencontainers.image.description="Mailwoman postal-address parser + geocoder — unified HTTP and OGC API (parse, geocode, batch, format, OGC API Common/Features/Search/DGGS). Weights baked in; gazetteer volume-mounted at /data." \
	org.opencontainers.image.source="https://github.com/sister-software/mailwoman" \
	org.opencontainers.image.url="https://mailwoman.post" \
	org.opencontainers.image.documentation="https://mailwoman.post/docs" \
	org.opencontainers.image.licenses="AGPL-3.0-only OR LicenseRef-Commercial" \
	org.opencontainers.image.vendor="Sister Software" \
	org.opencontainers.image.resource.cpu="1000m" \
	org.opencontainers.image.resource.memory="1Gi" \
	org.opencontainers.image.resource.ephemeral-storage="128Mi"

# Default: the unified HTTP and OGC API. Drop-in servers are also installed — override CMD to run one instead:
#   node node_modules/@mailwoman/nominatim/out/cli/main.js   (Nominatim-compatible /search /reverse, port 8080)
#   node node_modules/@mailwoman/photon/out/cli/main.js       (Photon-compatible /api /reverse, port 2322)
#   node node_modules/@mailwoman/libpostal/out/cli/main.js    (libpostal-compatible /parse /expand, port 8081)
# See docker/README.md + docker/docker-compose.yml.
CMD ["node", "server.ts"]
