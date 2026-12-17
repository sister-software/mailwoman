# syntax=docker/dockerfile:1
#
# A minimal Mailwoman image you build yourself, for the case where the published
# ghcr.io/sister-software/mailwoman image does not fit: you want a different dependency set, a pinned
# version line, or your own entrypoint.
#
# Derived from the repo-root Dockerfile that produces the published image. Every constraint below is
# one that file already encodes; the differences are that versions are pinned rather than "latest",
# the dependency set is parse-plus-geocode rather than every drop-in server, and the entrypoint is
# yours.
#
# linux/amd64 only. onnxruntime-node ships glibc x64 prebuilds, so the base is Debian slim — an Alpine
# (musl) base has no prebuild to install.

# ---- install stage: fetch the published npm packages ----
FROM node:24-slim AS install

WORKDIR /app

# Pin the published line you tested against. Check `npm view mailwoman version` before building if you
# want a newer release.
RUN npm init -y >/dev/null \
	&& npm install --omit=dev --no-audit --no-fund --loglevel=error \
		mailwoman@12.1.0 \
		@mailwoman/neural@12.1.0 \
		@mailwoman/neural-weights-en-us@12.1.0 \
		@mailwoman/resolver@12.1.0 \
		@mailwoman/resolver-wof-sqlite@12.1.0 \
	&& npm cache clean --force

# Remove unused ONNX Runtime platform binaries and GPU providers (saves ~440 MB in node_modules;
# CPU inference loads only libonnxruntime.so.1 and onnxruntime_binding.node).
RUN rm -rf node_modules/onnxruntime-node/bin/napi-v6/win32 \
		node_modules/onnxruntime-node/bin/napi-v6/darwin \
	&& rm -f node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime_providers_cuda.so \
		node_modules/onnxruntime-node/bin/napi-v6/linux/x64/libonnxruntime_providers_tensorrt.so

# ---- runtime stage ----
FROM node:24-slim AS runtime

# libgomp1 is the OpenMP runtime onnxruntime-node links for threaded inference. Everything else the
# prebuilt binary needs (libstdc++6, libc) is already in node:24-slim.
RUN apt-get update \
	&& apt-get install -y --no-install-recommends libgomp1 \
	&& rm -rf /var/lib/apt/lists/*

# Mount your data root at /data; the resolver discovers /data/db/wof/candidate.db automatically.
# Set MAILWOMAN_CANDIDATE_DB only when the database lives outside /data (pointing at the real file,
# not a host-path symlink), because an explicit path does not fall back to /data if missing. Set it only for a gazetteer that
# lives outside the data root — and point it at the real file, not a symlink: an absolute-path symlink
# created on the host dangles inside the container, and a dangling link reads as absent.
ENV NODE_ENV=production \
	MAILWOMAN_DATA_ROOT=/data

WORKDIR /app

COPY --from=install --chown=node:node /app/node_modules ./node_modules
# The filename matches the example asset as downloaded, so `docker build` works on a directory holding
# the two files saved straight from the docs site.
COPY --chown=node:node mailwoman-server.mjs ./mailwoman-server.mjs

# Both resolver backends open SQLite read-only, so mount this `:ro`. Per-state rooftop databases are
# WAL-mode: keep their -wal and -shm siblings in the same mount, or those addresses fall back to a
# coarser resolution tier.
RUN mkdir -p /data && chown node:node /data
VOLUME ["/data"]

# node:24-slim ships an unprivileged `node` user (uid 1000). Run as it, never root.
USER node

EXPOSE 9895

# Node 24 provides global fetch, so the health check needs no curl or wget.
# The 60 s start period gives cold or CPU-throttled containers headroom to load the model.
HEALTHCHECK --interval=30s --timeout=5s --start-period=60s --retries=3 \
	CMD ["node", "-e", "fetch('http://127.0.0.1:9895/health').then(r=>process.exit(r.ok?0:1)).catch(()=>process.exit(1))"]

CMD ["node", "mailwoman-server.mjs"]
