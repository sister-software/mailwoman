// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Every reader on the active selection, compared with its conventional path on fixed bytes, and the
 *   overlapping-national, multi-country and FST artifact-set fixtures opened through the catalog.
 *
 *   The readers compared: BAN, POI, national Overture, the four overlays, the OpenStreetMap extract provider,
 *   the Nominatim and Photon rooftop providers, the WOF extract set, the autocomplete FST, and the gazetteer
 *   and street-morphology FSTs a parse reads.
 *
 *   The same database bytes sit at the conventional path under one data root and in an installed, selected
 *   artifact under another. Every query answers the same under both, so the difference list is empty. Two
 *   French address-point sources in one entry answer from the first readable one, and the second answers only
 *   when the first is absent. One OpenStreetMap artifact scoped to four countries is selected for each of them.
 */

import {
	artifactSetID,
	ArtifactFormat,
	BuildRecipeName,
	LayerFreshnessPolicy,
	type SelectionEntry,
	ServingRole,
} from "@mailwoman/core/layers"
import { LayerTier } from "@mailwoman/license/publication"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import {
	copyFileTo,
	makeDirectories,
	removePath,
	removePathIfPresent,
	writeLocalBuffer,
} from "@mailwoman/platform-node/fs/writers"
import { WOFReverseGeocoder } from "@mailwoman/resolver-wof-sqlite"
import { buildAddressLayer } from "@mailwoman/resolver-wof-sqlite/address/keys/build"
import { openAddressLayerLookup } from "@mailwoman/resolver-wof-sqlite/address/keys/open"
import { AddressNameForm } from "@mailwoman/resolver-wof-sqlite/address/record"
import { deserializeFST, serializeFST } from "@mailwoman/resolver-wof-sqlite/fst"
import { buildPlaceSearchFTS } from "@mailwoman/resolver-wof-sqlite/fts"
import { loadStreetMorphologyFST } from "@mailwoman/resolver-wof-sqlite/labels/street"
import { streetLocaleForCountry } from "@mailwoman/resolver-wof-sqlite/labels/street/locale"
import {
	canonicalizeRouteKey,
	normalizeLocalityForKey,
	normalizeStreetForKeyLocale,
} from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import type { WOFDatabase } from "@mailwoman/resolver-wof-sqlite/schema"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { ServiceRegistry } from "async-init"
import type { PathBuilder, PathBuilderLike } from "path-ts"
import { afterAll, beforeAll, describe, expect, it } from "vitest"

import { resolveFSTPath, runAutocomplete } from "#autocomplete/core"
import { activateInstallation, LayerCatalog, replaceActiveSelection } from "#data/catalog"
import { existingWOFDatabasePaths } from "#engine/resolver-backend"
import { openBANRegionDatabases } from "#geocode/layers/ban"
import { gazetteerFSTScope, selectedParsePriorArtifacts } from "#geocode/layers/fst"
import { nationalAddressLayerPath, OvertureNationalDatabaseProvider } from "#geocode/layers/national-overture"
import { openOSMRegionDatabases } from "#geocode/layers/osm"
import { layerDatabasePath, layerDatabases, resolveLayerDatabasePath } from "#geocode/layers/paths"
import { createGeocodeSessionOptions } from "#geocode/options"
import { GenerationServices, registerGenerationServices } from "#geocode/session/services"
import { nationalRegistersLayer, NationalRegistersLayerService, osmLayer } from "#services/entry/node"
import { installFixtureArtifact } from "#test-kit/fixture-registry"
import { buildFixtureFST, FIXTURE_FST_PLACES } from "#test-kit/fst-fixture"

/**
 * Writes a keyed address-point `lookup.db` with one point per row.
 * Each street is keyed under the street locale of `country`.
 */
