// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { workspacePath } from "@mailwoman/platform-node/paths"
import { isProcessError, runFile } from "@mailwoman/platform-node/scripting/process"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"
import { JSONSpliterator } from "spliterator"
import { describe, expect, test } from "vitest"

import { buildZeroODbLSpanPairs, type SpanEmbedPairsManifest } from "#tools/training/span-embed/pairs"
import type { CandidateDBSchema, KeyedLookupSchema } from "#tools/training/span-embed/pairs/extract"
import {
	assertAdmissibleZeroODbLSource,
	checkZeroODbLRowOrigin,
	checkZeroODbLSourceAdmission,
	type SpanEmbedPairRecord,
} from "#tools/training/span-embed/pairs/policy"

async function writeSplitFixture(
	splitsDir: string,
	split: "train" | "dev" | "calibration" | "confirm",
	rows: readonly Record<string, unknown>[]
): Promise<void> {
	const text = rows.map((row) => stringifyJSON(row)).join("\n")

	await writeLocalTextFile(text ? `${text}\n` : "", resolvePath(splitsDir, `${split}.jsonl`))
}

async function createCandidateDBFixture(path: string): Promise<void> {
	using db = new DatabaseClient<CandidateDBSchema>(path)

	await db.schema
		.createTable("country_codes")
		.addColumn("id", "integer", (col) => col.primaryKey())
		.addColumn("code", "text")
		.execute()

	await db.schema
		.createTable("placetype_codes")
		.addColumn("id", "integer", (col) => col.primaryKey())
		.addColumn("placetype", "text")
		.execute()

	await db.schema
		.createTable("candidate")
		.addColumn("spr_id", "integer")
		.addColumn("name", "text")
		.addColumn("name_key", "text")
		.addColumn("country_id", "integer")
		.addColumn("placetype_id", "integer")
		.addColumn("is_primary", "integer")
		.addColumn("population", "integer")
		.addColumn("name_kind", "text")
		.addColumn("name_attestation", "text")
		.addColumn("latitude", "real")
		.addColumn("longitude", "real")
		.execute()

	await db
		.insertInto("country_codes")
		.values([
			{ id: 1, code: "DE" },
			{ id: 2, code: "RU" },
		])
		.execute()

	await db
		.insertInto("placetype_codes")
		.values([{ id: 4, placetype: "locality" }])
		.execute()

	await db
		.insertInto("candidate")
		.values([
			{
				spr_id: 1001,
				name: "Munich",
				name_key: "munich",
				country_id: 1,
				placetype_id: 4,
				is_primary: 1,
				population: 1_500_000,
				name_kind: "preferred",
				name_attestation: "designated",
				latitude: 48.1351,
				longitude: 11.582,
			},
			{
				spr_id: 1001,
				name: "München",
				name_key: "munchen",
				country_id: 1,
				placetype_id: 4,
				is_primary: 0,
				population: 1_500_000,
				name_kind: "exonym",
				name_attestation: "observed",
				latitude: 48.1351,
				longitude: 11.582,
			},
			{
				spr_id: 1002,
				name: "Hamburg",
				name_key: "hamburg",
				country_id: 1,
				placetype_id: 4,
				is_primary: 1,
				population: 1_800_000,
				name_kind: "preferred",
				name_attestation: "designated",
				latitude: 53.5511,
				longitude: 9.9937,
			},
			{
				spr_id: 1002,
				name: "Hansestadt Hamburg",
				name_key: "hansestadt hamburg",
				country_id: 1,
				placetype_id: 4,
				is_primary: 0,
				population: 1_800_000,
				name_kind: "variant",
				name_attestation: "observed",
				latitude: 53.5511,
				longitude: 9.9937,
			},
			{
				spr_id: 9999,
				name: "Moscow",
				name_key: "moscow",
				country_id: 2,
				placetype_id: 4,
				is_primary: 1,
				population: 12_000_000,
				name_kind: "preferred",
				name_attestation: "designated",
				latitude: 55.7558,
				longitude: 37.6173,
			},
			{
				spr_id: 9999,
				name: "Москва",
				name_key: "москва",
				country_id: 2,
				placetype_id: 4,
				is_primary: 0,
				population: 12_000_000,
				name_kind: "exonym",
				name_attestation: "observed",
				latitude: 55.7558,
				longitude: 37.6173,
			},
		])
		.execute()
}

