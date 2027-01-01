// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type layerschemadatabase, readLayerManifest } from "@mailwoman/core/layers"
import { frBANCommuneID } from "@mailwoman/core/resolver/synthetic-id-ranges"
import { LayerTier } from "@mailwoman/license/publication"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite"
import { buildCandidateTable } from "@mailwoman/resolver-wof-sqlite/build/candidate"
import type { CandidateDatabase } from "@mailwoman/resolver-wof-sqlite/candidate/schema"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { createUnifiedIndexes, createUnifiedSchema } from "@mailwoman/resolver-wof-sqlite/schema/unified"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import {
	buildFRCommunesDatabase,
	FR_BAN_COMMUNES_LICENSE,
	type FrenchAdminRegion,
	frenchCommuneNameVariants,
	matchFrenchAdminRegion,
} from "#tools/pipeline/fr/communes"

const BAN_HEADER =
	"id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune;code_insee_ancienne_commune;nom_ancienne_commune;x;y;lon;lat;type_position;alias;nom_ld;libelle_acheminement;nom_afnor;source_position;source_nom_voie;certification_commune;cad_parcelles"

function banRow(id: string, postcode: string, codeInsee: string, commune: string, lat: number, lon: number): string {
	return `${id};;1;;Rue Principale;${postcode};${codeInsee};${commune};;;0;0;${lon};${lat};entrée;;;;;;;1;`
}

describe("frenchCommuneNameVariants", () => {
	test("keeps the official name first and adds hyphen-to-space and leading-article aliases", () => {
		expect(frenchCommuneNameVariants("Évry-Courcouronnes")).toEqual(["Évry-Courcouronnes", "Évry Courcouronnes"])
		expect(frenchCommuneNameVariants("Les Avirons")).toEqual(["Les Avirons", "Avirons"])

		expect(frenchCommuneNameVariants("Les Trois-Bassins")).toEqual([
			"Les Trois-Bassins",
			"Les Trois Bassins",
			"Trois-Bassins",
			"Trois Bassins",
		])

		expect(frenchCommuneNameVariants("Cilaos")).toEqual(["Cilaos"])
	})

	test("does not strip a leading article when the remaining stem is shorter than five characters", () => {
		expect(frenchCommuneNameVariants("Le Pin")).toEqual(["Le Pin"])
	})
})

describe("matchFrenchAdminRegion", () => {
	const regions: FrenchAdminRegion[] = [
		{ id: 85_683_455, name: "Essonne", country: "FR", lat: 48.53, lon: 2.24 },
		{ id: 85_683_465, name: "Corse-du-Sud", country: "FR", lat: 41.86, lon: 8.99 },
		{ id: 9_000_006_690_283, name: "Reunion", country: "RE", lat: -21.1, lon: 55.6 },
		{ id: 9_000_007_521_421, name: "Acoua", country: "YT", lat: -12.72, lon: 45.06 },
		{ id: 9_000_007_521_431, name: "Mamoudzou", country: "YT", lat: -12.78, lon: 45.23 },
	]

	test("matches metropolitan communes by département code, single-region DOMs directly, and multi-region territories by name or proximity", () => {
		expect(
			matchFrenchAdminRegion(
				{ codeInsee: "91228", name: "Évry-Courcouronnes", country: "FR", lat: 48.63, lon: 2.44 },
				regions
			)
		).toBe(85_683_455)

		expect(
			matchFrenchAdminRegion({ codeInsee: "2A004", name: "Ajaccio", country: "FR", lat: 41.92, lon: 8.74 }, regions)
		).toBe(85_683_465)

		expect(
			matchFrenchAdminRegion(
				{ codeInsee: "97401", name: "Les Avirons", country: "RE", lat: -21.24, lon: 55.34 },
				regions
			)
		).toBe(9_000_006_690_283)

		expect(
			matchFrenchAdminRegion({ codeInsee: "97601", name: "Acoua", country: "YT", lat: -12.72, lon: 45.06 }, regions)
		).toBe(9_000_007_521_421)

		expect(
			matchFrenchAdminRegion({ codeInsee: "97699", name: "Kaweni", country: "YT", lat: -12.77, lon: 45.22 }, regions)
		).toBe(9_000_007_521_431)
	})
})

