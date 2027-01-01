// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The Worker's tests run under the Workers runtime through Miniflare, with local
 *   R2 buckets in place of `mailwoman-public` and `mailwoman-tiles`.
 *
 *   Node builds small fixture databases here and passes their bytes as bindings.
 *   Each test puts them into the buckets.
 *
 *   The root Vitest sweep excludes this workspace, and CI runs it as its own step.
 */

import { cloudflareTest } from "@cloudflare/vitest-plugin"
import { OSM_RELEASE } from "@mailwoman/browser-runtime/resources"
import { LayerFreshnessPolicy } from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { localAddressStatementRunner } from "@mailwoman/resolver-wof-sqlite/address/keys/local-runner"
import { AddressKeyPointLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/point-lookup"
import { AddressNameForm, type AddressRecord } from "@mailwoman/resolver-wof-sqlite/address/record"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKey,
	normalizeStreetForKeyLocale,
	streetLocaleForCountry,
} from "@mailwoman/resolver-wof-sqlite/labels/street"
import { STREET_TABLE_DDL } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { defineConfig } from "vitest/config"

/**
 * Candidate rows as `WOFCandidateTableLookup` and `CandidateAutocompleteLookup` read them.
 *
 * Includes three Springfields, Springdale, Springfield Gardens, and 2,000 padding
 * rows (~100 pages of 4,096 bytes) for multi-chunk range reads.
 */
const FIXTURE_SQL = `
	PRAGMA page_size = 4096;
	CREATE TABLE country_codes (id INTEGER PRIMARY KEY, code TEXT);
	INSERT INTO country_codes VALUES (1, 'US');
	CREATE TABLE placetype_codes (id INTEGER PRIMARY KEY, placetype TEXT);
	INSERT INTO placetype_codes VALUES (1, 'locality'), (2, 'neighbourhood');
	CREATE TABLE padding (id INTEGER PRIMARY KEY, filler TEXT);
	WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 2000)
		INSERT INTO padding SELECT i, printf('%0200d', i) FROM n;
	CREATE TABLE candidate (
		name_key TEXT, country_id INTEGER, region_id INTEGER, placetype_id INTEGER, neg_rank REAL, spr_id INTEGER,
		name TEXT, latitude REAL, longitude REAL, min_lat REAL, min_lon REAL, max_lat REAL, max_lon REAL,
		population INTEGER, is_primary INTEGER
	);
	INSERT INTO candidate VALUES ('springfield', 1, 0, 1, -5.22, 85971363, 'Springfield', 37.21, -93.29, 37.1, -93.4, 37.3, -93.2, 169000, 1);
	INSERT INTO candidate VALUES ('springfield', 1, 0, 1, -5.06, 85950393, 'Springfield', 42.10, -72.59, 42.0, -72.7, 42.2, -72.5, 155000, 1);
	INSERT INTO candidate VALUES ('springfield', 1, 0, 1, -5.06, 85940195, 'Springfield', 39.80, -89.64, 39.7, -89.8, 39.9, -89.5, 114000, 1);
	INSERT INTO candidate VALUES ('springdale', 1, 0, 1, -4.92, 85921001, 'Springdale', 36.18, -94.13, 36.1, -94.2, 36.2, -94.0, 84000, 1);
	INSERT INTO candidate VALUES ('springfield gardens', 1, 0, 2, -4.10, 85865921, 'Springfield Gardens', 40.66, -73.76, 40.6, -73.8, 40.7, -73.7, 35000, 1);
	CREATE INDEX candidate_name_key ON candidate (name_key);
`

const POLYGONS_FIXTURE_SQL = `
	PRAGMA page_size = 4096;
	CREATE TABLE polygons (id INTEGER PRIMARY KEY, geom TEXT NOT NULL);
	INSERT INTO polygons VALUES (
		85971363,
		'{"type":"Polygon","coordinates":[[[-93.4,37.1],[-93.2,37.1],[-93.2,37.3],[-93.4,37.3],[-93.4,37.1]]]}'
	);
	INSERT INTO polygons VALUES (
		101811727,
		'{"type":"Polygon","coordinates":[[[5.9,49.8],[6.3,49.8],[6.3,50.2],[5.9,50.2],[5.9,49.8]]]}'
	);
`