async function writePoints(
	path: PathBuilder,
	country: string,
	source: string,
	rows: ReadonlyArray<{ street: string; number: string; postcode: string; locality: string; lat: number; lon: number }>
): Promise<void> {
	const locale = streetLocaleForCountry(country)
	const detailPath = `${path.toString()}.detail.db`

	try {
		await buildAddressLayer({
			records: (async function* () {
				for (let index = 0; index < rows.length; index++) {
					const row = rows[index]!
					const streetKey = normalizeStreetForKeyLocale(row.street, locale)

					yield {
						source,
						sourceRecordID: `${country}-${index}`,
						country: country.toUpperCase(),
						subdivision: null,
						number: row.number,
						unit: null,
						streetRaw: row.street,
						streetKey,
						routeKey: canonicalizeRouteKey(streetKey),
						postcode: row.postcode,
						names: [
							{
								level: "locality",
								form: AddressNameForm.Written,
								value: row.locality,
								key: normalizeLocalityForKey(row.locality),
							},
						],
						adminCode: null,
						lat: row.lat,
						lon: row.lon,
						placement: null,
						authority: null,
					}
				}
			})(),
			sources: new Map([[source, { license: "CC0-1.0", authority: null }]]),
			manifest: {
				name: `fixture-${country}`,
				version: "r1",
				tier: LayerTier.Shipped,
				license: "CC0-1.0",
				attribution: null,
				source,
				sourceVintage: "r1",
				buildCmd: "vitest",
				buildSHA: "0000000",
				freshnessPolicy: LayerFreshnessPolicy.Sealed,
				createdAt: "2026-12-21T00:00:00Z",
			},
			lookupPath: path,
			detailPath,
		})
	} finally {
		await removePathIfPresent(detailPath)
	}
}

const FR_ROWS = [
	{ street: "Rue de Rivoli", number: "2", postcode: "75001", locality: "Paris", lat: 48.8566, lon: 2.3522 },
	{ street: "Rue de Rivoli", number: "10", postcode: "75004", locality: "Paris", lat: 48.8558, lon: 2.3581 },
	{ street: "Avenue de la République", number: "40", postcode: "75011", locality: "Paris", lat: 48.8656, lon: 2.378 },
]

/**
 * Queries that hit, miss by number, miss by postcode, and scope by locality instead of postcode.
 */
const FR_QUERIES = [
	{ street: "Rue de Rivoli", number: "2", postcode: "75001", bbox: null },
	{ street: "Rue de Rivoli", number: "10", postcode: "75004", bbox: null },
	{ street: "Rue de Rivoli", number: "4", postcode: "75001", bbox: null },
	{ street: "Rue de Rivoli", number: "2", postcode: "75002", bbox: null },
	{ street: "Avenue de la République", number: "40", postcode: "75011", bbox: null },
	{ street: "Avenue de la Republique", number: "40", postcode: "75011", bbox: null },
	{ street: "Rue de Rivoli", number: "2", locality: "Paris", bbox: null },
	{ street: "Rue Inconnue", number: "1", postcode: "75001", bbox: null },
]

let scratch: TemporaryDirectory
let banBytes: Buffer

beforeAll(async () => {
	scratch = await temporaryDirectory("mw-selection-parity-")
	await makeDirectories(scratch.path("fixtures"))
	await writePoints(scratch.path("fixtures", "ban-fr.db"), "fr", "ban:fr", FR_ROWS)
	banBytes = await readLocalBuffer(scratch.path("fixtures", "ban-fr.db"))
})

afterAll(async () => {
	await scratch[Symbol.asyncDispose]()
})

const FR_SCOPE = { countries: ["FR"], subdivisions: null }
const FR_ENTRY = { country: "FR", subdivision: null }

describe("BAN on the active selection, against its conventional path on the same bytes", () => {
	it("answers every query identically, so the difference list is empty", async () => {
		const legacy = scratch.path("legacy")
		const selected = scratch.path("selected")

		await copyFileTo(scratch.path("fixtures", "ban-fr.db"), legacy("db", "ban", "address-points-fr", "lookup.db"))

		const installed = await installFixtureArtifact(selected, ServingRole.AddressPoints, "lookup.db", banBytes, {
			scope: FR_SCOPE,
			entryScope: FR_ENTRY,
			locale: "fr",
		})

		await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

		using before = await openBANRegionDatabases(legacy)
		using after = await openBANRegionDatabases(selected)

		const differences = (
			await Promise.all(
				FR_QUERIES.map(async (query) => {
					const was = (await before.for("fr").addressPoints?.find(query)) ?? null
					const now = (await after.for("fr").addressPoints?.find(query)) ?? null

					return stringifyJSON(was) === stringifyJSON(now) ? [] : [{ query, was, now }]
				})
			)
		).flat()

		const answered = (await Promise.all(FR_QUERIES.map((query) => after.for("fr").addressPoints?.find(query)))).filter(
			(hit) => hit != null
		)

		expect(differences).toEqual([])
		// The comparison covers hits as well as misses.
		expect(answered.length).toBeGreaterThan(0)
		expect(answered.length).toBeLessThan(FR_QUERIES.length)
	})
})