async function createKeyedLookupFixture(
	path: string,
	opts: {
		name: string
		tier: string
		license: string
		source: string
		streets: Array<[string, string, number, number?, number?]>
	}
): Promise<void> {
	using db = new DatabaseClient<KeyedLookupSchema>(path)

	await db.schema
		.createTable("layer_manifest")
		.addColumn("name", "text")
		.addColumn("tier", "text")
		.addColumn("license", "text")
		.addColumn("source", "text")
		.execute()

	await db.schema
		.createTable("source")
		.addColumn("source_id", "integer")
		.addColumn("name", "text")
		.addColumn("license", "text")
		.addColumn("authority", "text")
		.addColumn("records", "integer")
		.execute()

	await db.schema
		.createTable("street_postcode")
		.addColumn("scope", "text")
		.addColumn("street", "text")
		.addColumn("points", "integer")
		.addColumn("lat", "real")
		.addColumn("lon", "real")
		.execute()

	await db
		.insertInto("layer_manifest")
		.values([{ name: opts.name, tier: opts.tier, license: opts.license, source: opts.source }])
		.execute()

	await db
		.insertInto("source")
		.values([{ source_id: 1, name: opts.source, license: opts.license, authority: "National", records: 100 }])
		.execute()

	await db
		.insertInto("street_postcode")
		.values(
			opts.streets.map(([scope, street, points, lat, lon]) => ({
				scope,
				street,
				points,
				lat: lat ?? null,
				lon: lon ?? null,
			}))
		)
		.execute()
}

