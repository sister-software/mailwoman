#!/usr/bin/env bash
# SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
# SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

# Builds split regional or planet PMTiles archives on an AWS arm64 EC2 instance using the release `hrt` binary and
# uploads each built archive to the private `mailwoman-tiles` R2 bucket under `tiles/`.
#
# Runs as EC2 user data on Ubuntu 24.04 or Amazon Linux 2023 (arm64, recommended r7gd.8xlarge with 32 vCPUs, 256 GiB
# RAM, and local NVMe instance store). Use Ubuntu 24.04 when consuming binaries built on GitHub's ubuntu-24.04-arm
# runner so host glibc matches the binary. The instance terminates when this script exits, whether the build succeeded
# or failed, and a timer terminates it after MAX_HOURS regardless.
#
# Inputs from SSM Parameter Store:
#   /mailwoman/basemaps/r2-access-key-id, r2-secret-access-key, r2-endpoint
#
# Required environment variables:
#   AREA            Geofabrik area name (such as japan) or "planet"
#   GEOFABRIK_PATH  Geofabrik path without suffix (such as asia/japan); unused when AREA=planet
#   BBOX            west,south,east,north degrees for regional Overture extracts; ignored when AREA=planet
#   OUTPUT_PREFIX   R2 key prefix under tiles/, such as tiles/planet-2026-12
#
# Optional environment variables:
#   LAYERS                  Comma-separated split archives to build
#                           (default: geography,streets,buildings,districts,buildings3d)
#   BUILDINGS_MODE          "full" to build MVT buildings.pmtiles, or "address-only" to skip MVT footprints (default: full)
#   HRT_BINARY_KEY          R2 key for a prebuilt arm64 hrt binary (default: bin/hrt-linux-aarch64)
#   HRT_INPUTS_PREFIX       R2 prefix holding WOF-generated borders.json, places.csv, and wof-wikidata.csv (default: inputs/wof-hrt)
#   SSM_PREFIX              SSM Parameter Store prefix for r2-access-key-id, r2-secret-access-key, r2-endpoint (default: /mailwoman/basemaps)
#   ENABLE_COMMERCIAL       "true" to run hrt commercial-analyze on Overture Places (default: false)
#   OSM_STAGING_PREFIX      Optional R2 prefix under osm-staging/ (for example osm-staging/2026-12-10) to fuse #3515 hrt extract into the streets PBF pass
#   ENABLE_WORLDCOVER       "true" to stream ESA WorldCover 2021 GeoTIFFs from s3://esa-worldcover/v200/2021/map/ when building nature (default: false)
#   WORLDCOVER_CACHE_PREFIX Optional R2 prefix (for example inputs/worldcover-2021-parquet) to reuse/cache extracted WorldCover GeoParquet tiles
#   WORLDCOVER_JOBS         Concurrent ESA WorldCover tile workers (default: 6; bounded for 36k×36k tiles on 256 GiB RAM)
#   WORLDCOVER_KEY          Optional single R2 key for pre-extracted WorldCover GeoParquet when building nature (default: empty)
#   TREETOPS_KEY            Optional R2 key for canopy treetops GeoParquet when building nature (default: empty)
#   THREADS                 RAYON_NUM_THREADS override (default: nproc, locked at 32 on r7gd.8xlarge)
#   CHUNK_MB                Sort chunk size in MiB (default: 128 on >= 128 GiB RAM, 64 otherwise)
#   GZIP_LEVEL              Tile gzip level 0..9 (default: 6)
#   MAX_HOURS               Hard shutdown timer in hours (default: 36)
#   BUCKET                  Destination R2 bucket (must stay mailwoman-tiles)
set -euo pipefail
ulimit -n 65536 || true