describe("POI on the active selection", () => {
	it("opens the selected POI database, with the same bytes as the conventional one", async () => {
		const legacy = scratch.path("poi-legacy")
		const selected = scratch.path("poi-selected")
		const conventional = layerDatabasePath(legacy, "poi")

		await copyFileTo(scratch.path("fixtures", "ban-fr.db"), conventional)

		const installed = await installFixtureArtifact(selected, ServingRole.POI, "poi.db", banBytes)

		await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

		await expect(resolveLayerDatabasePath(legacy, "poi")).resolves.toBe(conventional)
		await expect(resolveLayerDatabasePath(selected, "poi")).resolves.toBe(installed.path)
		await expect(sha256File(installed.path)).resolves.toBe(await sha256File(conventional))
	})
})

describe("overlapping national sources", () => {
	it("answers from the first readable source, and from the second only when the first is absent", async () => {
		const root = scratch.path("overlap")

		await writePoints(scratch.path("fixtures", "osm-fr.db"), "fr", "openstreetmap:fr", [
			{ street: "Rue de Rivoli", number: "2", postcode: "75001", locality: "Paris", lat: 48.85661, lon: 2.35221 },
		])

		const options = { scope: FR_SCOPE, entryScope: FR_ENTRY, locale: "fr" }
		const ban = await installFixtureArtifact(root, ServingRole.AddressPoints, "address-points-fr.db", banBytes, options)

		const osm = await installFixtureArtifact(
			root,
			ServingRole.AddressPoints,
			"address-points-fr-osm.db",
			await readLocalBuffer(scratch.path("fixtures", "osm-fr.db")),
			options
		)

		const entry: SelectionEntry = {
			role: ServingRole.AddressPoints,
			scope: FR_ENTRY,
			order: [...ban.entry.order, ...osm.entry.order],
		}

		await replaceActiveSelection(root, { basedOn: null, set: [entry] })

		const catalog = await LayerCatalog.read(root)

		expect((await catalog.resolve(ServingRole.AddressPoints, FR_ENTRY)).map((source) => source.path)).toEqual([
			ban.path,
			osm.path,
		])

		{
			using provider = await openBANRegionDatabases(root)

			expect(await provider.for("fr").addressPoints?.find(FR_QUERIES[0]!)).toMatchObject({ source: "ban:fr" })
			// A miss in the first source is its answer.
			// The second isn't consulted.
			expect((await provider.for("fr").addressPoints?.find(FR_QUERIES[2]!)) ?? null).toBeNull()
		}

		await removePath(resolveDirectory(ban.path))

		using fallback = await openBANRegionDatabases(root)

		expect(await fallback.for("fr").addressPoints?.find(FR_QUERIES[0]!)).toMatchObject({ source: "openstreetmap:fr" })
	})
})

describe("a multi-country source", () => {
	it("selects one artifact scoped to four countries for each of them, and the reader opens it for each", async () => {
		const root = scratch.path("dach")
		const countries = ["AT", "CH", "DE", "LI"]

		await writePoints(scratch.path("fixtures", "osm-dach.db"), "de", "openstreetmap:dach", [
			{ street: "Unter den Linden", number: "77", postcode: "10117", locality: "Berlin", lat: 52.5163, lon: 13.3807 },
			{ street: "Stephansplatz", number: "1", postcode: "1010", locality: "Wien", lat: 48.2085, lon: 16.3731 },
		])

		const installed = await installFixtureArtifact(
			root,
			ServingRole.AddressPoints,
			"address-points-dach.db",
			await readLocalBuffer(scratch.path("fixtures", "osm-dach.db")),
			{ scope: { countries, subdivisions: null }, locale: "de" }
		)

		await replaceActiveSelection(root, {
			basedOn: null,
			set: countries.map((country) => ({
				role: ServingRole.AddressPoints,
				scope: { country, subdivision: null },
				order: installed.entry.order,
			})),
		})

		const catalog = await LayerCatalog.read(root)

		for (const country of countries) {
			await expect(catalog.firstPath(ServingRole.AddressPoints, { country, subdivision: null })).resolves.toBe(
				installed.path
			)
		}

		using lookup = openAddressLayerLookup(installed.path, "DE")

		expect(
			await lookup.find({ street: "Unter den Linden", number: "77", postcode: "10117", bbox: null })
		).toMatchObject({
			lat: 52.5163,
		})

		expect(await lookup.find({ street: "Stephansplatz", number: "1", postcode: "1010", bbox: null })).toMatchObject({
			lat: 48.2085,
		})
	})

	it("activates a four-country artifact under its own countries only, as data activate writes it", async () => {
		const root = scratch.path("dach-activate")
		const countries = ["AT", "CH", "DE", "LI"]

		const installed = await installFixtureArtifact(
			root,
			ServingRole.AddressPoints,
			"address-points-dach.db",
			banBytes,
			{
				scope: { countries, subdivisions: null },
				locale: "de",
			}
		)

		const selection = await activateInstallation(root, installed.installationID)

		expect(selection.entries.map((entry) => entry.scope)).toEqual(
			countries.map((country) => ({ country, subdivision: null }))
		)

		const catalog = await LayerCatalog.read(root)

		await expect(catalog.firstPath(ServingRole.AddressPoints, { country: "DE", subdivision: null })).resolves.toBe(
			installed.path
		)

		// An unscoped entry would answer every country's lookup, France's included.
		await expect(catalog.firstPath(ServingRole.AddressPoints, { country: "FR", subdivision: null })).resolves.toBeNull()
	})
})

