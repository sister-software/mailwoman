// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { assertPublishable, LayerTier } from "@mailwoman/license/publication"
import { obligationFindings, ObligationRefusal } from "@mailwoman/license/refusals"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	makeDirectories,
	writeLocalFile,
	writeLocalJSONFile,
	writeLocalTextFile,
} from "@mailwoman/platform-node/fs/writers"
import { parseStreetIndex, parseStreetLayerManifest } from "@mailwoman/resolver-wof-sqlite/labels/street/manifest"
import type { StreetTableDatabase } from "@mailwoman/resolver-wof-sqlite/labels/street/table"
import { StreetTableCentroidLookup } from "@mailwoman/resolver-wof-sqlite/labels/street/table/centroid"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { describe, expect, it } from "vitest"

import { buildStreetSource, lookupStreetAdapter, STREET_BUILD_ADAPTER_IDS } from "#tools/pipeline/streets/build"
import {
	auRoadsStreetLayerManifest,
	brIBGEStreetLayerManifest,
	caStatCanStreetLayerManifest,
	chSwisstopoStreetLayerManifest,
	createPermissiveReadStats,
	createZAMunicipalAdapter,
	esIGNStreetLayerManifest,
	fiDigiroadStreetLayerManifest,
	frBDTopoStreetLayerManifest,
	jpGSIStreetLayerManifest,
	mxINEGIStreetLayerManifest,
	nlNWBStreetLayerManifest,
	noElvegStreetLayerManifest,
	nzLINZStreetLayerManifest,
	permissiveStreetLayerManifest,
	readAURoadsEdges,
	readBRIBGEEdges,
	readCAStatCanEdges,
	readCHSwisstopoEdges,
	readESIGNEdges,
	readFIDigiroadEdges,
	readFRBDTopoEdges,
	readJPGSIEdges,
	readMXINEGIEdges,
	readNLNWBEdges,
	readNOElvegEdges,
	readNZLINZEdges,
	readSGLTAEdges,
	readTWMOIEdges,
	readZAMunicipalEdges,
	sgLTAStreetLayerManifest,
	twMOIStreetLayerManifest,
	zaMunicipalStreetLayerManifest,
} from "#tools/pipeline/streets/permissive"
import { PERMISSIVE_ROAD_ADAPTER_SPECS, PERMISSIVE_STREET_ADAPTER_IDS } from "#tools/pipeline/streets/specs"
import {
	encodeSyntheticDBF,
	encodeSyntheticPolylineSHP,
	encodeWKBLineString,
	makeSyntheticCandidateDB,
	wrapGeoPackageBlob,
} from "#tools/pipeline/streets/test-kit"

const TW_ZHONGXIAO_CP950 = Buffer.from([0xa9, 0xbe, 0xa7, 0xb5, 0xaa, 0x46, 0xb8, 0xf4, 0xa5, 0x7c, 0xac, 0x71])
const TW_FUXING_CP950 = Buffer.from([0xb4, 0x5f, 0xbf, 0xb3, 0xab, 0x6e, 0xb8, 0xf4, 0xa4, 0x40, 0xac, 0x71])
const JP_MEIJI_CP932 = Buffer.from([0x96, 0xbe, 0x8e, 0xa1, 0x92, 0xca, 0x82, 0xe8])
const JP_AOYAMA_CP932 = Buffer.from([0x90, 0xc2, 0x8e, 0x52, 0x92, 0xca, 0x82, 0xe8])