describe("zero-ODbL span-embed pair builder", () => {
	test("refuses ODbL, share-alike, OSM, private, and BYOD sources", () => {
		expect(checkZeroODbLSourceAdmission({ source: "usgov-nad", license: "LicenseRef-USGov-Public-Domain" })).toBeNull()
		expect(checkZeroODbLSourceAdmission({ source: "matrikkelen:no", license: "CC-BY-4.0", tier: "shipped" })).toBeNull()
		expect(() => assertAdmissibleZeroODbLSource({ source: "osm-de", license: "ODbL-1.0" })).toThrow(/OSM\/ODbL/)

		expect(() => assertAdmissibleZeroODbLSource({ source: "cc-sa-layer", license: "CC-BY-SA-4.0" })).toThrow(
			/share-alike|ShareAlike/i
		)

		expect(() =>
			assertAdmissibleZeroODbLSource({ source: "custom-entity-aliases", license: "CC0-1.0", tier: "private" })
		).toThrow(/private or BYOD/)

		expect(() => assertAdmissibleZeroODbLSource({ source: "byod-acme", license: "CC0-1.0" })).toThrow(/private or BYOD/)
		expect(() => assertAdmissibleZeroODbLSource({ source: "unlicensed", license: "" })).toThrow(/no declared license/)
	})

	test("enforces strict dev/calibration/confirm exclusion and refuses ODbL keyed layers", async () => {
		await using scratch = await temporaryDirectory("span-embed-pairs-")
		const splitsDir = scratch.path("splits").toString()
		const candidateDB = scratch.path("candidate.db").toString()
		const permissiveLayer = scratch.path("us-lookup.db").toString()
		const odblLayer = scratch.path("osm-lookup.db").toString()
		const outPairs = scratch.path("pairs.jsonl").toString()
		const outManifest = scratch.path("MANIFEST.json").toString()

		await writeSplitFixture(splitsDir, "dev", [
			{
				caseID: "dev:1",
				source: "golden-us",
				input: "999 Heldout Dev Blvd 98052",
				country: "US",
				script: "Latin",
				category: "clean",
				entityGroupID: "dev-group-1",
				linkedAliasGroupIDs: ["dev-alias-1"],
				addressKey: "addr:us|98052||heldout dev blvd||",
			},
		])

		await writeSplitFixture(splitsDir, "calibration", [
			{
				caseID: "cal:1",
				source: "golden-us",
				input: "Oak Avenue 98052",
				country: "US",
				script: "Latin",
				category: "clean",
				entityGroupID: "cal-group-1",
				linkedAliasGroupIDs: [],
				addressKey: "addr:us|98052||oak avenue||",
			},
		])

		await writeSplitFixture(splitsDir, "confirm", [
			{
				caseID: "confirm:1",
				source: "golden-ru",
				input: "Москва",
				country: "RU",
				script: "Cyrillic",
				category: "transliterated",
				entityGroupID: "wof:9999",
				linkedAliasGroupIDs: [],
				addressKey: "place:ru||moscow|",
				// Target fields intentionally present to confirm they're never read or emitted.
				acceptableRecordIDs: ["SECRET_CONFIRM_TARGET_ID"],
			},
		])

		await writeSplitFixture(splitsDir, "train", [
			{
				caseID: "train:1",
				source: "golden-us",
				input: "15860 NE One Microwsoft Way Redmond WA 98052",
				country: "US",
				script: "Latin",
				category: "mixed_error",
				entityGroupID: "train-group-1",
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: ["us:1"],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: {
					house_number: "15860",
					street_prefix: "NE",
					street: "One Microsoft",
					street_suffix: "Way",
					locality: "Redmond",
					region: "WA",
					postcode: "98052",
				},
				addressKey: "addr:us|98052|redmond|ne one microsoft way|15860|",
				atlas_searchable: "searchable",
				atlasEvidence: null,
				trainingExposure: "unseen",
				trainingExposureEvidence: null,
				notes: null,
			},
			{
				caseID: "train:osm",
				source: "osm-de",
				input: "Alexanderplatz 1, Berlin",
				country: "DE",
				script: "Latin",
				category: "clean",
				entityGroupID: "train-osm-1",
				linkedAliasGroupIDs: [],
				acceptableRecordIDs: [],
				expectAbstain: false,
				acceptableFieldChanges: [],
				expectedComponents: { street: "Alexanderplatz", locality: "Berlin" },
				addressKey: null,
				atlas_searchable: "unverified",
				atlasEvidence: null,
				trainingExposure: "unseen",
				trainingExposureEvidence: null,
				notes: null,
			},
		])

		await createCandidateDBFixture(candidateDB)

		await createKeyedLookupFixture(permissiveLayer, {
			name: "addresses-us",
			tier: "shipped",
			license: "LicenseRef-USGov-Public-Domain",
			source: "usgov-nad",
			streets: [
				["98052", "Oak St", 50, 47.674, -122.121],
				["98052", "5th Ave", 40, 47.6745, -122.1215],
				["98052", "Elm Dr", 30, 47.72, -122.18],
				["98052", "Heldout Dev Blvd", 25, 47.675, -122.122],
			],
		})

		await createKeyedLookupFixture(odblLayer, {
			name: "addresses-osm",
			tier: "build-local",
			license: "ODbL-1.0",
			source: "osm-addresses",
			streets: [["10115", "Torstrasse", 50]],
		})

		const manifest = await buildZeroODbLSpanPairs({
			splitsDir,
			candidateDBPath: candidateDB,
			keyedLayerPaths: [
				{ country: "US", lookupDBPath: permissiveLayer },
				{ country: "DE", lookupDBPath: odblLayer },
			],
			outPairsPath: outPairs,
			outManifestPath: outManifest,
			seed: 42,
			maxWOFPairs: 20,
			maxPairsPerKeyedLayer: 20,
			maxCorrectionTrainPairs: 20,
			maxHardNegatives: 3,
		})

		expect(manifest.lineage).toBe("zero-odbl")
		expect(manifest.splitIsolation.postEmissionOverlapCount).toBe(0)
		expect(manifest.splitIsolation.droppedByExclusionCount).toBeGreaterThanOrEqual(2)
		expect(manifest.totals.pairs).toBeGreaterThan(0)
		expect(manifest.totals.hardNegatives).toBeGreaterThan(0)

		expect(manifest.totals.withCoordinates).toBe(
			manifest.totals.byKind.wof_alias + manifest.totals.byKind.keyed_register
		)

		expect(manifest.refusedSources.some((r) => r.source === "osm-addresses")).toBe(true)
		expect(manifest.refusedSources.some((r) => r.source === "osm-de")).toBe(true)
		expect(manifest.admittedSources.every((a) => !a.source.includes("osm"))).toBe(true)

		const emitted = await Array.fromAsync(JSONSpliterator.fromAsync<SpanEmbedPairRecord>(outPairs))
		let coordsObserved = 0

		for (const pair of emitted) {
			expect(pair.groupID).not.toBe("wof:9999")
			expect(pair.query).not.toContain("Москва")
			expect(pair.positive).not.toContain("Moscow")
			expect(pair.query).not.toContain("Heldout Dev")
			expect(pair.positive).not.toContain("Heldout Dev")
			expect(pair.source).not.toContain("osm")

			if (pair.kind === "wof_alias" || pair.kind === "keyed_register") {
				expect(typeof pair.lat).toBe("number")
				expect(typeof pair.lon).toBe("number")

				coordsObserved++
			} else {
				expect(pair.lat).toBeUndefined()
				expect(pair.lon).toBeUndefined()
			}
		}

		expect(coordsObserved).toBe(manifest.totals.withCoordinates)
	})

	test("prioritizes < 1 km same-postcode peers over distant peers for keyed hard negatives", async () => {
		await using scratch = await temporaryDirectory("span-embed-pairs-spatial-")
		const splitsDir = scratch.path("splits").toString()
		const layerDB = scratch.path("us-lookup.db").toString()
		const outPairs = scratch.path("pairs.jsonl").toString()
		const outManifest = scratch.path("MANIFEST.json").toString()

		await writeSplitFixture(splitsDir, "dev", [])
		await writeSplitFixture(splitsDir, "calibration", [])
		await writeSplitFixture(splitsDir, "confirm", [])
		await writeSplitFixture(splitsDir, "train", [])

		// Faraway Way has higher point count than the 150 m peer, so without spatial prioritization
		// it would occupy the single peer hard-negative slot ahead of the 150 m peer.
		await createKeyedLookupFixture(layerDB, {
			name: "addresses-us",
			tier: "shipped",
			license: "LicenseRef-USGov-Public-Domain",
			source: "usgov-nad",
			streets: [
				["98052", "Anchor", 100, 47.674, -122.121],
				["98052", "Faraway", 90, 47.74, -122.2],
				["98052", "Nearby", 10, 47.675, -122.1215],
			],
		})

		const manifest = await buildZeroODbLSpanPairs({
			splitsDir,
			candidateDBPath: null,
			keyedLayerPaths: [{ country: "US", lookupDBPath: layerDB }],
			outPairsPath: outPairs,
			outManifestPath: outManifest,
			seed: 42,
			maxPairsPerKeyedLayer: 10,
			maxHardNegatives: 1,
			skipCorrectionTrain: true,
		})

		expect(manifest.totals.withCoordinates).toBe(3)
		const emitted = await Array.fromAsync(JSONSpliterator.fromAsync<SpanEmbedPairRecord>(outPairs))
		const anchor = emitted.find((pair) => pair.positive === "Anchor 98052")

		expect(anchor).toBeDefined()
		expect(anchor?.lat).toBeCloseTo(47.674, 5)
		expect(anchor?.lon).toBeCloseTo(-122.121, 5)
		expect(anchor?.negatives).toEqual(["Nearby 98052"])
	})

	test("excludes train.jsonl rows whose row-level origin fields carry OSM or OpenStreetMap provenance", async () => {
		expect(checkZeroODbLRowOrigin({ entityGroupID: "osm-way-123" })?.field).toBe("entityGroupID")

		expect(checkZeroODbLRowOrigin({ linkedAliasGroupIDs: ["corpus-group:osm:node/456"] })?.field).toBe(
			"linkedAliasGroupIDs"
		)

		expect(checkZeroODbLRowOrigin({ sourceRecordID: "osm-node-789" })?.field).toBe("sourceRecordID")

		expect(checkZeroODbLRowOrigin({ notes: "dataset=heldout-dev-v0.8.18.v4@1; origin=OpenStreetMap" })?.field).toBe(
			"notes"
		)

		expect(checkZeroODbLRowOrigin({ acceptableRecordIDs: ["osm:way:555"] })?.field).toBe("acceptableRecordIDs")
		expect(checkZeroODbLRowOrigin({ entityGroupID: "wof:101729803", notes: "origin=usgov-nad; Cosmos Ave" })).toBeNull()

		await using scratch = await temporaryDirectory("span-embed-row-origin-")
		const splitsDir = scratch.path("splits").toString()
		const outPairs = scratch.path("pairs.jsonl").toString()
		const outManifest = scratch.path("MANIFEST.json").toString()

		await writeSplitFixture(splitsDir, "dev", [])
		await writeSplitFixture(splitsDir, "calibration", [])
		await writeSplitFixture(splitsDir, "confirm", [])

		const baseTrainRow = {
			source: "heldout-dev-v0.8.18.v4",
			country: "DE",
			script: "Latin",
			category: "clean",
			linkedAliasGroupIDs: [] as string[],
			acceptableRecordIDs: [] as string[],
			expectAbstain: false,
			acceptableFieldChanges: [],
			addressKey: null,
			atlas_searchable: "unverified",
			atlasEvidence: null,
			trainingExposure: "unseen",
			trainingExposureEvidence: null,
			notes: null as string | null,
		}

		await writeSplitFixture(splitsDir, "train", [
			{
				...baseTrainRow,
				caseID: "heldout:clean-1",
				input: "100 Cosmos Ave, Redmond, WA 98052",
				country: "US",
				entityGroupID: "wof:101729803",
				expectedComponents: { house_number: "100", street: "Cosmos Ave", locality: "Redmond", postcode: "98052" },
				notes: "dataset=heldout-dev-v0.8.18.v4@1; origin=usgov-nad",
			},
			{
				...baseTrainRow,
				caseID: "heldout:osm-entity",
				input: "Friedrichstrasse 10, Berlin",
				entityGroupID: "osm-way-123",
				expectedComponents: { house_number: "10", street: "Friedrichstrasse", locality: "Berlin" },
			},
			{
				...baseTrainRow,
				caseID: "heldout:osm-alias",
				input: "Torstrasse 20, Berlin",
				entityGroupID: "heldout-group-alias",
				linkedAliasGroupIDs: ["corpus-group:osm:way/456"],
				expectedComponents: { house_number: "20", street: "Torstrasse", locality: "Berlin" },
			},
			{
				...baseTrainRow,
				caseID: "heldout:osm-record",
				input: "Unter den Linden 30, Berlin",
				entityGroupID: "heldout-group-record",
				sourceRecordID: "osm-node-789",
				expectedComponents: { house_number: "30", street: "Unter den Linden", locality: "Berlin" },
			},
			{
				...baseTrainRow,
				caseID: "heldout:osm-notes",
				input: "Kurfuerstendamm 40, Berlin",
				entityGroupID: "heldout-group-notes",
				notes: "dataset=heldout-dev-v0.8.18.v4@1; origin=OpenStreetMap",
				expectedComponents: { house_number: "40", street: "Kurfuerstendamm", locality: "Berlin" },
			},
			{
				...baseTrainRow,
				caseID: "heldout:osm-acceptable",
				input: "Oranienstrasse 50, Berlin",
				entityGroupID: "heldout-group-acceptable",
				acceptableRecordIDs: ["osm:way:999"],
				expectedComponents: { house_number: "50", street: "Oranienstrasse", locality: "Berlin" },
			},
		])

		const manifest = await buildZeroODbLSpanPairs({
			splitsDir,
			candidateDBPath: null,
			keyedLayerPaths: [],
			outPairsPath: outPairs,
			outManifestPath: outManifest,
			seed: 42,
			maxCorrectionTrainPairs: 20,
			maxHardNegatives: 3,
		})

		const emitted = await Array.fromAsync(JSONSpliterator.fromAsync<SpanEmbedPairRecord>(outPairs))

		expect(emitted).toHaveLength(1)
		expect(emitted[0]?.groupID).toBe("wof:101729803")
		expect(emitted[0]?.negatives).toEqual([])
		expect(manifest.refusedSources.some((r) => r.source === "heldout-dev-v0.8.18.v4#entityGroupID")).toBe(true)
		expect(manifest.refusedSources.some((r) => r.source === "heldout-dev-v0.8.18.v4#linkedAliasGroupIDs")).toBe(true)
		expect(manifest.refusedSources.some((r) => r.source === "heldout-dev-v0.8.18.v4#sourceRecordID")).toBe(true)
		expect(manifest.refusedSources.some((r) => r.source === "heldout-dev-v0.8.18.v4#notes")).toBe(true)
		expect(manifest.refusedSources.some((r) => r.source === "heldout-dev-v0.8.18.v4#acceptableRecordIDs")).toBe(true)
	})

	test("pairs.run.ts parses integer CLI flags in (name, value) order", async () => {
		await using scratch = await temporaryDirectory("span-embed-pairs-cli-")
		const splitsDir = scratch.path("splits").toString()
		const outDir = scratch.path("out").toString()
		const script = workspacePath("mailwoman", "tools", "training", "span-embed", "pairs.run.ts").toString()

		await writeSplitFixture(splitsDir, "dev", [])
		await writeSplitFixture(splitsDir, "calibration", [])
		await writeSplitFixture(splitsDir, "confirm", [])
		await writeSplitFixture(splitsDir, "train", [])

		await runFile(process.execPath, [
			script,
			"--out-dir",
			outDir,
			"--splits-dir",
			splitsDir,
			"--no-wof",
			"--seed",
			"7",
			"--max-wof",
			"10",
			"--max-keyed",
			"5",
			"--max-correction-train",
			"5",
			"--max-hard-negatives",
			"2",
		])

		const manifest = await readLocalJSONFile<SpanEmbedPairsManifest>(resolvePath(outDir, "MANIFEST.json"))

		expect(manifest.seed).toBe(7)
		expect(manifest.totals.pairs).toBe(0)

		const badError = await runFile(process.execPath, [
			script,
			"--out-dir",
			outDir,
			"--splits-dir",
			splitsDir,
			"--no-wof",
			"--seed",
			"nope",
		]).then(
			() => null,
			(error: unknown) => error
		)

		expect(isProcessError(badError)).toBe(true)
		expect(isProcessError(badError) ? badError.stderr : "").toContain("--seed must be an integer, got nope")
	})
})