describe("a non-SQLite artifact set", () => {
	it("installs an FST and its pair index as one set and resolves both, in order, for the street-morphology role", async () => {
		const root = scratch.path("fst")

		const fst = await installFixtureArtifact(
			root,
			ServingRole.StreetMorphology,
			"fst-street-morphology.bin",
			"fst bytes",
			{
				format: ArtifactFormat.FST,
			}
		)

		const pairs = await installFixtureArtifact(root, ServingRole.StreetMorphology, "pairs.pix1", "pix1 bytes", {
			format: ArtifactFormat.PairIndex,
		})

		const members = [fst, pairs].map((member) => ({
			artifactID: member.entry.order[0]!.artifactID,
			role: ServingRole.StreetMorphology,
			schemaVersion: 1,
		}))

		expect(artifactSetID(members)).toBe(artifactSetID(members.toReversed()))

		await replaceActiveSelection(root, {
			basedOn: null,
			set: [{ ...fst.entry, order: [...fst.entry.order, ...pairs.entry.order] }],
		})

		const resolved = await (await LayerCatalog.read(root)).resolve(ServingRole.StreetMorphology, fst.entry.scope)

		expect(resolved.map((source) => [source.path, source.manifest.format])).toEqual([
			[fst.path, ArtifactFormat.FST],
			[pairs.path, ArtifactFormat.PairIndex],
		])
	})
})

describe("national Overture on the active selection, against its conventional path on the same bytes", () => {
	it("answers every query identically, so the difference list is empty", async () => {
		const legacy = scratch.path("overture-legacy")
		const selected = scratch.path("overture-selected")

		const rows = [
			{ street: "Via del Corso", number: "1", postcode: "00186", locality: "Roma", lat: 41.9009, lon: 12.4783 },
			{ street: "Via Roma", number: "10", postcode: "10121", locality: "Torino", lat: 45.0677, lon: 7.6825 },
		]

		await writePoints(scratch.path("fixtures", "overture-it.db"), "it", "overture:it", rows)

		const bytes = await readLocalBuffer(scratch.path("fixtures", "overture-it.db"))

		await copyFileTo(scratch.path("fixtures", "overture-it.db"), nationalAddressLayerPath(legacy, "it"))

		const installed = await installFixtureArtifact(selected, ServingRole.AddressPoints, "lookup.db", bytes, {
			scope: { countries: ["IT"], subdivisions: null },
			entryScope: { country: "IT", subdivision: null },
			locale: "it",
		})

		await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

		using before = await OvertureNationalDatabaseProvider.create(legacy)
		using after = await OvertureNationalDatabaseProvider.create(selected)

		const queries = [
			{ street: "Via del Corso", number: "1", postcode: "00186", bbox: null },
			{ street: "Via del Corso", number: "3", postcode: "00186", bbox: null },
			{ street: "Via Roma", number: "10", postcode: "10121", bbox: null },
			{ street: "Via Roma", number: "10", postcode: "00100", bbox: null },
			{ street: "Via Roma", number: "10", locality: "Torino", bbox: null },
		]

		const differences = (
			await Promise.all(
				queries.map(async (query) => {
					const was = (await before.for("it").addressPoints?.find(query)) ?? null
					const now = (await after.for("it").addressPoints?.find(query)) ?? null

					return stringifyJSON(was) === stringifyJSON(now) ? [] : [{ query, was, now }]
				})
			)
		).flat()

		expect(differences).toEqual([])

		const matched = (await Promise.all(queries.map((query) => after.for("it").addressPoints?.find(query)))).filter(
			(hit) => hit != null
		)

		expect(matched.length).toBeGreaterThan(0)
	})
})