describe("buildFRCommunesDatabase", () => {
	let root: TemporaryDirectory
	let adminPath: string
	let csvDir: string

	beforeAll(async () => {
		root = await temporaryDirectory("fr-communes-")
		adminPath = root.path("admin.db").toString()
		csvDir = root.path("ban").toString()

		{
			using admin = new DatabaseClient<WOFDatabase>(adminPath)
			await createUnifiedSchema(admin)

			const insSpr = admin.prepare(
				`INSERT INTO spr (id, parent_id, name, placetype, country, latitude, longitude, min_latitude, min_longitude, max_latitude, max_longitude, is_current, is_deprecated, is_ceased, is_superseded, is_superseding, lastmodified)
				 VALUES (?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, ?, 0, 0, 0, 0, 0)`
			)

			const insAnc = admin.prepare(
				`INSERT INTO ancestors (id, ancestor_id, ancestor_placetype, lastmodified) VALUES (?, ?, ?, 0)`
			)

			// Countries
			insSpr.run(85_633_147, -1, "France", "country", "FR", 46.7, 2.5, 41.3, -5.1, 51.1, 9.6, 1)
			insSpr.run(9_000_000_935_317, -1, "Reunion", "country", "RE", -21.1, 55.6, -21.4, 55.2, -20.8, 55.9, 1)

			insSpr.run(
				9_000_003_578_476,
				-1,
				"Saint Barthelemy",
				"country",
				"BL",
				17.9,
				-62.83,
				17.88,
				-62.87,
				17.93,
				-62.79,
				1
			)

			// Regions
			insSpr.run(85_683_409, 85_633_147, "Vendée", "region", "FR", 46.67, -1.43, 46.26, -2.4, 47.08, -0.54, 1)
			insSpr.run(85_683_415, 85_633_147, "Rhône", "region", "FR", 45.87, 4.64, 45.45, 4.24, 46.3, 5.16, 1)

			insSpr.run(
				9_000_006_690_283,
				9_000_000_935_317,
				"Reunion",
				"region",
				"RE",
				-21.1,
				55.6,
				-21.4,
				55.2,
				-20.8,
				55.9,
				1
			)

			insAnc.run(85_683_409, 85_633_147, "country")
			insAnc.run(85_683_415, 85_633_147, "country")
			insAnc.run(9_000_006_690_283, 9_000_000_935_317, "country")

			// Already covered metropolitan commune in Vendée, left out of the missing-communes extract.
			insSpr.run(
				101_751_111,
				85_683_409,
				"La Roche-sur-Yon",
				"locality",
				"FR",
				46.67,
				-1.426,
				46.63,
				-1.48,
				46.71,
				-1.36,
				1
			)

			insAnc.run(101_751_111, 85_683_409, "region")

			// Distant namesake (>50 km away in Drôme), so Beauvallon in Rhône is emitted.
			insSpr.run(101_880_001, -1, "Beauvallon", "locality", "FR", 44.857, 4.906, 44.84, 4.89, 44.87, 4.92, 1)

			// Ceased FR localadmin for Les Avirons + XX locality — RE still lacks a current locality row
			insSpr.run(404_428_903, -1, "Les Avirons", "localadmin", "FR", -21.21, 55.36, -21.25, 55.32, -21.18, 55.39, 0)
			insSpr.run(1_126_050_089, -1, "Les Avirons", "locality", "XX", -21.24, 55.34, -21.25, 55.32, -21.22, 55.35, 1)

			// Empty tables required by buildCandidateTable
			admin.exec(`CREATE TABLE IF NOT EXISTS place_population (id INTEGER PRIMARY KEY, population INTEGER)`)
			admin.exec(`CREATE TABLE IF NOT EXISTS place_abbr (id INTEGER, abbr TEXT)`)

			await createUnifiedIndexes(admin)
			buildPlaceSearchFTS(admin, { drop: true })
		}

		await writeLocalTextFile(
			[
				BAN_HEADER,
				banRow("85146_1", "85600", "85146", "Montaigu-Vendée", 46.97, -1.311),
				banRow("85146_2", "85600", "85146", "Montaigu-Vendée", 46.976, -1.305),
				banRow("85191_1", "85000", "85191", "La Roche-sur-Yon", 46.67, -1.426),
				banRow("75103_1", "75003", "75103", "Paris 3e Arrondissement", 48.858, 2.359),
			].join("\n"),
			root.path("ban", "adresses-85.csv")
		)

		await writeLocalTextFile(
			[BAN_HEADER, banRow("69179_1", "69700", "69179", "Beauvallon", 45.595, 4.661)].join("\n"),
			root.path("ban", "adresses-69.csv")
		)

		await writeLocalTextFile(
			[
				BAN_HEADER,
				banRow("97401_1", "97425", "97401", "Les Avirons", -21.241, 55.333),
				banRow("97401_2", "97425", "97401", "Les Avirons", -21.245, 55.339),
				banRow("97411_1", "97400", "97411", "Saint-Denis", -20.882, 55.45),
			].join("\n"),
			root.path("ban", "adresses-974.csv")
		)

		await writeLocalTextFile(
			[BAN_HEADER, banRow("97701_1", "97133", "97701", "Saint-Barthélemy", 17.897, -62.83)].join("\n"),
			root.path("ban", "adresses-977.csv")
		)
	})

	afterAll(() => root[Symbol.asyncDispose]())

	test("emits missing communes nouvelles, distant namesakes, and DOM-TOM communes, and stages cleanly into candidate.db", async () => {
		const out = root.path("localities-fr-ban.db").toString()

		const result = await buildFRCommunesDatabase({
			csvDir,
			adminPath,
			out,
			release: "2026-05-18",
		})

		expect(result.departmentsScanned).toBe(4)
		// Six non-arrondissement communes scanned.
		// Corbeil-Essonnes is covered by admin WOF, leaving five emitted.
		expect(result.communesScanned).toBe(6)
		expect(result.coveredByAdmin).toBe(1)
		expect(result.inserted).toBe(5)
		expect(result.scoped).toBe(4) // FR (2) + RE (2). BL has no WOF region.
		expect(result.byCountry).toEqual({ BL: 1, FR: 2, RE: 2 })

		{
			using db = new DatabaseClient<WOFDatabase & layerschemadatabase>(out, { readOnly: true })

			const rows = db.prepare("SELECT id, name, country, parent_id FROM spr ORDER BY id").all() as Array<{
				id: number
				name: string
				country: string
				parent_id: number
			}>

			expect(rows).toEqual([
				{ id: frBANCommuneID("69179"), name: "Beauvallon", country: "FR", parent_id: 85_683_415 },
				{ id: frBANCommuneID("85146"), name: "Montaigu-Vendée", country: "FR", parent_id: 85_683_409 },
				{ id: frBANCommuneID("97401"), name: "Les Avirons", country: "RE", parent_id: 9_000_006_690_283 },
				{ id: frBANCommuneID("97411"), name: "Saint-Denis", country: "RE", parent_id: 9_000_006_690_283 },
				{ id: frBANCommuneID("97701"), name: "Saint-Barthélemy", country: "BL", parent_id: 9_000_003_578_476 },
			])

			const manifest = await readLayerManifest(db)

			expect(manifest.name).toBe("localities-fr-ban")
			expect(manifest.tier).toBe(LayerTier.Shipped)
			expect(manifest.license).toBe(FR_BAN_COMMUNES_LICENSE)
			expect(manifest.spineKeys).toEqual({ wofID: "id" })
		}

		// Stage into candidate.db through buildCandidateTable and verify region scope, aliases, and ancestors.
		const candPath = root.path("candidate.db").toString()

		await buildCandidateTable({
			input: adminPath,
			output: candPath,
			localities: [out],
		})

		using cand = new DatabaseClient<CandidateDatabase>(candPath, { readOnly: true })

		const montaigu = cand
			.prepare(
				`SELECT c.spr_id, c.region_id, cc.code AS country, c.is_primary
				 FROM candidate c JOIN country_codes cc ON cc.id = c.country_id
				 WHERE c.name_key = 'montaigu-vendee'`
			)
			.get() as { spr_id: number; region_id: number; country: string; is_primary: number }

		expect(montaigu).toEqual({
			spr_id: frBANCommuneID("85146"),
			region_id: 85_683_409,
			country: "FR",
			is_primary: 1,
		})

		const avironsAlias = cand
			.prepare(
				`SELECT c.spr_id, c.region_id, cc.code AS country, c.is_primary
				 FROM candidate c JOIN country_codes cc ON cc.id = c.country_id
				 WHERE c.name_key = 'avirons'`
			)
			.get() as { spr_id: number; region_id: number; country: string; is_primary: number }

		expect(avironsAlias).toEqual({
			spr_id: frBANCommuneID("97401"),
			region_id: 9_000_006_690_283,
			country: "RE",
			is_primary: 0,
		})

		const montaiguAncestors = cand
			.prepare(`SELECT depth, parent_spr_id, parent_name FROM candidate_ancestor WHERE spr_id = ? ORDER BY depth`)
			.all(frBANCommuneID("85146")) as Array<{ depth: number; parent_spr_id: number; parent_name: string }>

		expect(montaiguAncestors).toEqual([
			{ depth: 1, parent_spr_id: 85_683_409, parent_name: "Vendée" },
			{ depth: 2, parent_spr_id: 85_633_147, parent_name: "France" },
		])
	})
})