const LANDMARK_TABLE_SQL = `
	PRAGMA page_size = 4096;
	CREATE TABLE landmark_name (
		name_key TEXT NOT NULL, qid TEXT NOT NULL, name TEXT NOT NULL, kind TEXT NOT NULL, country TEXT,
		latitude REAL NOT NULL, longitude REAL NOT NULL, sitelinks INTEGER NOT NULL, code TEXT, is_primary INTEGER NOT NULL,
		importance REAL, h3_cell INTEGER,
		PRIMARY KEY (name_key, qid)
	) WITHOUT ROWID;
`

const WIKIDATA_FIXTURE_SQL = `${LANDMARK_TABLE_SQL}
	INSERT INTO landmark_name VALUES ('central park', 'Q160409', 'Central Park', 'venue', 'US', 40.78, -73.96, 80, NULL, 1, NULL, NULL);
`

/**
 * One OpenStreetMap park, and 150 rows under one name, more than the route reads.
 */
const OSM_FIXTURE_SQL = `${LANDMARK_TABLE_SQL}
	INSERT INTO landmark_name VALUES ('piedmont park', 'W1', 'Piedmont Park', 'venue', 'US', 33.78, -84.37, 0, NULL, 1, 0.43, 1);
	WITH RECURSIVE n(i) AS (SELECT 1 UNION ALL SELECT i + 1 FROM n WHERE i < 150)
		INSERT INTO landmark_name SELECT 'crowded', 'N' || i, 'Crowded', 'venue', 'US', 1.0, 1.0, 0, NULL, 1, 0.1, 1 FROM n;
`

/**
 * Permissive GB OS Open Roads fixture: two streets called High Street in different places, and one crossing.
 */
const STREET_FIXTURE_SQL = `
	PRAGMA page_size = 4096;
	${STREET_TABLE_DDL}
	INSERT INTO street VALUES (1, 'High Street', 51.45, -2.55, 300, '[51.45,-2.55]'), (2, 'High Street', 53.1, -2.1, 200, '[53.1,-2.1]');
	INSERT INTO street_name VALUES ('high street', 1, 51.45, 51.45, -2.55, -2.55), ('high street', 2, 53.1, 53.1, -2.1, -2.1);
	INSERT INTO street_place VALUES ('high street', 85786019, 1, 51.45, -2.55), ('high street', 7, 2, 53.1, -2.1);
	INSERT INTO street_crossing VALUES ('church lane', 'high street', 1, 51.45, -2.55, 1);
	INSERT INTO street_crossing_place VALUES (1, 85786019);
`

const GRAND_RUE_KEY = String(normalizeStreetForKey("Grand-Rue"))
const RUE_DE_LA_POSTE_KEY = String(normalizeStreetForKey("Rue de la Poste"))
const [CROSS_A, CROSS_B] = [GRAND_RUE_KEY, RUE_DE_LA_POSTE_KEY].toSorted()
const ASTOR_KEY = String(normalizeStreetForKey("Astor Ct"))
const DIETZ_KEY = String(normalizeStreetForKey("Dietz Ave"))
const [US_CROSS_A, US_CROSS_B] = [ASTOR_KEY, DIETZ_KEY].toSorted()

/**
 * Global OpenStreetMap street fixture:
 * - High Street in 85786019 lies ~11 m from OS Open Roads (corroborated).
 * - High Street near 53.1,-2.1 lies ~556 m from OS Open Roads (disputed).
 * - Grand-Rue in Luxembourg (101811727) exists only in OSM (observed_only).
 * - Astor Ct & Dietz Ave in Lake Grove, NY (85978479) exists only in OSM.
 */