describe("each overlay on its own role", () => {
	it.each(["flood", "soil", "coastal", "zoning"] as const)(
		"opens the selected %s database, with the same bytes as the conventional one",
		async (id) => {
			const legacy = scratch.path(`${id}-legacy`)
			const selected = scratch.path(`${id}-selected`)
			const conventional = layerDatabasePath(legacy, id)
			const bytes = Buffer.from(`${id} overlay fixture`)

			await makeDirectories(resolveDirectory(conventional))
			await writeLocalBuffer(bytes, conventional)

			const role = {
				flood: ServingRole.FloodOverlay,
				soil: ServingRole.SoilOverlay,
				coastal: ServingRole.CoastalErosionOverlay,
				zoning: ServingRole.ZoningOverlay,
			}[id]

			const installed = await installFixtureArtifact(selected, role, `${id}.db`, bytes, {
				scope: { countries: [], subdivisions: null },
				entryScope: { country: null, subdivision: null },
			})

			await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

			await expect(resolveLayerDatabasePath(legacy, id)).resolves.toBe(conventional)
			await expect(resolveLayerDatabasePath(selected, id)).resolves.toBe(installed.path)
			await expect(sha256File(installed.path)).resolves.toBe(await sha256File(conventional))

			// The doctor lists the path the session reads.
			expect((await layerDatabases(selected)).find((layer) => layer.id === id)?.path).toBe(installed.path)
		}
	)
})

/**
 * The difference list of two arms over the same queries: every query whose answers serialize differently.
 */
/**
 * Open the BAN and OpenStreetMap layers under `root` as the Photon and Nominatim servers'
 * sessions open them: through the two layer contributions, on one generation scope,
 * so both read one snapshot of the selection.
 *
 * The scope defines every other service and builds none of them.
 */
async function openRooftopLayers(root: PathBuilderLike) {
	const registry = new ServiceRegistry()

	registerGenerationServices(registry, createGeocodeSessionOptions({ dataRoot: root }), [
		nationalRegistersLayer,
		osmLayer,
	])

	try {
		const selection = await registry.resolve(GenerationServices.selection)

		return {
			generation: selection.catalog.generation,
			national: await registry.resolve(NationalRegistersLayerService),
			osm: await registry.resolve(GenerationServices.osm),
			[Symbol.asyncDispose]: () => registry[Symbol.asyncDispose](),
		}
	} catch (error) {
		await registry[Symbol.asyncDispose]()

		throw error
	}
}

async function differencesOf<Q, A>(
	queries: readonly Q[],
	before: (query: Q) => A | Promise<A>,
	after: (query: Q) => A | Promise<A>
) {
	return (
		await Promise.all(
			queries.map(async (query) => {
				const was = (await before(query)) ?? null
				const now = (await after(query)) ?? null

				return stringifyJSON(was) === stringifyJSON(now) ? [] : [{ query, was, now }]
			})
		)
	).flat()
}

const DE_ROWS = [
	{ street: "Unter den Linden", number: "77", postcode: "10117", locality: "Mitte", lat: 52.5163, lon: 13.3807 },
	{ street: "Friedrichstraße", number: "43", postcode: "10117", locality: "Mitte", lat: 52.5076, lon: 13.3904 },
]

const DE_QUERIES = [
	{ street: "Unter den Linden", number: "77", postcode: "10117", bbox: null },
	{ street: "Unter den Linden", number: "79", postcode: "10117", bbox: null },
	{ street: "Friedrichstr.", number: "43", postcode: "10117", bbox: null },
	{ street: "Friedrichstraße", number: "43", locality: "Mitte", bbox: null },
	{ street: "Friedrichstraße", number: "43", postcode: "80331", bbox: null },
]

const OSM_DE_SCOPE = {
	scope: { countries: ["DE"], subdivisions: null },
	entryScope: { country: "DE", subdivision: null },
	locale: "de",
	recipe: BuildRecipeName.OSMAddressPoints,
}

