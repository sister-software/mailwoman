// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Build a per-country OSM rooftop address-point extract from a Geofabrik `.osm.pbf` extract, from the
 *   command line. `buildRooftopDatabase` in `rooftop-database.ts` does the build; `mailwoman data build
 *   osm-address-points` runs the same function through the installer.
 *
 *   The output is an OpenStreetMap Derivative Database under ODbL 1.0.
 *   This code contains no OpenStreetMap data, and the license applies to the built `.db`.
 *
 *   The builder prints the license notice before it starts and after it finishes.
 *   `README.md` states the licensing boundary.
 *
 *   The extract needs the receipt `tools/fetch/extract.ts` writes beside it,
 *   or `--source-url` naming where it was downloaded from.
 *   `--region` reads the newest vintage of a Geofabrik region under
 *   `$MAILWOMAN_DATA_ROOT/snapshots/geofabrik/`, or the one `--vintage` names,
 *   and `--release` then defaults to that vintage.
 *   `--pbf` reads any other file.
 *
 *   Usage:
 *     node packages/osm/tools/build-rooftop-database.ts \
 *       --country fr --slug idf \
 *       --created-at 2026-06-27T00:00:00.000Z --build-sha $(git rev-parse head) \
 *       --region europe/france/ile-de-france --vintage 2026-06-27
 */

import { osmPlanetArtifactKey, OSMPlanetArtifactKind } from "@mailwoman/core/layers"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { pathExists, statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { scriptBuildCommand } from "@mailwoman/platform-node/module/build-command"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { basename, resolvePath } from "path-ts"

import { osmLicenseNotice } from "#license"
import { osmDatabasePath } from "#paths"
import { recordOSMPlanetArtifact } from "#planet/release-io"
import { readExtractProvenance } from "#sdk/extract/receipt"
import { resolveExtractOption } from "#sdk/geofabrik/snapshot"
import { streetLocaleForOSMCountry } from "#street-locale"
import { buildRooftopDatabase } from "#tools/rooftop-database"

const { values } = parseArguments({
	options: {
		country: { type: "string" },
		slug: { type: "string" },
		pbf: { type: "string" },
		region: { type: "string" },
		vintage: { type: "string" },
		release: { type: "string" },
		"created-at": { type: "string" },
		"build-sha": { type: "string" },
		out: { type: "string" },
		recover: { type: "boolean" },
		"recover-radius-m": { type: "string" },
		"source-url": { type: "string" },
		"release-manifest": { type: "string" },
		"planet-sha256": { type: "string" },
		"previous-planet-date": { type: "string" },
	},
})

const country = values.country?.toLowerCase()
const extract = await resolveExtractOption(values)

if (!country || !extract) {
	throw new Error(
		"required: --country <cc> (--pbf <path.osm.pbf> | --region <geofabrik/path> [--vintage <YYYY-MM-DD>]) " +
			"--created-at <ISO-8601> --build-sha <git-sha> " +
			"[--slug <slug>] [--release <tag>] [--out <path>] [--source-url <url, when the extract has no receipt>]"
	)
}

const { pbf } = extract

if (!(await pathExists(pbf))) throw new Error(`PBF not found: ${pbf}`)
// `streetLocaleForOSMCountry` rejects unsupported countries before the build uses that locale to form street keys.
streetLocaleForOSMCountry(country)

const slug = values.slug?.toLowerCase() || country
const release = values.release || extract.vintage || "unknown"
const createdAt = values["created-at"]
const buildSHA = values["build-sha"]

if (!createdAt || !Number.isFinite(Date.parse(createdAt)) || new Date(createdAt).toISOString() !== createdAt) {
	throw new Error("required: --created-at <ISO-8601 timestamp>; the builder never invents provenance time")
}

if (!buildSHA) throw new Error("required: --build-sha <git-sha>")

const output = resolvePath(
	values.out || osmDatabasePath("address", slug === country ? country : `${country}-${slug}`, "lookup.db")
)

const lookupOutput = basename(output) === "lookup.db" ? output : resolvePath(output, "lookup.db")
const recover = Boolean(values.recover)
const recoverRadiusKm = Number(values["recover-radius-m"] ?? "30") / 1000

for (const line of osmLicenseNotice(output)) {
	console.error(`[osm] ${line}`)
}

// `readExtractProvenance` hashes the PBF before the build starts.
// The check stops the build from spending an hour processing bytes that no longer
// match the receipt and that the manifest would misidentify.
const provenance = await readExtractProvenance(pbf, { sourceURL: values["source-url"] })

console.error(
	`[osm] extract ${provenance.filename} (${provenance.sourceURL}) sha256 ${provenance.sourceSHA256} snapshot ${provenance.snapshotDate ?? "unrecorded"}`
)

const counts = await buildRooftopDatabase({
	country,
	slug,
	pbf,
	release,
	createdAt,
	buildSHA,
	buildCmd: scriptBuildCommand(import.meta.url),
	output,
	provenance,
	recover,
	recoverRadiusKm,
	log: (line) => console.error(`[osm] ${line}`),
})

const gap = counts.total > 0 ? ((counts.noStreet / counts.total) * 100).toFixed(1) : "0.0"

if (values["release-manifest"]) {
	const planetDate = values.release || extract.vintage || provenance.snapshotDate

	if (!planetDate) {
		throw new Error("--release-manifest requires a YYYY-MM-DD planet date via --release, --vintage, or extract receipt")
	}

	const planetSHA256 = values["planet-sha256"] || provenance.sourceSHA256
	const fileStat = await statPath(lookupOutput)
	const outputSHA256 = await sha256File(lookupOutput)
	const upperCountry = country.toUpperCase()

	const artifactPath = osmPlanetArtifactKey(planetDate, OSMPlanetArtifactKind.Address, {
		country,
		name: slug === country ? "lookup.db" : `${slug}/lookup.db`,
	})

	await recordOSMPlanetArtifact(resolvePath(values["release-manifest"]), {
		planetDate,
		planetSHA256,
		createdAt,
		previousPlanetDate: values["previous-planet-date"] ?? null,
		artifact: {
			kind: OSMPlanetArtifactKind.Address,
			country: upperCountry,
			path: artifactPath,
			sha256: outputSHA256,
			bytes: fileStat.size,
			rowCount: counts.written,
			coverageSummary: {
				[upperCountry]: { rowCount: counts.written },
			},
		},
	})

	console.error(`[osm] recorded ${artifactPath} in ${values["release-manifest"]}`)
}

console.error(
	`[osm] DONE ${output}\n` +
		`      total addr:housenumber features : ${counts.total.toLocaleString()}\n` +
		`      written total                    : ${counts.written.toLocaleString()}  (of which recovered: ${counts.recovered.toLocaleString()})\n` +
		`      bilingual streets (one row per form): ${counts.bilingual.toLocaleString()}\n` +
		`      skipped (no addr:street)         : ${counts.noStreet.toLocaleString()}  (${gap}% raw association gap)\n` +
		`      skipped (bad coord)              : ${counts.badCoord.toLocaleString()}\n` +
		`      source                           : openstreetmap:${country}  release=${release}  recover=${recover}`
)

for (const line of osmLicenseNotice(output)) {
	console.error(`[osm] ${line}`)
}