const OSM_STREET_FIXTURE_SQL = `
	PRAGMA page_size = 4096;
	${STREET_TABLE_DDL}
	INSERT INTO street VALUES
		(101, 'High Street', 51.4501, -2.55, 310, '[51.4501,-2.55]'),
		(102, 'High Street', 53.105, -2.1, 220, '[53.105,-2.1]'),
		(103, 'Grand-Rue', 49.9332, 6.2065, 400, '[49.9332,6.2065]'),
		(104, 'Astor Ct', 40.8637, -73.1194, 85, '[40.8637,-73.1194]');
	INSERT INTO street_name VALUES
		('high street', 101, 51.45, 51.451, -2.551, -2.549),
		('high street', 102, 53.1, 53.106, -2.101, -2.099),
		('${GRAND_RUE_KEY}', 103, 49.93, 49.94, 6.2, 6.21),
		('${ASTOR_KEY}', 104, 40.863, 40.864, -73.12, -73.119);
	INSERT INTO street_place VALUES
		('high street', 85786019, 101, 51.4501, -2.55),
		('high street', 7, 102, 53.105, -2.1),
		('${GRAND_RUE_KEY}', 101811727, 103, 49.9332, 6.2065),
		('${ASTOR_KEY}', 85978479, 104, 40.8637, -73.1194);
	INSERT INTO street_crossing VALUES
		('church lane', 'high street', 101, 51.4501, -2.55, 2),
		('${CROSS_A}', '${CROSS_B}', 102, 49.9332, 6.2065, 1),
		('${US_CROSS_A}', '${US_CROSS_B}', 103, 40.863897, -73.119311, 1);
	INSERT INTO street_crossing_place VALUES (101, 85786019), (102, 101811727), (103, 85978479);
`

const poiH3Cell = (lat: number, lon: number): number => shortCellToInt(latLngToCell(lat, lon, 9))

const OSM_POI_FIXTURE_SQL = `
	PRAGMA page_size = 4096;
	CREATE TABLE poi_category_codes (id INTEGER PRIMARY KEY, category TEXT UNIQUE);
	INSERT INTO poi_category_codes VALUES (1, 'hotel'), (2, 'cafe'), (3, 'park');
	CREATE TABLE poi (
		h3_cell INTEGER NOT NULL,
		category_id INTEGER NOT NULL,
		neg_rank REAL NOT NULL,
		rowid_key INTEGER NOT NULL,
		name TEXT,
		name_key TEXT,
		brand_wikidata TEXT,
		latitude REAL NOT NULL,
		longitude REAL NOT NULL,
		country TEXT NOT NULL,
		confidence REAL NOT NULL,
		gers_id TEXT,
		street TEXT,
		PRIMARY KEY (h3_cell, category_id, neg_rank, rowid_key)
	) WITHOUT ROWID;
	INSERT INTO poi VALUES
		(${poiH3Cell(50.14937, 6.05557)}, 1, -1.0, 1, 'Hôtel Wemperhardt', 'hotel wemperhardt', NULL, 50.14937, 6.05557, 'LU', 0.95, NULL, 'Op der Haart'),
		(${poiH3Cell(37.776, -122.423)}, 2, -0.9, 2, 'Blue Bottle Coffee', 'blue bottle coffee', 'Q4928926', 37.776, -122.423, 'US', 0.92, NULL, 'Linden Street'),
		(${poiH3Cell(35.677, 139.801)}, 2, -0.8, 3, 'Blue Bottle Coffee', 'blue bottle coffee', 'Q4928926', 35.677, 139.801, 'JP', 0.90, NULL, 'Hirano'),
		(${poiH3Cell(51.438, -0.178)}, 2, -0.95, 4, 'Prospect Park Cafe', 'prospect park cafe', NULL, 51.438, -0.178, 'GB', 0.94, NULL, 'Tooting Bec Road'),
		(${poiH3Cell(40.6602, -73.969)}, 3, -0.99, 5, 'Prospect Park', 'prospect park', 'Q1351477', 40.6602, -73.969, 'US', 0.99, NULL, NULL);
	CREATE INDEX poi_name_key ON poi (name_key);
`

async function buildFixture(sql: string): Promise<string> {
	await using directory = await temporaryDirectory("gazetteer-worker-fixture-")
	const path = directory.path("fixture.db")

	{
		using db = new DatabaseClient<CandidateDatabase>(path)

		db.exec(sql)
	}

	return (await readLocalBuffer(path)).toString("base64")
}