: "${AREA:?Geofabrik area name, such as japan, or planet}"
: "${GEOFABRIK_PATH:=}"
: "${BBOX:=}"
: "${OUTPUT_PREFIX:?R2 key prefix under tiles/, such as tiles/planet-2026-12}"
: "${LAYERS:=geography,streets,buildings,districts,buildings3d}"
: "${BUILDINGS_MODE:=full}"
: "${HRT_BINARY_KEY:=bin/hrt-linux-aarch64}"
: "${HRT_INPUTS_PREFIX:=inputs/wof-hrt}"
: "${SSM_PREFIX:=/mailwoman/basemaps}"
: "${ENABLE_COMMERCIAL:=false}"
: "${OSM_STAGING_PREFIX:=}"
: "${ENABLE_WORLDCOVER:=false}"
: "${WORLDCOVER_CACHE_PREFIX:=}"
: "${WORLDCOVER_JOBS:=6}"
: "${WORLDCOVER_KEY:=}"
: "${TREETOPS_KEY:=}"
: "${GZIP_LEVEL:=6}"
: "${MAX_HOURS:=36}"
: "${BUCKET:=mailwoman-tiles}"

if [[ "$BUCKET" != "mailwoman-tiles" || "$OUTPUT_PREFIX" != tiles/* ]]; then
	echo "refusing ${BUCKET}/${OUTPUT_PREFIX}: builds go to mailwoman-tiles under tiles/, served only as XYZ tiles"
	exit 1
fi

if [[ -n "$OSM_STAGING_PREFIX" && "$OSM_STAGING_PREFIX" != osm-staging/* ]]; then
	echo "refusing OSM_STAGING_PREFIX=${OSM_STAGING_PREFIX}: must stay under osm-staging/"
	exit 1
fi

if [[ "$BUILDINGS_MODE" != "full" && "$BUILDINGS_MODE" != "address-only" ]]; then
	echo "BUILDINGS_MODE must be full or address-only, got ${BUILDINGS_MODE}"
	exit 1
fi

PLANET=false
if [[ "$AREA" == "planet" ]]; then
	PLANET=true
else
	: "${GEOFABRIK_PATH:?GEOFABRIK_PATH is required when AREA is not planet}"
	: "${BBOX:?BBOX (west,south,east,north) is required when AREA is not planet}"
fi

LOG=/var/log/hrt-build.log
exec > >(tee -a "$LOG") 2>&1

LOG_SYNC_PID=""
finish() {
	local status=$?
	echo "hrt build exited with status $status"
	if [[ -n "$LOG_SYNC_PID" ]]; then
		kill "$LOG_SYNC_PID" 2>/dev/null || true
	fi
	if command -v rclone > /dev/null && [[ -n "${RCLONE_S3_ENDPOINT:-}" ]]; then
		rclone copyto "$LOG" ":s3:${BUCKET}/${OUTPUT_PREFIX}.log" || true
	fi
	shutdown -h now
}
trap finish EXIT
shutdown -h "+$((MAX_HOURS * 60))"

export AWS_REGION="${AWS_REGION:-us-west-2}"
export HOME="${HOME:-/root}"
export RAYON_NUM_THREADS="${THREADS:-$(nproc)}"
if [[ -z "${CHUNK_MB:-}" ]]; then
	MEM_GIB=$(awk '/MemTotal:/ {printf "%d", $2 / 1048576}' /proc/meminfo)
	if (( MEM_GIB >= 128 )); then
		CHUNK_MB=128
	else
		CHUNK_MB=64
	fi
fi
export TMPDIR=/mnt/build/tmp

WORK=/mnt/build
mkdir -p "$WORK"
NVME=$(lsblk -dpno NAME,MODEL | awk '/Instance Storage/ {print $1; exit}')
if [[ -n "$NVME" ]]; then
	if command -v mkfs.xfs > /dev/null; then
		mkfs.xfs -f -q "$NVME"
	else
		mkfs.ext4 -F -q "$NVME"
	fi
	mount -o noatime "$NVME" "$WORK"
fi
mkdir -p "$WORK/sources" "$WORK/out" "$TMPDIR"
cd "$WORK"
df -h "$WORK" | tail -1
echo "host config: threads=${RAYON_NUM_THREADS} chunk-mb=${CHUNK_MB} gzip-level=${GZIP_LEVEL} layers=${LAYERS} buildings_mode=${BUILDINGS_MODE}"

has_layer() {
	[[ ",${LAYERS}," == *",$1,"* ]]
}

needs_pbf() {
	has_layer geography || has_layer streets || has_layer nature || has_layer buildings3d
}

echo "== packages"
if command -v dnf > /dev/null; then
	dnf install -y -q unzip
elif command -v apt-get > /dev/null; then
	export DEBIAN_FRONTEND=noninteractive
	apt-get update -qq
	apt-get install -y -qq unzip curl ca-certificates
fi
if ! command -v aws > /dev/null; then
	curl -fsSL -o awscliv2.zip https://awscli.amazonaws.com/awscli-exe-linux-aarch64.zip
	unzip -o -q awscliv2.zip && ./aws/install > /dev/null
	rm -rf awscliv2.zip aws
fi
curl -fsSL -o duckdb.zip https://github.com/duckdb/duckdb/releases/download/v1.2.2/duckdb_cli-linux-aarch64.zip
unzip -o -q duckdb.zip && install duckdb /usr/local/bin/duckdb
curl -fsSL https://rclone.org/install.sh | bash > /dev/null

param() {
	aws ssm get-parameter --with-decryption --name "${SSM_PREFIX}/$1" --query Parameter.Value --output text
}
export RCLONE_S3_PROVIDER=Cloudflare RCLONE_S3_REGION=auto RCLONE_S3_NO_CHECK_BUCKET=true
RCLONE_S3_ACCESS_KEY_ID=$(param r2-access-key-id)
RCLONE_S3_SECRET_ACCESS_KEY=$(param r2-secret-access-key)
RCLONE_S3_ENDPOINT=$(param r2-endpoint)
export RCLONE_S3_ACCESS_KEY_ID RCLONE_S3_SECRET_ACCESS_KEY RCLONE_S3_ENDPOINT

# Stream the build log to R2 every 5 minutes so spot interruptions or forced shutdowns keep diagnostic output.
(
	while true; do
		sleep 300
		rclone copyto "$LOG" ":s3:${BUCKET}/${OUTPUT_PREFIX}.log" || true
	done
) &
LOG_SYNC_PID=$!

echo "== hrt binary and WOF reference inputs"
rclone copyto ":s3:${BUCKET}/${HRT_BINARY_KEY}" "$WORK/hrt"
chmod +x "$WORK/hrt"
HRT="$WORK/hrt"

if has_layer geography || has_layer streets; then
	rclone copyto ":s3:${BUCKET}/${HRT_INPUTS_PREFIX}/borders.json" "$WORK/sources/borders.json"
	rclone copyto ":s3:${BUCKET}/${HRT_INPUTS_PREFIX}/wof-wikidata.csv" "$WORK/sources/wof-wikidata.csv" || true
fi
if has_layer streets; then
	rclone copyto ":s3:${BUCKET}/${HRT_INPUTS_PREFIX}/places.csv" "$WORK/sources/places.csv"
fi
WOF_WIKIDATA_ARG=()
if [[ -f "$WORK/sources/wof-wikidata.csv" ]]; then
	WOF_WIKIDATA_ARG=("wof-wikidata=$WORK/sources/wof-wikidata.csv")
fi

fetch() {
	curl -fsSL --retry 5 --retry-delay 15 --retry-all-errors --connect-timeout 60 -o "$WORK/sources/$1" "$2"
}

if has_layer streets; then
	if ! curl -fsSL --retry 2 --connect-timeout 30 --max-time 900 -o "$WORK/sources/qrank.csv.gz" \
		https://qrank.toolforge.org/download/qrank.csv.gz; then
		echo "QRank unavailable; building without POI popularity ranks"
		printf 'Entity,QRank\n' | gzip > "$WORK/sources/qrank.csv.gz"
	fi
fi

echo "== static and OSM inputs (background)"
PBF="$WORK/sources/${AREA}.osm.pbf"
(
	if needs_pbf; then
		if $PLANET; then
			{ AWS_REGION=us-east-1 aws s3 cp --no-sign-request --only-show-errors \
				s3://osm-pds/planet-latest.osm.pbf "$PBF" ||
				fetch "${AREA}.osm.pbf" https://planet.openstreetmap.org/pbf/planet-latest.osm.pbf; } &
		else
			fetch "${AREA}.osm.pbf" "https://download.geofabrik.de/${GEOFABRIK_PATH}-latest.osm.pbf" &
		fi
	fi
	if has_layer geography || (has_layer nature && ([[ -n "$WORLDCOVER_KEY" ]] || [[ "$ENABLE_WORLDCOVER" == "true" ]])); then
		fetch natural_earth_vector.gpkg.zip https://naciscdn.org/naturalearth/packages/natural_earth_vector.gpkg.zip &
		fetch daylight-landcover.gpkg https://r2-public.protomaps.com/datasets/daylight-landcover.gpkg &
	fi
	if has_layer geography; then
		fetch water-polygons-split-3857.zip https://osmdata.openstreetmap.de/download/water-polygons-split-3857.zip &
		fetch land-polygons-split-3857.zip https://osmdata.openstreetmap.de/download/land-polygons-split-3857.zip &
	fi
	if has_layer geography || has_layer streets; then
		fetch pgf-encoding.zip https://wipfli.github.io/pgf-encoding/pgf-encoding.zip &
	fi
	status=0
	for job in $(jobs -p); do wait "$job" || status=1; done
	exit "$status"
) > download.log 2>&1 &
DOWNLOAD_PID=$!

RELEASE=$(duckdb -noheader -list -c "INSTALL httpfs; LOAD httpfs; SELECT latest FROM read_json('https://stac.overturemaps.org/catalog.json')")
[[ -n "$RELEASE" ]] || { echo "no Overture release found"; exit 1; }
echo "Overture release: ${RELEASE}"

BOUNDS_ARG=()
BBOX_FILTER="TRUE"
if ! $PLANET; then
	IFS=',' read -r XMIN YMIN XMAX YMAX <<< "$BBOX"
	BBOX_FILTER="bbox.xmin <= ${XMAX} AND bbox.xmax >= ${XMIN} AND bbox.ymin <= ${YMAX} AND bbox.ymax >= ${YMIN}"
	BOUNDS_ARG=("bounds=${BBOX}")
fi

BUILDINGS_DIR="$WORK/sources/overture-buildings/theme=buildings"
if (has_layer buildings && [[ "$BUILDINGS_MODE" == "full" ]]) || has_layer buildings3d; then
	echo "== Overture buildings"
	mkdir -p "$BUILDINGS_DIR"
	if $PLANET; then
		aws s3 sync --no-sign-request --only-show-errors \
			"s3://overturemaps-us-west-2/release/${RELEASE}/theme=buildings/" "$BUILDINGS_DIR/"
	else
		mkdir -p "$BUILDINGS_DIR/type=building" "$BUILDINGS_DIR/type=building_part"
		for btype in building building_part; do
			duckdb -c "
			INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';
			COPY (
				SELECT * FROM read_parquet(
					's3://overturemaps-us-west-2/release/${RELEASE}/theme=buildings/type=${btype}/*.parquet',
					hive_partitioning=1, union_by_name=1
				) WHERE ${BBOX_FILTER}
			) TO '${BUILDINGS_DIR}/type=${btype}/data.parquet' (FORMAT PARQUET);"
		done
	fi
fi

COMMERCIAL_AREAS_ARG=()
if [[ "$ENABLE_COMMERCIAL" == "true" ]] && (has_layer buildings || has_layer streets || has_layer buildings3d); then
	echo "== Overture places + hrt commercial-analyze"
	PLACES_DIR="$WORK/sources/overture-places/theme=places/type=place"
	mkdir -p "$PLACES_DIR"
	if $PLANET; then
		aws s3 sync --no-sign-request --only-show-errors \
			"s3://overturemaps-us-west-2/release/${RELEASE}/theme=places/type=place/" "$PLACES_DIR/"
	else
		duckdb -c "
		INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';
		COPY (
			SELECT * FROM read_parquet(
				's3://overturemaps-us-west-2/release/${RELEASE}/theme=places/type=place/*.parquet',
				hive_partitioning=1, union_by_name=1
			) WHERE ${BBOX_FILTER}
		) TO '${PLACES_DIR}/data.parquet' (FORMAT PARQUET);"
	fi
	"$HRT" commercial-analyze "$BUILDINGS_DIR" "$WORK/sources/overture-places/theme=places" "$WORK/commercial-out" "${BOUNDS_ARG[@]}"
	rm -rf "$WORK/sources/overture-places" "$WORK/sources/overture-buildings"
	BUILDINGS_DIR="$WORK/commercial-out/theme=buildings"
	COMMERCIAL_AREAS_ARG=("commercial-areas=$WORK/commercial-out/commercial-areas.parquet")
fi

DIVISIONS_DIR="$WORK/sources/overture-divisions/theme=divisions/type=division_area"
if has_layer districts; then
	echo "== Overture divisions"
	mkdir -p "$DIVISIONS_DIR"
	if $PLANET; then
		aws s3 sync --no-sign-request --only-show-errors \
			"s3://overturemaps-us-west-2/release/${RELEASE}/theme=divisions/type=division_area/" "$DIVISIONS_DIR/"
	else
		duckdb -c "
		INSTALL httpfs; LOAD httpfs; SET s3_region='us-west-2';
		COPY (
			SELECT * FROM read_parquet(
				's3://overturemaps-us-west-2/release/${RELEASE}/theme=divisions/type=division_area/*.parquet',
				hive_partitioning=1, union_by_name=1
			) WHERE subtype IN ('borough', 'locality', 'localadmin', 'macrohood', 'neighborhood', 'microhood')
				AND ${BBOX_FILTER}
		) TO '${DIVISIONS_DIR}/data.parquet' (FORMAT PARQUET);"
	fi
fi

echo "== waiting for static and OSM downloads"
if ! wait "$DOWNLOAD_PID"; then
	tail -n 40 download.log
	exit 1
fi

verify_and_upload() {
	local file="$1"
	local suffix="$2"
	local min_tiles="$3"
	local require_layers="$4"
	local key="${OUTPUT_PREFIX}-${suffix}.pmtiles"
	local inspect_args=("min-tiles=${min_tiles}" "min-bytes=1024")
	if [[ -n "$require_layers" ]]; then
		inspect_args+=("require-layer=${require_layers}")
	fi
	"$HRT" inspect "$file" "${inspect_args[@]}"
	ls -lh "$file"
	rclone copyto --s3-chunk-size 64M --s3-upload-concurrency 8 "$file" ":s3:${BUCKET}/${key}"
	echo "uploaded ${BUCKET}/${key}"
	rm -f "$file"
	df -h "$WORK" | tail -1
}

if has_layer geography; then
	echo "== build geography"
	"$HRT" basemap-test "$PBF" "$WORK/out/geography.pmtiles" \
		layer=earth,water,boundaries,landcover \
		borders="$WORK/sources/borders.json" \
		"${WOF_WIKIDATA_ARG[@]}" \
		ne="$WORK/sources/natural_earth_vector.gpkg.zip" \
		osm-water="$WORK/sources/water-polygons-split-3857.zip" \
		osm-land="$WORK/sources/land-polygons-split-3857.zip" \
		landcover="$WORK/sources/daylight-landcover.gpkg" \
		pgf="$WORK/sources/pgf-encoding.zip" \
		chunk-mb="$CHUNK_MB" gzip-level="$GZIP_LEVEL" "${BOUNDS_ARG[@]}"
	verify_and_upload "$WORK/out/geography.pmtiles" geography 1 "earth,water,boundaries"
	rm -rf "$WORK/sources/water-polygons-split-3857"* "$WORK/sources/land-polygons-split-3857"*
fi

if has_layer streets; then
	if [[ -n "$OSM_STAGING_PREFIX" ]]; then
		echo "== build streets + #3515 osm-staging via single-pass hrt extract"
		rm -rf "$WORK/osm-staging"
		"$HRT" extract "$PBF" "$WORK/osm-staging" \
			borders="$WORK/sources/borders.json" \
			tiles="$WORK/out/streets.pmtiles" \
			layer=roads,places,pois,landuse,infrastructure,facilities,buildings no-footprints \
			places="$WORK/sources/places.csv" \
			"${WOF_WIKIDATA_ARG[@]}" \
			qrank="$WORK/sources/qrank.csv.gz" \
			pgf="$WORK/sources/pgf-encoding.zip" \
			"${COMMERCIAL_AREAS_ARG[@]}" \
			chunk-mb="$CHUNK_MB" gzip-level="$GZIP_LEVEL" "${BOUNDS_ARG[@]}"
		verify_and_upload "$WORK/out/streets.pmtiles" streets 1 "roads,places,pois,landuse,buildings"
		echo "== upload #3515 osm-staging to ${BUCKET}/${OSM_STAGING_PREFIX}"
		rclone copy --transfers 64 --checkers 64 --fast-list --s3-chunk-size 64M "$WORK/osm-staging" ":s3:${BUCKET}/${OSM_STAGING_PREFIX}"
		rm -rf "$WORK/osm-staging"
		df -h "$WORK" | tail -1
	else
		echo "== build streets (includes address_label points via buildings no-footprints)"
		"$HRT" basemap-test "$PBF" "$WORK/out/streets.pmtiles" \
			layer=roads,places,pois,landuse,infrastructure,facilities,buildings no-footprints \
			borders="$WORK/sources/borders.json" \
			places="$WORK/sources/places.csv" \
			"${WOF_WIKIDATA_ARG[@]}" \
			qrank="$WORK/sources/qrank.csv.gz" \
			pgf="$WORK/sources/pgf-encoding.zip" \
			"${COMMERCIAL_AREAS_ARG[@]}" \
			chunk-mb="$CHUNK_MB" gzip-level="$GZIP_LEVEL" "${BOUNDS_ARG[@]}"
		verify_and_upload "$WORK/out/streets.pmtiles" streets 1 "roads,places,pois,landuse,buildings"
	fi
	rm -f "$WORK/commercial-out/commercial-areas.parquet"
fi

if has_layer districts; then
	echo "== build districts"
	"$HRT" basemap-test - "$WORK/out/districts.pmtiles" \
		layer=districts \
		overture-divisions="$WORK/sources/overture-divisions/theme=divisions" \
		chunk-mb="$CHUNK_MB" gzip-level="$GZIP_LEVEL" "${BOUNDS_ARG[@]}"
	verify_and_upload "$WORK/out/districts.pmtiles" districts 1 "districts"
	rm -rf "$WORK/sources/overture-divisions"
fi

if has_layer buildings && [[ "$BUILDINGS_MODE" == "full" ]]; then
	echo "== build buildings (Overture footprints only; address points live in streets)"
	"$HRT" basemap-test - "$WORK/out/buildings.pmtiles" \
		layer=buildings \
		overture-buildings="$BUILDINGS_DIR" \
		chunk-mb="$CHUNK_MB" gzip-level="$GZIP_LEVEL" "${BOUNDS_ARG[@]}"
	verify_and_upload "$WORK/out/buildings.pmtiles" buildings 1 "buildings"
fi

if has_layer buildings3d; then
	echo "== build buildings3d (MWB2 coarse=12,13 + z14)"
	"$HRT" building-tiles "$BUILDINGS_DIR" "$WORK/out/buildings3d.pmtiles" \
		osm="$PBF" coarse=12,13 "${BOUNDS_ARG[@]}"
	verify_and_upload "$WORK/out/buildings3d.pmtiles" buildings3d 1 ""
fi
rm -rf "$WORK/sources/overture-buildings" "$WORK/commercial-out"

if has_layer nature; then
	echo "== build nature"
	NATURE_ARGS=(osm="$PBF")
	NATURE_REQUIRED="trees"
	WC_PARQUET_DIR="$WORK/sources/worldcover-parquet"
	if [[ -n "$WORLDCOVER_KEY" ]]; then
		rclone copyto ":s3:${BUCKET}/${WORLDCOVER_KEY}" "$WORK/sources/worldcover.parquet"
		NATURE_ARGS+=(
			worldcover="$WORK/sources/worldcover.parquet"
			ne="$WORK/sources/natural_earth_vector.gpkg.zip"
			landcover="$WORK/sources/daylight-landcover.gpkg"
		)
		NATURE_REQUIRED="trees,landcover"
	elif [[ "$ENABLE_WORLDCOVER" == "true" ]]; then
		mkdir -p "$WC_PARQUET_DIR" "$WORK/sources/worldcover-tif"
		CACHED_WC=false
		if [[ -n "$WORLDCOVER_CACHE_PREFIX" ]]; then
			echo "== checking R2 WorldCover Parquet cache at ${BUCKET}/${WORLDCOVER_CACHE_PREFIX}"
			if rclone copy --transfers 64 --checkers 64 --fast-list ":s3:${BUCKET}/${WORLDCOVER_CACHE_PREFIX}" "$WC_PARQUET_DIR" && [[ -n "$(find "$WC_PARQUET_DIR" -maxdepth 1 -name '*.parquet' -print -quit)" ]]; then
				CACHED_WC=true
				echo "reused cached WorldCover GeoParquet tiles from ${WORLDCOVER_CACHE_PREFIX}"
			fi
		fi
		if ! $CACHED_WC; then
			echo "== streaming ESA WorldCover 2021 GeoTIFFs (jobs=${WORLDCOVER_JOBS})"
			AWS_REGION=eu-central-1 aws s3 ls --no-sign-request s3://esa-worldcover/v200/2021/map/ \
				| awk '$4 ~ /_Map\.tif$/ {print $4}' > "$WORK/sources/worldcover-tiles.txt"
			echo "listed $(wc -l < "$WORK/sources/worldcover-tiles.txt") ESA WorldCover 2021 tiles"
			export HRT WORK WC_PARQUET_DIR
			xargs -P "$WORLDCOVER_JOBS" -I{} bash -c '
				set -euo pipefail
				tile="$1"
				stem="${tile%.tif}"
				tif="$WORK/sources/worldcover-tif/$tile"
				out="$WC_PARQUET_DIR/${stem}.parquet"
				if [[ -f "$out" ]]; then exit 0; fi
				AWS_REGION=eu-central-1 aws s3 cp --no-sign-request --only-show-errors \
					"s3://esa-worldcover/v200/2021/map/$tile" "$tif"
				"$HRT" nature-extract worldcover "$tif" "$out" >/dev/null
				rm -f "$tif"
			' _ {} < "$WORK/sources/worldcover-tiles.txt"
			rm -rf "$WORK/sources/worldcover-tif"
			if [[ -n "$WORLDCOVER_CACHE_PREFIX" ]]; then
				echo "== caching extracted WorldCover GeoParquet to ${BUCKET}/${WORLDCOVER_CACHE_PREFIX}"
				rclone copy --transfers 64 --checkers 64 --fast-list "$WC_PARQUET_DIR" ":s3:${BUCKET}/${WORLDCOVER_CACHE_PREFIX}"
			fi
		fi
		NATURE_ARGS+=(
			worldcover="$WC_PARQUET_DIR"
			ne="$WORK/sources/natural_earth_vector.gpkg.zip"
			landcover="$WORK/sources/daylight-landcover.gpkg"
		)
		NATURE_REQUIRED="trees,landcover"
	else
		echo "WORLDCOVER_KEY unset and ENABLE_WORLDCOVER=false; omitting low-zoom Daylight landcover from nature.pmtiles"
	fi
	if [[ -n "$TREETOPS_KEY" ]]; then
		rclone copyto ":s3:${BUCKET}/${TREETOPS_KEY}" "$WORK/sources/treetops.parquet"
		NATURE_ARGS+=(treetops="$WORK/sources/treetops.parquet")
	fi
	"$HRT" nature "$WORK/out/nature.pmtiles" "${NATURE_ARGS[@]}" "${BOUNDS_ARG[@]}"
	verify_and_upload "$WORK/out/nature.pmtiles" nature 1 "$NATURE_REQUIRED"
	rm -rf "$WORK/sources/worldcover.parquet" "$WC_PARQUET_DIR" "$WORK/sources/treetops.parquet"
fi

echo "== all requested archives verified and uploaded"
