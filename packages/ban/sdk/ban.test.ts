// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The two interfaces the BAN ingest must hold: (1) the extract locates its columns BY name off the
 *   header (never by fixed position) and drops coordinate-less / streetless rows; (2) the provider
 *   is FR-only and keys with the FR street locale — never a silent fold with the wrong rules.
 *
 *   Build/probe street-key consistency is covered by `@mailwoman/osm`'s
 *   `street-locale.test.ts` (same normalizer).
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import type { PathBuilder } from "path-ts"
import { afterAll, expect, test } from "vitest"

import { cleanLieuDit, cleanStreetAlias, extractBANAddrPoints } from "#sdk/extract"
import { banExtractCountryFor, streetLocaleForBANCountry } from "#street-locale"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

const HEADER =
	"id;id_fantoir;numero;rep;nom_voie;code_postal;code_insee;nom_commune;code_insee_ancienne_commune;nom_ancienne_commune;x;y;lon;lat;type_position;alias;nom_ld;libelle_acheminement;nom_afnor;source_position;source_nom_voie;certification_commune;cad_parcelles"

/**
 * Build one BAN CSV data row with `nom_ld` set, all other fields fixed/valid.
 */
function lieuDitRow(id: string, nomLd: string, commune = "Altier"): string {
	return `${id};;6;;Route de Pomaret;48800;48004;${commune};;;766812;6375458;3.840026;44.474983;entrée;;${nomLd};;;;;1;`
}

async function fixtureCSV(rows: string[]): Promise<PathBuilder> {
	const dir = fixtures.use(await temporaryDirectory("ban-test-")).path
	const path = dir("adresses-48.csv")
	await writeLocalTextFile([HEADER, ...rows], path)

	return path
}

test("extract: yields the full tuple, folds rep to lower-case, skips coordinate-less rows", async () => {
	const path = await fixtureCSV([
		"48004_x_1;;6;;Route de Pomaret;48800;48004;Altier;;;766812;6375458;3.840026;44.474983;entrée;;;;;;;1;",
		"48005_x_2;;8;BIS;route de Laval;48310;48005;Albaret-le-Comtal;;;0;0;3.127407;44.877158;entrée;;;;;;;1;",
		"48006_x_3;;9;;Rue Sans Coord;48000;48006;Mende;;;;;;;entrée;;;;;;;1;", // empty lon/lat → skipped
	])

	const recs = []

	for await (const r of extractBANAddrPoints(path)) {
		recs.push(r)
	}

	expect(recs).toHaveLength(2)

	expect(recs[0]).toMatchObject({
		numero: "6",
		rep: null,
		street: "Route de Pomaret",
		postcode: "48800",
		city: "Altier",
		lieuDit: null, // empty nom_ld cell
	})

	expect(recs[0]!.lat).toBeCloseTo(44.474983)
	expect(recs[1]).toMatchObject({ numero: "8", rep: "bis" }) // uppercase BIS folded
})

test("provider: FR-only, keys with the FR street locale, throws otherwise", () => {
	expect(streetLocaleForBANCountry("FR")).toBe("fr")
	expect(() => streetLocaleForBANCountry("de")).toThrow(/BAN_EXTRACT_COUNTRIES/)
})

test("banExtractCountryFor: routes FR and the five French overseas DOMs to the shared fr extract", () => {
	for (const code of ["fr", "FR", "gp", "GP", "mq", "gf", "re", "RE", "yt"]) {
		expect(banExtractCountryFor(code)).toBe("fr")
	}

	for (const code of ["de", "us", "gb", "nc", "pf"]) {
		expect(banExtractCountryFor(code)).toBeNull()
	}
})

// These cases cover nom_ld (lieu-dit) records from the French survey.

test("cleanLieuDit: passes through a clean, distinct lieu-dit name", () => {
	expect(cleanLieuDit("Le Bourg", "Altier")).toBe("Le Bourg")
	expect(cleanLieuDit("La Varenne Saint-Hilaire", "Saint-Maur-des-Fossés")).toBe("La Varenne Saint-Hilaire")
})