async function buildAddressLayerFixture(): Promise<{
	lookupBase64: string
	detailBase64: string
	expectedAnswersJSON: string
}> {
	const makeRecord = (
		number: string,
		streetRaw: string,
		postcode: string | null,
		locality: string | null,
		lat: number,
		lon: number,
		overrides: Partial<
			Pick<
				AddressRecord,
				"source" | "placement" | "authority" | "unit" | "externalIDs" | "certified" | "sourceRecordID"
			>
		> = {}
	): AddressRecord => {
		const streetKey = normalizeStreetForKey(streetRaw)

		return {
			source: overrides.source ?? "usgov-nad",
			sourceRecordID: overrides.sourceRecordID ?? `${overrides.source ?? "nad"}-${streetRaw}-${number}-${lat}`,
			country: "US",
			subdivision: "US-WI",
			number,
			unit: overrides.unit ?? null,
			streetRaw,
			streetKey,
			routeKey: canonicalizeRouteKey(streetKey),
			postcode,
			names: locality
				? [
						{
							level: "locality",
							form: AddressNameForm.Written,
							value: locality,
							key: normalizeLocalityForKey(locality),
						},
					]
				: [],
			adminCode: null,
			lat,
			lon,
			placement: overrides.placement ?? null,
			authority: overrides.authority ?? null,
			...(overrides.externalIDs ? { externalIDs: overrides.externalIDs } : {}),
			...(overrides.certified != null ? { certified: overrides.certified } : {}),
		}
	}

	async function* stream(records: AddressRecord[]) {
		yield* records
	}

	await using directory = await temporaryDirectory("gazetteer-worker-address-layer-")
	const lookupPath = directory.path("lookup.db")
	const detailPath = directory.path("detail.db")

	/**
	 * Number of sub-units inserted into the synthetic MDU tower fixture (well past `rowCap = 8`).
	 */
	const MDU_FIXTURE_UNIT_COUNT = 220

	const mduRecords: AddressRecord[] = []

	for (let unitNum = 1; unitNum <= MDU_FIXTURE_UNIT_COUNT; unitNum++) {
		mduRecords.push(
			makeRecord("700", "Tower Ave", "54304", "Green Bay", 44.51 + unitNum * 0.00001, -88.05, {
				source: "os-addressbase:us",
				sourceRecordID: `UPRN-${unitNum}`,
				unit: `Apt ${unitNum}`,
				placement: "Structure - Rooftop",
				externalIDs: { uprn: `UPRN-${unitNum}`, usrn: "USRN-700", toid: `TOID-${unitNum}` },
				certified: 1,
			})
		)
	}

	mduRecords.push(
		makeRecord("700", "Tower Ave", "54304", "Green Bay", 44.51, -88.05, {
			source: "os-addressbase:us",
			sourceRecordID: "UPRN-BASE",
			unit: null,
			placement: "Structure - Rooftop",
			externalIDs: { uprn: "UPRN-BASE", usrn: "USRN-700", toid: "TOID-BASE" },
			certified: 1,
		})
	)

	await buildAddressLayer({
		records: stream([
			makeRecord("1140", "11th Ave", "54304", "Green Bay", 44.5042, -88.0468, {
				source: "usgov-nad",
				placement: "Structure - Rooftop",
				authority: "co.brown.wi.us",
			}),
			makeRecord("1140", "11th Ave", "54304", "Green Bay", 44.5049, -88.0471, {
				source: "overture:OpenAddresses/WI",
				placement: "Parcel",
			}),
			makeRecord("6840", "Blanchard St", null, "Wauwatosa", 43.0508, -88.001),
			...mduRecords,
		]),
		sources: new Map([
			["usgov-nad", { license: "public-domain", authority: "co.brown.wi.us" }],
			["overture:OpenAddresses/WI", { license: "CC-BY-4.0", authority: null }],
			["os-addressbase:us", { license: "CC0-1.0", authority: "Test Register" }],
		]),
		manifest: {
			name: "addresses-us-wi",
			version: "2026-11-21",
			tier: LayerTier.Shipped,
			license: "LicenseRef-US-Mixed",
			attribution: null,
			source: "fixture",
			sourceVintage: "test",
			buildCmd: "vitest",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-11-21T00:00:00Z",
		},
		lookupPath,
		detailPath,
	})

	using lookupDB = new DatabaseClient<unknown>(lookupPath, { readOnly: true })
	using detailDB = new DatabaseClient<unknown>(detailPath, { readOnly: true })

	const nodeLookup = new AddressKeyPointLookup(localAddressStatementRunner(lookupDB), {
		country: "US",
		detail: localAddressStatementRunner(detailDB),
	})

	const queries = [
		{
			street: "11th Avenue",
			number: "1140",
			postcode: "54304",
			locality: "Green Bay",
			near: { lat: 44.504, lon: -88.046 },
			bbox: null,
		},
		{
			street: "11th Ave",
			number: "1140A",
			postcode: "54304",
			bbox: null,
		},
		{
			street: "Blanchard Street",
			number: "6840",
			locality: "Wauwatosa",
			near: { lat: 43.05, lon: -88 },
			bbox: null,
		},
		{
			street: "Tower Avenue",
			number: "700",
			unit: "Apt 205",
			postcode: "54304",
			bbox: null,
		},
		{
			street: "Tower Avenue",
			number: "700",
			unit: "Apt 999",
			postcode: "54304",
			bbox: null,
		},
		{
			street: "Blanchard Street",
			number: "6840",
			locality: "Wauwatosa",
			near: { lat: 43.05, lon: -88 },
			bbox: null,
			includeRecord: true,
		},
	] as const

	const expected = await Promise.all(queries.map((query) => nodeLookup.find(query)))

	return {
		lookupBase64: (await readLocalBuffer(lookupPath)).toString("base64"),
		detailBase64: (await readLocalBuffer(detailPath)).toString("base64"),
		expectedAnswersJSON: stringifyJSON(expected),
	}
}