describe("the OpenStreetMap extract provider on the active selection, against its conventional path", () => {
	it("answers every query identically on the same bytes, so the difference list is empty", async () => {
		const legacy = scratch.path("osm-legacy")
		const selected = scratch.path("osm-selected")

		await writePoints(scratch.path("fixtures", "osm-de.db"), "de", "openstreetmap:de", DE_ROWS)
		await copyFileTo(scratch.path("fixtures", "osm-de.db"), legacy("db", "osm", "address", "de", "lookup.db"))

		const installed = await installFixtureArtifact(
			selected,
			ServingRole.AddressPoints,
			"lookup.db",
			await readLocalBuffer(scratch.path("fixtures", "osm-de.db")),
			OSM_DE_SCOPE
		)

		await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

		using before = (await openOSMRegionDatabases(legacy))!
		using after = (await openOSMRegionDatabases(selected))!

		const differences = await differencesOf(
			DE_QUERIES,
			(query) => before.for("de").addressPoints?.find(query),
			(query) => after.for("de").addressPoints?.find(query)
		)

		expect(differences).toEqual([])

		const matched = (await Promise.all(DE_QUERIES.map((query) => after.for("de").addressPoints?.find(query)))).filter(
			(hit) => hit != null
		)

		expect(matched).toHaveLength(3)
		// A country omitted from the selection uses its conventional path.
		// That path has no file here.
		expect(after.for("nl")).toEqual({})
	})

	it("reads an OpenStreetMap build only in the OpenStreetMap tier when one entry lists it after BAN", async () => {
		const root = scratch.path("osm-after-ban")

		await writePoints(scratch.path("fixtures", "osm-fr-built.db"), "fr", "openstreetmap:fr", [
			{ street: "Rue de Rivoli", number: "4", postcode: "75001", locality: "Paris", lat: 48.857, lon: 2.351 },
		])

		const options = { scope: FR_SCOPE, entryScope: FR_ENTRY, locale: "fr" }
		const ban = await installFixtureArtifact(root, ServingRole.AddressPoints, "address-points-fr.db", banBytes, options)

		const osm = await installFixtureArtifact(
			root,
			ServingRole.AddressPoints,
			"address-points-fr-osm.db",
			await readLocalBuffer(scratch.path("fixtures", "osm-fr-built.db")),
			{ ...options, recipe: BuildRecipeName.OSMAddressPoints }
		)

		await replaceActiveSelection(root, {
			basedOn: null,
			set: [{ role: ServingRole.AddressPoints, scope: FR_ENTRY, order: [...ban.entry.order, ...osm.entry.order] }],
		})

		{
			await using providers = await openRooftopLayers(root)

			// The national tier reads BAN, and a miss there stays its answer.
			expect(await providers.national.for("fr").addressPoints?.find(FR_QUERIES[0]!)).toMatchObject({ source: "ban:fr" })
			expect((await providers.national.for("fr").addressPoints?.find(FR_QUERIES[2]!)) ?? null).toBeNull()

			// The OpenStreetMap tier reads the build, as it read its own file beside BAN's before the selection.
			expect(await providers.osm?.for("fr").addressPoints?.find(FR_QUERIES[2]!)).toMatchObject({
				source: "openstreetmap:fr",
			})
		}

		await removePath(resolveDirectory(ban.path))

		// The national tier cannot read a source after the selected BAN artifact is removed.
		// Its conventional path would return a layer outside the selection,
		// so opening the layers refuses and names BAN's file.
		await expect(openRooftopLayers(root)).rejects.toThrow(ban.path)
	})
})

describe("the BAN and OpenStreetMap layers of one generation scope, against their conventional paths", () => {
	it("answer every BAN and OpenStreetMap query identically on the same bytes", async () => {
		const legacy = scratch.path("serving-legacy")
		const selected = scratch.path("serving-selected")
		const osmBytes = await readLocalBuffer(scratch.path("fixtures", "osm-de.db"))

		await copyFileTo(scratch.path("fixtures", "ban-fr.db"), legacy("db", "ban", "address-points-fr", "lookup.db"))
		await copyFileTo(scratch.path("fixtures", "osm-de.db"), legacy("db", "osm", "address", "de", "lookup.db"))

		const ban = await installFixtureArtifact(selected, ServingRole.AddressPoints, "lookup.db", banBytes, {
			scope: FR_SCOPE,
			entryScope: FR_ENTRY,
			locale: "fr",
		})

		const osm = await installFixtureArtifact(selected, ServingRole.AddressPoints, "lookup.db", osmBytes, OSM_DE_SCOPE)

		await replaceActiveSelection(selected, { basedOn: null, set: [ban.entry, osm.entry] })

		await using before = await openRooftopLayers(legacy)
		await using after = await openRooftopLayers(selected)

		expect(before.generation).toBeNull()
		expect(after.generation).toBe(1)

		const banDifferences = await differencesOf(
			FR_QUERIES,
			(query) => before.national.for("fr").addressPoints?.find(query),
			(query) => after.national.for("fr").addressPoints?.find(query)
		)

		const osmDifferences = await differencesOf(
			DE_QUERIES,
			(query) => before.osm?.for("de").addressPoints?.find(query),
			(query) => after.osm?.for("de").addressPoints?.find(query)
		)

		expect({ ban: banDifferences, osm: osmDifferences }).toEqual({ ban: [], osm: [] })
	})
})

