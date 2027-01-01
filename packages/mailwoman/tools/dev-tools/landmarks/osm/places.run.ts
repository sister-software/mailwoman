// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds `<data root>/db/osm/places-osm.db` by scrolling places out of a
 *   running Photon index's embedded OpenSearch.
 *
 *   Usage: node packages/mailwoman/tools/dev-tools/landmarks/osm/places.run.ts --vintage
 *   <yyyy-mm-dd> [--countries us,vn] [--opensearch http://127.0.0.1:9201] [--out <path>]
 */

import {
	createLayerManifestTable,
	LayerFreshnessPolicy,
	osmPlanetArtifactKey,
	OSMPlanetArtifactKind,
	writeLayerManifest,
} from "@mailwoman/core/layers"
import { resolveWOFRepo } from "@mailwoman/gazetteer/whosonfirst/extract-repo"
import { OUTCOMES_REPO } from "@mailwoman/gazetteer/whosonfirst/outcomes/definition"
import { createOutcomeEvidenceTable } from "@mailwoman/gazetteer/whosonfirst/outcomes/evidence"
import { readPinnedOutcomeSpec } from "@mailwoman/gazetteer/whosonfirst/outcomes/read"
import { LayerTier } from "@mailwoman/license/publication"
import { recordOSMPlanetArtifact } from "@mailwoman/osm/planet/release-io"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { dataRootPath, databaseRootPath, wofReposPath } from "@mailwoman/platform-node/data-root"
import { statPath } from "@mailwoman/platform-node/fs/readers/stat"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import {
	createLandmarkTables,
	LANDMARK_NAME_COLUMNS,
	type LandmarkDatabase,
} from "@mailwoman/resolver-wof-sqlite/landmark"
import { writeOutcomeDefaults } from "@mailwoman/resolver-wof-sqlite/outcome/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { buildSealedArtifact } from "@mailwoman/sqlite/sealed/build"
import { resolvePath } from "path-ts"

import { OSM_PLACES_DATABASE_FILE } from "#geocode/layers/osm"
import {
	OSM_PLACE_H3_RESOLUTION,
	osmPlaceAssertions,
	osmPlaceKey,
	osmPlaceQuery,
	osmPlaceRows,
	type PhotonPlaceDocument,
} from "#tools/dev-tools/landmarks/osm/places"

const { values } = parseArguments({
	options: {
		vintage: { type: "string" },
		countries: { type: "string" },
		opensearch: { type: "string" },
		out: { type: "string" },
		"release-manifest": { type: "string" },
		"planet-sha256": { type: "string" },
		"previous-planet-date": { type: "string" },
	},
})

if (!values.vintage) throw new Error("--vintage is the Photon dump's OSM date, and it is required")

const base = values.opensearch ?? "http://127.0.0.1:9201"
const out = values.out ? resolvePath(values.out) : databaseRootPath(dataRootPath())("osm", OSM_PLACES_DATABASE_FILE)
const countries = values.countries?.split(",").map((code) => code.trim().toUpperCase())

const query = countries
	? { bool: { must: [osmPlaceQuery()], filter: [{ terms: { countrycode: countries } }] } }
	: osmPlaceQuery()

// A request with an outcome field refuses a layer without the outcome tables, so the build requires the definitions.
const outcomesRepo = await resolveWOFRepo(wofReposPath(), OUTCOMES_REPO.name)

if (!outcomesRepo) {
	throw new Error(
		`${OUTCOMES_REPO.name} isn't cloned under ${wofReposPath().toString()}; clone it to build the outcome tables`
	)
}

const outcomes = readPinnedOutcomeSpec(outcomesRepo)

interface ScrollPage {
	_scroll_id: string
	hits: { total: { value: number }; hits: Array<{ _source: PhotonPlaceDocument }> }
}

async function post(path: string, body: unknown): Promise<ScrollPage> {
	const response = await fetch(`${base}${path}`, {
		method: "POST",
		headers: { "content-type": "application/json" },
		body: stringifyJSON(body),
	})

	if (!response.ok) throw new Error(`OpenSearch ${path} answered ${response.status}: ${await response.text()}`)

	return (await response.json()) as ScrollPage
}

interface PlaceBuildCounts {
	documents: number
	rows: number
	outcomeRows: number
	rowsByCountry: Record<string, number>
}

const counts = await buildSealedArtifact<LandmarkDatabase, PlaceBuildCounts, PlaceBuildCounts>({
	out,
	createTables: async (database) => {
		await createLandmarkTables(database)
		await createLayerManifestTable(database)
	},
	ingest: async (database) => {
		const insert = database.prepare(
			`INSERT OR REPLACE INTO landmark_name VALUES (${LANDMARK_NAME_COLUMNS.map(() => "?").join(", ")})`
		)

		const table = createOutcomeEvidenceTable(outcomes.spec)

		await writeOutcomeDefaults(database, outcomes.spec, outcomes.pin, "qid")

		const identityKinds = new Set(
			outcomes.spec.definitions
				.filter((definition) => definition["mw:facet"] === "identity")
				.map((definition) => definition["mw:name"])
		)

		const insertOutcome = database.prepare(
			"INSERT OR REPLACE INTO record_outcome (qid, outcome_id, contested) VALUES (?, ?, ?)"
		)

		const tally: PlaceBuildCounts = { documents: 0, rows: 0, outcomeRows: 0, rowsByCountry: {} }

		let page = await post("/photon/_search?scroll=5m", {
			size: 5000,
			query,
			_source: ["osm_type", "osm_id", "osm_key", "osm_value", "name", "coordinate", "countrycode", "importance"],
		})

		const expected = page.hits.total.value

		while (page.hits.hits.length) {
			database.exec("BEGIN")

			for (const hit of page.hits.hits) {
				tally.documents++

				const rows = osmPlaceRows(hit._source)

				for (const row of rows) {
					tally.rows++
					insert.run(...LANDMARK_NAME_COLUMNS.map((column) => row[column]))

					const country = row.country?.toUpperCase()

					if (country && /^[A-Z]{2}$/u.test(country)) {
						tally.rowsByCountry[country] = (tally.rowsByCountry[country] ?? 0) + 1
					}
				}

				const key = osmPlaceKey(hit._source)

				if (!rows.length || !key) continue

				for (const row of table.recordRows(null, osmPlaceAssertions(hit._source, table, identityKinds))) {
					insertOutcome.run(key, row.outcomeID, row.contested ? 1 : 0)

					tally.outcomeRows++
				}
			}

			database.exec("COMMIT")
			page = await post("/_search/scroll", { scroll: "5m", scroll_id: page._scroll_id })
		}

		// A short scroll would read as places the world lacks.
		if (tally.documents !== expected) {
			throw new Error(`The scroll read ${tally.documents} of ${expected} documents`)
		}

		return tally
	},
	finish: async (database, tally) => {
		await writeLayerManifest(database, {
			name: "osm-places",
			version: values.vintage!,
			schemaVersion: 1,
			tier: LayerTier.BuildLocal,
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "photon-dump",
			sourceVintage: values.vintage!,
			buildCmd: "node packages/mailwoman/tools/dev-tools/landmarks/osm/places.run.ts",
			buildSHA: "unrecorded",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			spineKeys: { h3: { column: "h3_cell", resolution: OSM_PLACE_H3_RESOLUTION } },
			createdAt: new Date().toISOString(),
			sourceRecords: { "photon-dump": tally.documents },
		})

		return tally
	},
})

if (values["release-manifest"]) {
	if (!values["planet-sha256"]) {
		throw new Error("--release-manifest requires --planet-sha256 <64-hex-sha256>")
	}

	const fileStat = await statPath(out)
	const outputSHA256 = await sha256File(out)
	const artifactPath = osmPlanetArtifactKey(values.vintage, OSMPlanetArtifactKind.Places)

	const coverageSummary = Object.fromEntries(
		Object.entries(counts.rowsByCountry).map(([country, rowCount]) => [country, { rowCount }])
	)

	await recordOSMPlanetArtifact(resolvePath(values["release-manifest"]), {
		planetDate: values.vintage,
		planetSHA256: values["planet-sha256"],
		createdAt: new Date().toISOString(),
		previousPlanetDate: values["previous-planet-date"] ?? null,
		artifact: {
			kind: OSMPlanetArtifactKind.Places,
			path: artifactPath,
			sha256: outputSHA256,
			bytes: fileStat.size,
			rowCount: counts.rows,
			...(Object.keys(coverageSummary).length ? { coverageSummary } : {}),
		},
	})
}

console.log(
	`wrote ${out.toString()}: ${counts.documents} documents, ${counts.rows} name rows, ` +
		`${counts.outcomeRows} outcome rows at ${outcomes.pin.revision}`
)