async function buildOSMAddressLayerFixtures(): Promise<{
	deLookupBase64: string
	deDetailBase64: string
	usLookupBase64: string
	usDetailBase64: string
}> {
	async function* stream(records: AddressRecord[]) {
		yield* records
	}

	await using directory = await temporaryDirectory("gazetteer-worker-osm-address-")

	const deLocale = streetLocaleForCountry("de")
	const friedrichKey = normalizeStreetForKeyLocale("Friedrichstraße", deLocale)
	const pariserKey = normalizeStreetForKeyLocale("Pariser Platz", deLocale)

	const deLookupPath = directory.path("de-lookup.db")
	const deDetailPath = directory.path("de-detail.db")

	await buildAddressLayer({
		records: stream([
			{
				source: "openstreetmap:de",
				sourceRecordID: "way/1001",
				country: "DE",
				subdivision: null,
				number: "100",
				unit: null,
				streetRaw: "Friedrichstraße",
				streetKey: friedrichKey,
				routeKey: canonicalizeRouteKey(friedrichKey),
				postcode: "10117",
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Berlin",
						key: normalizeLocalityForKey("Berlin"),
					},
				],
				placeIDs: [101_748_779],
				adminCode: null,
				lat: 52.5208,
				lon: 13.3883,
				placement: "rooftop",
				authority: null,
			},
			{
				source: "openstreetmap:de",
				sourceRecordID: "node/1002",
				country: "DE",
				subdivision: null,
				number: "1",
				unit: null,
				streetRaw: "Pariser Platz",
				streetKey: pariserKey,
				routeKey: canonicalizeRouteKey(pariserKey),
				postcode: null,
				names: [],
				placeIDs: [101_748_779],
				adminCode: null,
				lat: 52.5163,
				lon: 13.3777,
				placement: "rooftop",
				authority: null,
			},
		]),
		sources: new Map([["openstreetmap:de", { license: "ODbL-1.0", authority: "OpenStreetMap contributors" }]]),
		manifest: {
			name: "osm-address-points-de-de",
			version: OSM_RELEASE,
			tier: LayerTier.BuildLocal,
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "openstreetmap:de",
			sourceVintage: OSM_RELEASE,
			buildCmd: "vitest",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-12-05T00:00:00Z",
		},
		lookupPath: deLookupPath,
		detailPath: deDetailPath,
	})

	const usLookupPath = directory.path("us-lookup.db")
	const usDetailPath = directory.path("us-detail.db")
	const eleventhKey = normalizeStreetForKey("11th Ave")
	const blanchardKey = normalizeStreetForKey("Blanchard St")

	await buildAddressLayer({
		records: stream([
			{
				source: "openstreetmap:us",
				sourceRecordID: "way/2001",
				country: "US",
				subdivision: null,
				number: "1140",
				unit: null,
				streetRaw: "11th Ave",
				streetKey: eleventhKey,
				routeKey: canonicalizeRouteKey(eleventhKey),
				postcode: "54304",
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Green Bay",
						key: normalizeLocalityForKey("Green Bay"),
					},
				],
				adminCode: null,
				// ~11 m from usgov-nad (44.5042, -88.0468) -> corroborated.
				lat: 44.5043,
				lon: -88.0468,
				placement: "rooftop",
				authority: null,
			},
			{
				source: "openstreetmap:us",
				sourceRecordID: "way/2002",
				country: "US",
				subdivision: null,
				number: "6840",
				unit: null,
				streetRaw: "Blanchard St",
				streetKey: blanchardKey,
				routeKey: canonicalizeRouteKey(blanchardKey),
				postcode: null,
				names: [
					{
						level: "locality",
						form: AddressNameForm.Written,
						value: "Wauwatosa",
						key: normalizeLocalityForKey("Wauwatosa"),
					},
				],
				adminCode: null,
				// ~333 m from usgov-nad (43.0508, -88.001) -> disputed.
				lat: 43.0538,
				lon: -88.001,
				placement: "rooftop",
				authority: null,
			},
		]),
		sources: new Map([["openstreetmap:us", { license: "ODbL-1.0", authority: "OpenStreetMap contributors" }]]),
		manifest: {
			name: "osm-address-points-us-us",
			version: OSM_RELEASE,
			tier: LayerTier.BuildLocal,
			license: "ODbL-1.0",
			attribution: "© OpenStreetMap contributors",
			source: "openstreetmap:us",
			sourceVintage: OSM_RELEASE,
			buildCmd: "vitest",
			buildSHA: "0000000",
			freshnessPolicy: LayerFreshnessPolicy.Sealed,
			createdAt: "2026-12-05T00:00:00Z",
		},
		lookupPath: usLookupPath,
		detailPath: usDetailPath,
	})

	return {
		deLookupBase64: (await readLocalBuffer(deLookupPath)).toString("base64"),
		deDetailBase64: (await readLocalBuffer(deDetailPath)).toString("base64"),
		usLookupBase64: (await readLocalBuffer(usLookupPath)).toString("base64"),
		usDetailBase64: (await readLocalBuffer(usDetailPath)).toString("base64"),
	}
}