/**
 * Write a WOF FTS extract with the given `spr` rows.
 */
function writeWOFExtract(path: PathBuilder, rows: string): void {
	using db = new DatabaseClient<WOFDatabase>(path)

	db.exec(`
		CREATE TABLE spr (
			id INTEGER PRIMARY KEY, parent_id INTEGER, name TEXT, placetype TEXT, country TEXT,
			latitude REAL, longitude REAL,
			min_latitude REAL, max_latitude REAL, min_longitude REAL, max_longitude REAL,
			is_current INTEGER, is_deprecated INTEGER
		);
		CREATE TABLE names (rowid INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER, language TEXT, name TEXT);
		CREATE TABLE ancestors (rowid INTEGER PRIMARY KEY AUTOINCREMENT, id INTEGER, ancestor_id INTEGER, ancestor_placetype TEXT);
		${rows}
	`)

	buildPlaceSearchFTS(db)
}

describe("the WOF extract set on the active selection, against the conventional set", () => {
	it("attaches the same files in the same order and answers every query identically", async () => {
		const legacy = scratch.path("wof-legacy")
		const selected = scratch.path("wof-selected")
		const [adminName, postcodeName] = ["admin-global-priority.db", "postalcode-us.db"]

		writeWOFExtract(
			scratch.path("fixtures", adminName),
			`INSERT INTO spr VALUES (101, NULL, 'Springfield', 'locality', 'US', 39.80, -89.65, 39.75, 39.85, -89.70, -89.60, -1, 0);
			 INSERT INTO spr VALUES (103, NULL, 'Paris', 'locality', 'FR', 48.85, 2.34, 48.81, 48.90, 2.22, 2.46, -1, 0);`
		)

		writeWOFExtract(
			scratch.path("fixtures", postcodeName),
			`INSERT INTO spr VALUES (201, 101, '62701', 'postalcode', 'US', 39.80, -89.65, 39.78, 39.82, -89.67, -89.63, 1, 0);`
		)

		const set: SelectionEntry[] = []

		for (const name of [adminName, postcodeName]) {
			await copyFileTo(scratch.path("fixtures", name), wofDatabaseRoot(legacy)(name))

			const installed = await installFixtureArtifact(
				selected,
				ServingRole.WOFExtract,
				name,
				await readLocalBuffer(scratch.path("fixtures", name)),
				{ scope: { countries: [], subdivisions: null }, entryScope: { country: null, subdivision: null } }
			)

			set.push(installed.entry)
		}

		await replaceActiveSelection(selected, {
			basedOn: null,
			set: [{ ...set[0]!, order: set.flatMap((entry) => entry.order) }],
		})

		const legacyPaths = await existingWOFDatabasePaths(null, legacy)
		const selectedPaths = await existingWOFDatabasePaths(null, selected)

		// The lookup labels each attached schema after its file, so an installed extract keeps its file name.
		expect(selectedPaths.map((path) => path.split("/").at(-1))).toEqual([adminName, postcodeName])

		await expect(Promise.all(selectedPaths.map((path) => sha256File(path)))).resolves.toEqual(
			await Promise.all(legacyPaths.map((path) => sha256File(path)))
		)

		using before = new WOFReverseGeocoder({ adminDBPath: legacyPaths[0]! })
		using after = new WOFReverseGeocoder({ adminDBPath: selectedPaths[0]! })

		const queries = [
			[39.8, -89.65],
			[48.85, 2.34],
			[0, 0],
		] as const

		const answers = async (geocoder: WOFReverseGeocoder) =>
			Promise.all(
				queries.map(async ([lat, lon]) => (await geocoder.reverseGeocode(lat, lon)).hierarchy.map((place) => place.id))
			)

		const was = await answers(before)
		const now = await answers(after)

		expect(
			await differencesOf(
				[...queries.keys()],
				(index) => was[index],
				(index) => now[index]
			)
		).toEqual([])

		expect(now.filter((ids) => ids.length)).toHaveLength(2)
	})
})

