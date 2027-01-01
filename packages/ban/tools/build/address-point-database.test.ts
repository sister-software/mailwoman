// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLayerCoverage, readLayerManifest } from "@mailwoman/core/layers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { ADDRESS_LAYER_COVERAGE_RESOLUTION } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import type { AddressDetailDatabase, AddressLookupDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { shortCellToInt } from "@mailwoman/spatial"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { latLngToCell } from "@sister.software/h3"
import { afterAll, describe, expect, it } from "vitest"

import { BANRegionDatabaseProvider } from "#region-database-provider"
import { buildBANAddressLayer } from "#tools/build/address-point-database"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const BAN_HEADER =
	"id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune;code_insee_ancienne_commune;nom_ancienne_commune;x;y;lon;lat;type_position;alias;nom_ld;libelle_acheminement;nom_afnor;source_position;source_nom_voie;certification_commune;cad_parcelles"

describe("buildBANAddressLayer and keyed BANRegionDatabaseProvider", () => {
	it("writes keyed lookup.db + detail.db preserving certified designated coverage and opens via BANRegionDatabaseProvider", async () => {
		const dir = fixtures.use(await temporaryDirectory("ban-keyed-build-"))
		const csvDir = dir.path("csv")
		const dataRoot = dir.path("data-root")

		await makeDirectories(csvDir)

		// Commune 75101: every row certified = 1 -> designated coverage cell.
		// Commune 48004: one row certified = 1 and one row certified = 0 -> source_present coverage cell.
		await writeLocalTextFile(
			[
				BAN_HEADER,
				"75101_a_1;;10;;Avenue de la Liberté;75001;75101;Paris 1er Arrondissement;;;0;0;2.3400;48.8610;entrée;Ancienne Rue Nationale;;PARIS;AVENUE DE LA LIBERTE;commune;commune;1;",
				"75101_a_2;;12;bis;Avenue de la Liberté;75001;75101;Paris 1er Arrondissement;;;0;0;2.3405;48.8612;entrée;;;PARIS;AVENUE DE LA LIBERTE;commune;commune;1;",
				"48004_x_1;;6;;Route de Pomaret;48800;48004;Altier;;;0;0;3.8400;44.4750;entrée;;;ALTIER;ROUTE DE POMARET;commune;commune;1;",
				"48004_x_2;;8;;Route de Pomaret;48800;48004;Altier;;;0;0;3.8405;44.4752;entrée;;;ALTIER;ROUTE DE POMARET;commune;commune;0;",
			],
			csvDir("adresses-75.csv")
		)

		const outputDir = dataRoot("db", "ban", "address-points-fr")

		const built = await buildBANAddressLayer({
			country: "fr",
			csvDir,
			release: "2026-12-21",
			output: outputDir,
			buildSHA: "0000000",
			createdAt: "2026-12-21T00:00:00Z",
		})

		expect(built.written).toBe(4)
		expect(built.summary.records).toBe(4)

		// Verify lookup.db manifest and certified designated vs source_present coverage cells.
		using lookupDB = new DatabaseClient<AddressLookupDatabase>(built.lookupPath, { readOnly: true })
		const manifest = await readLayerManifest(lookupDB)

		expect(manifest).toMatchObject({
			name: "address-points-fr",
			tier: "shipped",
			license: "etalab-2.0",
			source: "ban:fr",
		})

		const certifiedCell = shortCellToInt(latLngToCell(48.861, 2.34, ADDRESS_LAYER_COVERAGE_RESOLUTION))
		const partialCell = shortCellToInt(latLngToCell(44.475, 3.84, ADDRESS_LAYER_COVERAGE_RESOLUTION))

		expect(await readLayerCoverage(lookupDB, certifiedCell)).toMatchObject({
			basis: "designated",
			observedRows: 2,
		})

		expect(await readLayerCoverage(lookupDB, partialCell)).toMatchObject({
			basis: "source_present",
			observedRows: 2,
		})

		// Verify detail.db stores certified and admin_code verbatim.
		using detailDB = new DatabaseClient<AddressDetailDatabase>(built.detailPath, { readOnly: true })

		const detailRows = await detailDB
			.selectFrom("address")
			.select(["source_record_id", "admin_code", "certified"])
			.orderBy("source_record_id")
			.execute()

		expect(detailRows).toEqual([
			{ source_record_id: "48004_x_1", admin_code: "48004", certified: 1 },
			{ source_record_id: "48004_x_2", admin_code: "48004", certified: 0 },
			{ source_record_id: "75101_a_1", admin_code: "75101", certified: 1 },
			{ source_record_id: "75101_a_2", admin_code: "75101", certified: 1 },
		])

		// Verify BANRegionDatabaseProvider discovers and opens keyed db/ban/address-points-fr/lookup.db.
		using provider = await BANRegionDatabaseProvider.create(dataRoot)
		const lookup = provider.for("FR").addressPoints

		expect(lookup).toBeDefined()

		const exactHit = await lookup!.find({
			street: "Avenue de la Liberté",
			number: "12 bis",
			postcode: "75001",
			locality: "Paris",
			bbox: null,
			includePositions: true,
		})

		expect(exactHit).toMatchObject({
			lat: 48.8612,
			lon: 2.3405,
			source: "ban:fr",
			certified: true,
		})

		// Historical BAN street alias resolves through lookup.db's street_alias_postcode table.
		const aliasHit = await lookup!.find({
			street: "Ancienne Rue Nationale",
			number: "10",
			postcode: "75001",
			locality: "Paris",
			bbox: null,
		})

		expect(aliasHit).toMatchObject({
			lat: 48.861,
			lon: 2.34,
			streetMatch: "canonical-alias",
			matchedStatus: "historical",
			currentStreet: "Avenue de la Liberté",
		})

		// Uncertified point projects certified: false when detail.db is read.
		const uncertifiedHit = await lookup!.find({
			street: "Route de Pomaret",
			number: "8",
			postcode: "48800",
			locality: "Altier",
			bbox: null,
			includePositions: true,
		})

		expect(uncertifiedHit).toMatchObject({
			lat: 44.4752,
			lon: 3.8405,
			certified: false,
		})
	})
})