describe("Wave 2 permissive road-network adapters", () => {
	it("covers all five inhabited continents, passes publishable and refusal checks, and excludes KR shipped adapters", () => {
		expect(PERMISSIVE_ROAD_ADAPTER_SPECS).toHaveLength(15)
		expect(PERMISSIVE_STREET_ADAPTER_IDS).toHaveLength(15)

		const continents = new Set(PERMISSIVE_ROAD_ADAPTER_SPECS.map((spec) => spec.continent))

		expect(continents).toEqual(new Set(["africa", "asia", "europe", "latin-america", "north-america", "oceania"]))
		expect(PERMISSIVE_STREET_ADAPTER_IDS.some((id) => id.startsWith("kr-"))).toBe(false)
		expect(STREET_BUILD_ADAPTER_IDS.some((id) => id.startsWith("kr-"))).toBe(false)

		const stamp = {
			release: "2025",
			buildCmd: "mailwoman gazetteer build streets",
			buildSHA: "0123456",
			createdAt: "2026-12-10T00:00:00.000Z",
		}

		for (const spec of PERMISSIVE_ROAD_ADAPTER_SPECS) {
			const manifest = permissiveStreetLayerManifest(spec, stamp)

			expect(manifest.tier).toBe(LayerTier.Shipped)
			expect(manifest.license).toBe(spec.license)
			expect(manifest.source).toBe(spec.source)

			expect(() =>
				assertPublishable([
					{ name: manifest.name, tier: manifest.tier, license: manifest.license, publishedAs: spec.id },
				])
			).not.toThrow()

			expect(
				obligationFindings(manifest.license, [ObligationRefusal.ShareAlike, ObligationRefusal.DataResidency])
			).toEqual([])

			const adapter = lookupStreetAdapter(spec.id)

			expect(adapter.country).toBe(spec.country)
			expect(adapter.license).toBe(spec.license)
		}

		// Verify per-source manifest builders produce matching shipped manifests.
		expect(mxINEGIStreetLayerManifest(stamp).license).toBe("LicenseRef-INEGI-Terms")
		expect(brIBGEStreetLayerManifest(stamp).license).toBe("LicenseRef-BR-IBGE-Open-Data")
		expect(twMOIStreetLayerManifest(stamp).license).toBe("OGDL-Taiwan-1.0")
		expect(jpGSIStreetLayerManifest(stamp).license).toBe("LicenseRef-PDL-1.0")
		expect(sgLTAStreetLayerManifest(stamp).license).toBe("LicenseRef-Singapore-Open-Data-1.0")
		expect(nzLINZStreetLayerManifest(stamp).license).toBe("CC-BY-4.0")
		expect(auRoadsStreetLayerManifest(stamp).license).toBe("CC-BY-4.0")
		expect(caStatCanStreetLayerManifest(stamp).license).toBe("LicenseRef-StatCan-Open-Licence")
		expect(frBDTopoStreetLayerManifest(stamp).license).toBe("etalab-2.0")
		expect(nlNWBStreetLayerManifest(stamp).license).toBe("CC0-1.0")
		expect(esIGNStreetLayerManifest(stamp).license).toBe("CC-BY-4.0")
		expect(noElvegStreetLayerManifest(stamp).license).toBe("CC-BY-4.0")
		expect(fiDigiroadStreetLayerManifest(stamp).license).toBe("CC-BY-4.0")
		expect(chSwisstopoStreetLayerManifest(stamp).license).toBe("LicenseRef-swisstopo-OGD")

		const capeTownManifest = zaMunicipalStreetLayerManifest({ ...stamp, city: "City of Cape Town" })

		expect(capeTownManifest.attribution).toContain("City of Cape Town")

		expect(createZAMunicipalAdapter({ attribution: "eThekwini Municipality (CC BY 4.0)" }).attribution).toBe(
			"eThekwini Municipality (CC BY 4.0)"
		)
	})

	it("streams Shapefile edges with UTF-8, CP950, Shift-JIS, composed name parts, and bilingual alternates", async () => {
		await using directory = await temporaryDirectory("wave2-shp-")

		// 1. Mexico INEGI (UTF-8 Shapefile with explicit nodes & S/N placeholder filter).
		const mxSHP = directory.path("mx", "red_vial.shp")

		await makeDirectories(directory.path("mx"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[-99.1676, 19.427],
						[-99.166, 19.428],
					],
					[
						[-99.1676, 19.427],
						[-99.168, 19.425],
					],
					[
						[-99.17, 19.43],
						[-99.171, 19.431],
					],
				]),
				mxSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "NOMBRE", type: "C", length: 40 },
						{ name: "CODIGO", type: "C", length: 16 },
						{ name: "UNION_INI", type: "N", length: 10 },
						{ name: "UNION_FIN", type: "N", length: 10 },
					],
					[
						{ values: { NOMBRE: "Paseo de la Reforma", CODIGO: "MEX-15", UNION_INI: "5001", UNION_FIN: "5002" } },
						{ values: { NOMBRE: "Avenida Insurgentes Sur", CODIGO: "", UNION_INI: "5001", UNION_FIN: "5003" } },
						{ values: { NOMBRE: "S/N", CODIGO: "", UNION_INI: "5004", UNION_FIN: "5005" } },
					]
				),
				directory.path("mx", "red_vial.dbf")
			),
			writeLocalTextFile("utf8", directory.path("mx", "red_vial.cpg")),
		])

		const mxStats = createPermissiveReadStats()
		const mxEdges = await Array.fromAsync(readMXINEGIEdges(directory.path("mx"), { stats: mxStats }))

		expect(mxStats).toMatchObject({ files: 1, records: 3, keptEdges: 2, skippedUnnamed: 1, alternateNames: 1 })

		expect(mxEdges[0]).toMatchObject({
			name: "Paseo de la Reforma",
			alternateName: "MEX-15",
			startNode: "5001",
			endNode: "5002",
		})

		// 2. Brazil IBGE (composed NM_TIP_LOG + NM_TIT_LOG + NM_LOG, skipping SEM DENOMINAÇÃO).
		const brSHP = directory.path("br", "faces.shp")

		await makeDirectories(directory.path("br"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[-46.6566, -23.5614],
						[-46.654, -23.563],
					],
					[
						[-46.65, -23.56],
						[-46.649, -23.561],
					],
				]),
				brSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "NM_TIP_LOG", type: "C", length: 16 },
						{ name: "NM_TIT_LOG", type: "C", length: 16 },
						{ name: "NM_LOG", type: "C", length: 32 },
					],
					[
						{ values: { NM_TIP_LOG: "Avenida", NM_TIT_LOG: "", NM_LOG: "Paulista" } },
						{ values: { NM_TIP_LOG: "", NM_TIT_LOG: "", NM_LOG: "SEM DENOMINAÇÃO" } },
					]
				),
				directory.path("br", "faces.dbf")
			),
			writeLocalTextFile("utf8", directory.path("br", "faces.cpg")),
		])

		const brEdges = await Array.fromAsync(readBRIBGEEdges(brSHP))

		expect(brEdges).toHaveLength(1)
		expect(brEdges[0]?.name).toBe("Avenida Paulista")
		expect(brEdges[0]?.startNode).toMatch(/^pt:/u)

		// 3. Taiwan MOI (CP950/Big5 Traditional Chinese + English alternate).
		const twSHP = directory.path("tw", "roads.shp")

		await makeDirectories(directory.path("tw"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[121.5436, 25.0418],
						[121.546, 25.0418],
					],
					[
						[121.5436, 25.0418],
						[121.5436, 25.039],
					],
				]),
				twSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "ROADNAME", type: "C", length: 24 },
						{ name: "ENAME", type: "C", length: 32 },
					],
					[
						{ values: { ROADNAME: TW_ZHONGXIAO_CP950, ENAME: "Zhongxiao E Rd Sec 4" } },
						{ values: { ROADNAME: TW_FUXING_CP950, ENAME: "Fuxing S Rd Sec 1" } },
					]
				),
				directory.path("tw", "roads.dbf")
			),
		])

		const twEdges = await Array.fromAsync(readTWMOIEdges(twSHP))

		expect(twEdges).toHaveLength(2)
		expect(twEdges[0]).toMatchObject({ name: "忠孝東路四段", alternateName: "Zhongxiao E Rd Sec 4" })
		expect(twEdges[1]).toMatchObject({ name: "復興南路一段", alternateName: "Fuxing S Rd Sec 1" })
		// Quantized coordinate nodes match where both roads meet.
		expect(twEdges[0]?.startNode).toBe(twEdges[1]?.startNode)

		// 4. Japan GSI (Shift-JIS/CP932 Japanese + romanized alternate).
		const jpSHP = directory.path("jp", "drm.shp")

		await makeDirectories(directory.path("jp"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[139.7016, 35.658],
						[139.703, 35.662],
					],
					[
						[139.7016, 35.658],
						[139.706, 35.659],
					],
				]),
				jpSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "NAME", type: "C", length: 24 },
						{ name: "NAME_EN", type: "C", length: 24 },
					],
					[
						{ values: { NAME: JP_MEIJI_CP932, NAME_EN: "Meiji-dori" } },
						{ values: { NAME: JP_AOYAMA_CP932, NAME_EN: "Aoyama-dori" } },
					]
				),
				directory.path("jp", "drm.dbf")
			),
		])

		const jpEdges = await Array.fromAsync(readJPGSIEdges(jpSHP))

		expect(jpEdges).toHaveLength(2)
		expect(jpEdges[0]).toMatchObject({ name: "明治通り", alternateName: "Meiji-dori" })
		expect(jpEdges[1]).toMatchObject({ name: "青山通り", alternateName: "Aoyama-dori" })

		// 5. Canada StatCan (L_STNAME_C / R_STNAME_C bilingual alternate) & Finland
		//    Digiroad (TIENIMI_SU / TIENIMI_RU).
		const caSHP = directory.path("ca", "nrn.shp")

		await makeDirectories(directory.path("ca"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[-73.571, 45.501],
						[-73.568, 45.504],
					],
				]),
				caSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "L_STNAME_C", type: "C", length: 40 },
						{ name: "R_STNAME_C", type: "C", length: 40 },
					],
					[{ values: { L_STNAME_C: "Rue Sainte-Catherine Ouest", R_STNAME_C: "Saint-Catherine St W" } }]
				),
				directory.path("ca", "nrn.dbf")
			),
			writeLocalTextFile("utf8", directory.path("ca", "nrn.cpg")),
		])

		const caEdges = await Array.fromAsync(readCAStatCanEdges(caSHP))

		expect(caEdges[0]).toMatchObject({
			name: "Rue Sainte-Catherine Ouest",
			alternateName: "Saint-Catherine St W",
		})

		const fiSHP = directory.path("fi", "digiroad.shp")

		await makeDirectories(directory.path("fi"))

		await Promise.all([
			writeLocalFile(
				encodeSyntheticPolylineSHP([
					[
						[24.9384, 60.1699],
						[24.935, 60.175],
					],
				]),
				fiSHP
			),
			writeLocalFile(
				encodeSyntheticDBF(
					[
						{ name: "TIENIMI_SU", type: "C", length: 32 },
						{ name: "TIENIMI_RU", type: "C", length: 32 },
					],
					[{ values: { TIENIMI_SU: "Mannerheimintie", TIENIMI_RU: "Mannerheimvägen" } }]
				),
				directory.path("fi", "digiroad.dbf")
			),
			writeLocalTextFile("utf8", directory.path("fi", "digiroad.cpg")),
		])

		const fiEdges = await Array.fromAsync(readFIDigiroadEdges(fiSHP))

		expect(fiEdges[0]).toMatchObject({ name: "Mannerheimintie", alternateName: "Mannerheimvägen" })

		// 6. Australia Roads with subdivision subdirectory routing (AU-NSW).
		const auNSWDir = directory.path("au", "au-nsw")

		await makeDirectories(auNSWDir)

		await writeLocalJSONFile(
			{
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						properties: { ROAD_NAME: "George", ROAD_TYPE: "Street" },
						geometry: {
							type: "LineString",
							coordinates: [
								[151.207, -33.8688],
								[151.2072, -33.872],
							],
						},
					},
				],
			},
			auNSWDir("nsw.geojson")
		)

		const auAdapter = lookupStreetAdapter("au-roads")
		const auPlans = await auAdapter.planRegions(directory.path("au"), "AU-NSW")

		expect(auPlans).toHaveLength(1)
		expect(auPlans[0]).toMatchObject({ region: "au-nsw", subdivision: "AU-NSW", filename: "au-nsw.db" })

		const auEdges = await Array.fromAsync(readAURoadsEdges(auNSWDir))

		expect(auEdges[0]?.name).toBe("George Street")

		await expect(auAdapter.planRegions(directory.path("au"), "US-NY")).rejects.toThrow(/belongs to US/u)
	})

	it("streams GeoJSON, NDJSON, and GeoPackage inputs for SG, ZA, NZ, FR, NL, ES, NO, and CH adapters", async () => {
		await using directory = await temporaryDirectory("wave2-geojson-gpkg-")

		const writeFC = async (name: string, features: readonly unknown[]) => {
			const file = directory.path(name)

			await writeLocalJSONFile({ type: "FeatureCollection", features }, file)

			return file
		}

		// SG (LineString + MultiLineString)
		const sgFile = await writeFC("sg.geojson", [
			{
				type: "Feature",
				properties: { RD_NAME: "Orchard Road", ALT_NAME: "Orchard Blvd" },
				geometry: {
					type: "MultiLineString",
					coordinates: [
						[
							[103.8318, 1.3048],
							[103.834, 1.303],
						],
						[
							[103.834, 1.303],
							[103.837, 1.301],
						],
					],
				},
			},
		])

		expect((await Array.fromAsync(readSGLTAEdges(sgFile)))[0]).toMatchObject({
			name: "Orchard Road",
			alternateName: "Orchard Blvd",
		})

		// ZA municipal
		const zaFile = await writeFC("za.geojson", [
			{
				type: "Feature",
				properties: { FULL_NAME: "Adderley Street" },
				geometry: {
					type: "LineString",
					coordinates: [
						[18.4233, -33.9221],
						[18.4245, -33.9245],
					],
				},
			},
		])

		expect((await Array.fromAsync(readZAMunicipalEdges(zaFile)))[0]?.name).toBe("Adderley Street")

		// NZ LINZ (GeoPackage with Māori macron + ASCII alternate)
		const nzGPKG = directory.path("nz.gpkg")

		{
			using db = new DatabaseClient<Record<string, unknown>>(nzGPKG)

			db.exec(`
				CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL);
				CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL);
				INSERT INTO gpkg_contents VALUES ('nz_roads', 'features');
				INSERT INTO gpkg_geometry_columns VALUES ('nz_roads', 'geom');
				CREATE TABLE nz_roads (id INTEGER PRIMARY KEY, full_road_name TEXT, full_road_name_ascii TEXT, geom BLOB);
			`)

			db.prepare("INSERT INTO nz_roads VALUES (?, ?, ?, ?)").run(
				1,
				"Te Ara o Te Rā",
				"Te Ara o Te Ra",
				wrapGeoPackageBlob(
					encodeWKBLineString([
						[174.7762, -41.2865],
						[174.778, -41.285],
					])
				)
			)
		}

		expect((await Array.fromAsync(readNZLINZEdges(nzGPKG)))[0]).toMatchObject({
			name: "Te Ara o Te Rā",
			alternateName: "Te Ara o Te Ra",
		})

		// FR BD TOPO (GeoPackage with NOM_1_G / NOM_1_D)
		const frGPKG = directory.path("fr.gpkg")

		{
			using db = new DatabaseClient<Record<string, unknown>>(frGPKG)

			db.exec(`
				CREATE TABLE gpkg_contents (table_name TEXT PRIMARY KEY, data_type TEXT NOT NULL);
				CREATE TABLE gpkg_geometry_columns (table_name TEXT NOT NULL, column_name TEXT NOT NULL);
				INSERT INTO gpkg_contents VALUES ('troncon_de_route', 'features');
				INSERT INTO gpkg_geometry_columns VALUES ('troncon_de_route', 'geom');
				CREATE TABLE troncon_de_route (
					id INTEGER PRIMARY KEY,
					nom_1_g TEXT,
					nom_1_d TEXT,
					noeud_initial TEXT,
					noeud_final TEXT,
					geom BLOB
				);
			`)

			db.prepare("INSERT INTO troncon_de_route VALUES (?, ?, ?, ?, ?, ?)").run(
				1,
				"Avenue des Champs-Élysées",
				"N13",
				"fr-n1",
				"fr-n2",
				wrapGeoPackageBlob(
					encodeWKBLineString([
						[2.3075, 48.8698],
						[2.295, 48.8738],
					])
				)
			)
		}

		expect((await Array.fromAsync(readFRBDTopoEdges(frGPKG)))[0]).toMatchObject({
			name: "Avenue des Champs-Élysées",
			alternateName: "N13",
			startNode: "fr-n1",
			endNode: "fr-n2",
		})

		// NL NWB (NDJSON)
		const nlNDJSON = directory.path("nl.ndjson")

		await writeLocalTextFile(
			`${stringifyJSON({
				type: "Feature",
				properties: { STT_NAAM: "Damrak", WEGNUMMER: "S100", JTE_ID_BEG: "nl1", JTE_ID_END: "nl2" },
				geometry: {
					type: "LineString",
					coordinates: [
						[4.895, 52.374],
						[4.897, 52.376],
					],
				},
			})}\n`,
			nlNDJSON
		)

		expect((await Array.fromAsync(readNLNWBEdges(nlNDJSON)))[0]).toMatchObject({
			name: "Damrak",
			alternateName: "S100",
			startNode: "nl1",
			endNode: "nl2",
		})

		// ES IGN, NO Elveg, CH swisstopo
		const esFile = await writeFC("es.geojson", [
			{
				type: "Feature",
				properties: { nombre: "Paseo de la Castellana" },
				geometry: {
					type: "LineString",
					coordinates: [
						[-3.69, 40.43],
						[-3.689, 40.44],
					],
				},
			},
		])

		expect((await Array.fromAsync(readESIGNEdges(esFile)))[0]?.name).toBe("Paseo de la Castellana")

		const noFile = await writeFC("no.geojson", [
			{
				type: "Feature",
				properties: { adressenavn: "Øvre Slottsgate" },
				geometry: {
					type: "LineString",
					coordinates: [
						[10.742, 59.912],
						[10.744, 59.914],
					],
				},
			},
		])

		expect((await Array.fromAsync(readNOElvegEdges(noFile)))[0]?.name).toBe("Øvre Slottsgate")

		const chFile = await writeFC("ch.geojson", [
			{
				type: "Feature",
				properties: { STRASSENNAME: "Bahnhofstrasse", ROUTENNUMMER: "H3" },
				geometry: {
					type: "LineString",
					coordinates: [
						[8.538, 47.372],
						[8.54, 47.377],
					],
				},
			},
		])

		expect((await Array.fromAsync(readCHSwisstopoEdges(chFile)))[0]).toMatchObject({
			name: "Bahnhofstrasse",
			alternateName: "H3",
		})
	})

	it("builds schema v2 SQLite tables, manifests, and shared streets/index.json end to end across all five continents", async () => {
		await using directory = await temporaryDirectory("wave2-e2e-")
		const candidatePath = directory.path("candidate.db")

		makeSyntheticCandidateDB(candidatePath.toString(), [
			[101_915_597, "MX", 19.4, 19.45, -99.2, -99.14],
			[102_031_963, "TW", 25.02, 25.06, 121.52, 121.56],
			[101_914_493, "ZA", -33.94, -33.9, 18.4, 18.44],
			[101_915_683, "NZ", -41.3, -41.27, 174.76, 174.79],
			[101_751_119, "FR", 48.85, 48.88, 2.28, 2.33],
		])

		const indexPath = directory.path("streets", "index.json")

		const cases = [
			{
				source: "mx-inegi",
				country: "MX",
				placeID: 101_915_597,
				file: "mx.geojson",
				streetA: "Paseo de la Reforma",
				streetB: "Avenida Insurgentes Sur",
				features: [
					{
						type: "Feature",
						properties: { NOMBRE: "Paseo de la Reforma", UNION_INI: "m1", UNION_FIN: "m2" },
						geometry: {
							type: "LineString",
							coordinates: [
								[-99.1676, 19.427],
								[-99.165, 19.429],
							],
						},
					},
					{
						type: "Feature",
						properties: { NOMBRE: "Avenida Insurgentes Sur", UNION_INI: "m1", UNION_FIN: "m3" },
						geometry: {
							type: "LineString",
							coordinates: [
								[-99.1676, 19.427],
								[-99.169, 19.425],
							],
						},
					},
				],
			},
			{
				source: "tw-moi",
				country: "TW",
				placeID: 102_031_963,
				file: "tw.geojson",
				streetA: "忠孝東路四段",
				streetB: "復興南路一段",
				features: [
					{
						type: "Feature",
						properties: { ROADNAME: "忠孝東路四段", ENAME: "Zhongxiao E Rd Sec 4" },
						geometry: {
							type: "LineString",
							coordinates: [
								[121.5436, 25.0418],
								[121.546, 25.0418],
							],
						},
					},
					{
						type: "Feature",
						properties: { ROADNAME: "復興南路一段", ENAME: "Fuxing S Rd Sec 1" },
						geometry: {
							type: "LineString",
							coordinates: [
								[121.5436, 25.0418],
								[121.5436, 25.039],
							],
						},
					},
				],
			},
			{
				source: "za-municipal",
				country: "ZA",
				placeID: 101_914_493,
				file: "za.geojson",
				attribution: "City of Cape Town Open Data Portal (CC BY 4.0).",
				streetA: "Adderley Street",
				streetB: "Strand Street",
				features: [
					{
						type: "Feature",
						properties: { FULL_NAME: "Adderley Street" },
						geometry: {
							type: "LineString",
							coordinates: [
								[18.4233, -33.9221],
								[18.4245, -33.9245],
							],
						},
					},
					{
						type: "Feature",
						properties: { FULL_NAME: "Strand Street" },
						geometry: {
							type: "LineString",
							coordinates: [
								[18.4233, -33.9221],
								[18.421, -33.921],
							],
						},
					},
				],
			},
			{
				source: "nz-linz",
				country: "NZ",
				placeID: 101_915_683,
				file: "nz.geojson",
				streetA: "Lambton Quay",
				streetB: "Willis Street",
				features: [
					{
						type: "Feature",
						properties: { full_road_name: "Lambton Quay" },
						geometry: {
							type: "LineString",
							coordinates: [
								[174.7762, -41.2865],
								[174.776, -41.283],
							],
						},
					},
					{
						type: "Feature",
						properties: { full_road_name: "Willis Street" },
						geometry: {
							type: "LineString",
							coordinates: [
								[174.7762, -41.2865],
								[174.774, -41.288],
							],
						},
					},
				],
			},
			{
				source: "fr-bd-topo",
				country: "FR",
				placeID: 101_751_119,
				file: "fr.geojson",
				streetA: "Avenue des Champs-Élysées",
				streetB: "Avenue George V",
				features: [
					{
						type: "Feature",
						properties: { NOM_1_G: "Avenue des Champs-Élysées", NOEUD_INITIAL: "f1", NOEUD_FINAL: "f2" },
						geometry: {
							type: "LineString",
							coordinates: [
								[2.301, 48.871],
								[2.295, 48.8738],
							],
						},
					},
					{
						type: "Feature",
						properties: { NOM_1_G: "Avenue George V", NOEUD_INITIAL: "f1", NOEUD_FINAL: "f3" },
						geometry: {
							type: "LineString",
							coordinates: [
								[2.301, 48.871],
								[2.301, 48.867],
							],
						},
					},
				],
			},
		]

		for (const item of cases) {
			const inputDir = directory.path("inputs", item.source)

			await makeDirectories(inputDir)
			await writeLocalJSONFile({ type: "FeatureCollection", features: item.features }, inputDir(item.file))

			const outDir = directory.path("streets", item.country.toLowerCase(), "2026-12-10")

			const built = await buildStreetSource({
				source: item.source,
				input: inputDir,
				out: outDir,
				version: "2026-12-10",
				attribution: item.attribution,
				indexPath,
				candidatePath,
				buildCmd: `mailwoman gazetteer build streets --source ${item.source}`,
				buildSHA: "0123456",
				createdAt: "2026-12-10T16:30:00.000Z",
			})

			expect(built.regions).toHaveLength(1)
			expect(built.regions[0]?.counts).toMatchObject({ edges: 2, streets: 2, crossings: 1 })

			const dbPath = built.regions[0]!.path

			{
				using db = new DatabaseClient<StreetTableDatabase & layerschemadatabase>(dbPath, { readOnly: true })

				const tableNames = (
					db.prepare("SELECT name FROM sqlite_master WHERE type = 'table' ORDER BY name").all() as Array<{
						name: string
					}>
				).map((row) => row.name)

				expect(tableNames).toEqual(
					expect.arrayContaining([
						"street",
						"street_name",
						"street_crossing",
						"street_place_prefix",
						"street_crossing_adj",
						"street_h3_prefix",
						"layer_manifest",
						"layer_coverage",
					])
				)

				const stored = await readLayerManifest(db)

				expect(stored).not.toBeNull()
				expect(stored?.tier).toBe(LayerTier.Shipped)

				if (item.attribution) {
					expect(stored?.attribution).toBe(item.attribution)
				}

				expect(() =>
					assertPublishable([
						{ name: stored!.name, tier: stored!.tier, license: stored!.license, publishedAs: item.source },
					])
				).not.toThrow()

				expect(
					obligationFindings(stored!.license, [ObligationRefusal.ShareAlike, ObligationRefusal.DataResidency])
				).toEqual([])
			}

			using lookup = new StreetTableCentroidLookup(dbPath)

			expect(lookup.find({ street: item.streetA, places: [item.placeID] })).not.toBeNull()

			expect(lookup.findCrossings({ first: item.streetA, second: item.streetB, places: [item.placeID] })).toHaveLength(
				1
			)

			const parsedManifest = parseStreetLayerManifest(await readLocalJSONFile(outDir("manifest.json")))

			expect(parsedManifest?.country).toBe(item.country)
			expect(parsedManifest?.schemaVersion).toBe(2)
		}

		const parsedIndex = parseStreetIndex(await readLocalJSONFile(indexPath))

		expect(parsedIndex).not.toBeNull()
		expect(Object.keys(parsedIndex!.countries)).toEqual(["FR", "MX", "NZ", "TW", "ZA"])
	})
})