describe("the FSTs on the active selection, against the files beside the weights and under the data root", () => {
	it("autocompletes every prefix identically from the selected gazetteer FST", async () => {
		const legacy = scratch.path("fst-legacy")
		const selected = scratch.path("fst-selected")
		const bytes = serializeFST(buildFixtureFST(FIXTURE_FST_PLACES))

		await makeDirectories(wofDatabaseRoot(legacy)("fst-per-locale"))
		await writeLocalBuffer(bytes, wofDatabaseRoot(legacy)("fst-per-locale", "fst-en-us.bin"))

		const installed = await installFixtureArtifact(selected, ServingRole.GazetteerFST, "fst-en-us.bin", bytes, {
			format: ArtifactFormat.FST,
			scope: { countries: ["US"], subdivisions: null },
			entryScope: gazetteerFSTScope("en-US"),
		})

		await replaceActiveSelection(selected, { basedOn: null, set: [installed.entry] })

		const legacyPath = await resolveFSTPath(undefined, legacy)
		const selectedPath = await resolveFSTPath(undefined, selected)

		expect(selectedPath).toBe(installed.path)

		const prefixes = ["new", "new y", "san", "san j", "united", "x"]

		const run = (fstPath: PathBuilderLike) =>
			Promise.all(prefixes.map((prefix) => runAutocomplete(prefix, { fstPath })))

		const was = await run(legacyPath)
		const now = await run(selectedPath)

		expect(
			await differencesOf(
				[...prefixes.keys()],
				(index) => was[index],
				(index) => now[index]
			)
		).toEqual([])

		expect(now.filter((entries) => entries.length)).toHaveLength(5)
	})

	it("reads the selected gazetteer and street-morphology FSTs in place of the weights' siblings", async () => {
		const selected = scratch.path("fst-priors-selected")
		const bytes = serializeFST(buildFixtureFST(FIXTURE_FST_PLACES))
		const weightsSibling = scratch.path("fixtures", "fst-en-us.bin").toString()

		await writeLocalBuffer(bytes, weightsSibling)

		const gazetteer = await installFixtureArtifact(selected, ServingRole.GazetteerFST, "fst-en-us.bin", bytes, {
			format: ArtifactFormat.FST,
			scope: { countries: ["US"], subdivisions: null },
			entryScope: gazetteerFSTScope("en-US"),
		})

		const morphology = await installFixtureArtifact(
			selected,
			ServingRole.StreetMorphology,
			"fst-street-morphology.bin",
			bytes,
			{
				format: ArtifactFormat.FST,
				scope: { countries: [], subdivisions: null },
				entryScope: { country: null, subdivision: null },
			}
		)

		await replaceActiveSelection(selected, { basedOn: null, set: [gazetteer.entry, morphology.entry] })

		const weights = { fstPath: weightsSibling, streetMorphologyPath: weightsSibling, postcodePrefixPaths: [] }
		const empty = scratch.path("fst-priors-empty")

		// No selection: the weights' own files, unchanged.
		await expect(selectedParsePriorArtifacts(weights, "en-US", empty)).resolves.toEqual(weights)

		const chosen = await selectedParsePriorArtifacts(weights, "en-US", selected)

		expect(chosen).toEqual({ ...weights, fstPath: gazetteer.path, streetMorphologyPath: morphology.path })
		// A locale of another country has no entry and keeps the weights' FST.
		expect((await selectedParsePriorArtifacts(weights, "en-GB", selected)).fstPath).toBe(weightsSibling)

		const tokens = [["new", "york"], ["new", "york", "city"], ["san", "jose"], ["paris"]]

		const walk = async (path: PathBuilderLike) => {
			const matcher = deserializeFST(await readLocalBuffer(path))

			return tokens.map((sequence) => matcher.walk(sequence))
		}

		const was = await walk(weightsSibling)
		const now = await walk(chosen.fstPath!)

		expect(
			await differencesOf(
				[...tokens.keys()],
				(index) => was[index],
				(index) => now[index]
			)
		).toEqual([])

		const morphologyWas = (await loadStreetMorphologyFST({ artifactPath: weightsSibling })).matcher
		const morphologyNow = (await loadStreetMorphologyFST({ artifactPath: chosen.streetMorphologyPath! })).matcher

		expect(
			await differencesOf(
				tokens,
				(sequence) => morphologyWas.walk(sequence),
				(sequence) => morphologyNow.walk(sequence)
			)
		).toEqual([])
	})
})

function resolveDirectory(path: string): string {
	return path.slice(0, path.lastIndexOf("/"))
}