test("cleanLieuDit: null/empty/whitespace-only input", () => {
	expect(cleanLieuDit(null, "Altier")).toBeNull()
	expect(cleanLieuDit("", "Altier")).toBeNull()
	expect(cleanLieuDit("   ", "Altier")).toBeNull()
})

test("cleanLieuDit: drops the literal header-leak value", () => {
	expect(cleanLieuDit("lieudit_complement_nom", "Altier")).toBeNull()
})

test("cleanLieuDit: drops placeholder sentinels (_1, _23, …)", () => {
	expect(cleanLieuDit("_1", "Altier")).toBeNull()
	expect(cleanLieuDit("_23", "Altier")).toBeNull()
})

test("cleanLieuDit: drops the 'ancienne commune :' prefix bucket (deferred, not raw-labeled)", () => {
	expect(cleanLieuDit("ancienne commune : Yvias", "Altier")).toBeNull()
	expect(cleanLieuDit("Ancienne Commune: Yvias", "Altier")).toBeNull() // case/space-insensitive
})

test("cleanLieuDit: drops an exact (case-insensitive) duplicate of the commune", () => {
	expect(cleanLieuDit("Arles", "Arles")).toBeNull()
	expect(cleanLieuDit("ARLES", "Arles")).toBeNull()
	expect(cleanLieuDit("Arles", null)).toBe("Arles") // no commune to compare against — passes through
})

test("extract: surfaces a clean lieuDit and filters junk end-to-end", async () => {
	const path = await fixtureCSV([
		lieuDitRow("1", "Le Bourg"),
		lieuDitRow("2", "lieudit_complement_nom"), // header-leak
		lieuDitRow("3", "_1"), // placeholder
		lieuDitRow("4", "Altier", "Altier"), // exact dup of commune
		lieuDitRow("5", "ancienne commune : Yvias"), // deferred prefix bucket
	])

	const recs = []

	for await (const r of extractBANAddrPoints(path)) {
		recs.push(r)
	}

	expect(recs).toHaveLength(5)
	expect(recs.map((r) => r.lieuDit)).toEqual(["Le Bourg", null, null, null, null])
})

test("cleanStreetAlias: trims distinct aliases and drops blank or identical street names", () => {
	expect(cleanStreetAlias(" Ancienne Rue Nationale ", "Avenue de la Liberté")).toBe("Ancienne Rue Nationale")
	expect(cleanStreetAlias(null, "Avenue de la Liberté")).toBeNull()
	expect(cleanStreetAlias("   ", "Avenue de la Liberté")).toBeNull()
	expect(cleanStreetAlias("avenue de la liberte", "Avenue de la Liberté")).toBeNull()
})

test("extract: reads optional alias column and tolerates headers that omit alias", async () => {
	const withAlias = await fixtureCSV([
		"75101_a_1;;10;;Avenue de la Liberté;75001;75101;Paris 1er Arrondissement;;;0;0;2.34;48.86;entrée;Ancienne Rue Nationale;;PARIS;AVENUE DE LA LIBERTE;commune;commune;1;",
		"75101_a_2;;12;;Avenue de la Liberté;75001;75101;Paris 1er Arrondissement;;;0;0;2.341;48.861;entrée;avenue de la liberte;;PARIS;AVENUE DE LA LIBERTE;commune;commune;1;",
	])

	const aliased = await Array.fromAsync(extractBANAddrPoints(withAlias))

	expect(aliased.map((r) => r.alias)).toEqual(["Ancienne Rue Nationale", null])

	const dir = fixtures.use(await temporaryDirectory("ban-no-alias-")).path
	const noAliasPath = dir("adresses-legacy.csv")

	const headerWithoutAlias = HEADER.split(";")
		.filter((col) => col !== "alias")
		.join(";")

	await writeLocalTextFile(
		[
			headerWithoutAlias,
			"48004_x_1;;6;;Route de Pomaret;48800;48004;Altier;;;766812;6375458;3.840026;44.474983;entrée;;;;;;1;",
		],
		noAliasPath
	)

	const legacyRecs = await Array.fromAsync(extractBANAddrPoints(noAliasPath))

	expect(legacyRecs).toHaveLength(1)
	expect(legacyRecs[0]!.alias).toBeNull()
})