const addressLayerFixture = await buildAddressLayerFixture()
const osmAddressLayerFixtures = await buildOSMAddressLayerFixtures()

export default defineConfig({
	plugins: [
		cloudflareTest({
			wrangler: { configPath: "./wrangler.test.toml" },
			miniflare: {
				bindings: {
					CANDIDATE_FIXTURE_BASE64: await buildFixture(FIXTURE_SQL),
					POLYGONS_FIXTURE_BASE64: await buildFixture(POLYGONS_FIXTURE_SQL),
					LANDMARK_FIXTURE_BASE64: await buildFixture(WIKIDATA_FIXTURE_SQL),
					OSM_PLACES_FIXTURE_BASE64: await buildFixture(OSM_FIXTURE_SQL),
					STREET_FIXTURE_BASE64: await buildFixture(STREET_FIXTURE_SQL),
					OSM_STREET_FIXTURE_BASE64: await buildFixture(OSM_STREET_FIXTURE_SQL),
					OSM_POI_FIXTURE_BASE64: await buildFixture(OSM_POI_FIXTURE_SQL),
					ADDRESS_LOOKUP_FIXTURE_BASE64: addressLayerFixture.lookupBase64,
					ADDRESS_DETAIL_FIXTURE_BASE64: addressLayerFixture.detailBase64,
					ADDRESS_EXPECTED_JSON: addressLayerFixture.expectedAnswersJSON,
					OSM_DE_ADDRESS_LOOKUP_FIXTURE_BASE64: osmAddressLayerFixtures.deLookupBase64,
					OSM_DE_ADDRESS_DETAIL_FIXTURE_BASE64: osmAddressLayerFixtures.deDetailBase64,
					OSM_US_ADDRESS_LOOKUP_FIXTURE_BASE64: osmAddressLayerFixtures.usLookupBase64,
					OSM_US_ADDRESS_DETAIL_FIXTURE_BASE64: osmAddressLayerFixtures.usDetailBase64,
				},
			},
		}),
	],
	test: {
		include: ["lib/**/*.test.ts"],
		testTimeout: 30_000,
	},
})
