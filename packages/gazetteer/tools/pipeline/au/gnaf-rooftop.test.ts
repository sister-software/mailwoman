// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Verifies that `buildGNAFRooftopDatabase` stamps `LicenseRef-Open-GNAF-EULA-2016`, populates
 *   `street_scope_index`, and writes to `db/address-points/address-points-au.db` by default.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { LayerManifestState, probeLayerManifest, type layerschemadatabase } from "@mailwoman/core/layers"
import { GNAF_ATTRIBUTION, GNAF_LICENSE } from "@mailwoman/corpus/au/adapters/gnaf/source"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { afterAll, describe, expect, it } from "vitest"

import { buildGNAFRooftopDatabase } from "#tools/pipeline/au/gnaf-rooftop"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function writeSyntheticGNAFStandardDir(): Promise<string> {
	const dir = fixtures.use(await temporaryDirectory("gnaf-psv-")).path

	await writeLocalTextFile(
		["LOCALITY_PID|LOCALITY_NAME", "loc1|AMAROO", "loc2|CITY"].join("\r\n") + "\r\n",
		dir("ACT_LOCALITY_psv.psv")
	)

	await writeLocalTextFile(
		[
			"STREET_LOCALITY_PID|STREET_NAME|STREET_TYPE_CODE|STREET_SUFFIX_CODE",
			"st1|WENLOCK|STREET|",
			"st2|NORTHBOURNE|AVENUE|N",
		].join("\r\n") + "\r\n",
		dir("ACT_STREET_LOCALITY_psv.psv")
	)

	await writeLocalTextFile(
		["ADDRESS_DETAIL_PID|LONGITUDE|LATITUDE", "ad1|149.13066859|-35.16709003", "ad2|149.12868430|-35.27603000"].join(
			"\r\n"
		) + "\r\n",
		dir("ACT_ADDRESS_DEFAULT_GEOCODE_psv.psv")
	)

	await writeLocalTextFile(
		[
			"ADDRESS_DETAIL_PID|DATE_RETIRED|ALIAS_PRINCIPAL|STREET_LOCALITY_PID|LOCALITY_PID|NUMBER_FIRST_PREFIX|NUMBER_FIRST|NUMBER_FIRST_SUFFIX|LOT_NUMBER_PREFIX|LOT_NUMBER|LOT_NUMBER_SUFFIX|FLAT_NUMBER_PREFIX|FLAT_NUMBER|FLAT_NUMBER_SUFFIX|POSTCODE",
			"ad1||P|st1|loc1||6||||||||2914",
			"ad2||P|st2|loc2|||||373|||||2601",
			"ad3|2025-01-01|P|st1|loc1||8||||||||2914",
			"ad4||A|st1|loc1||10||||||||2914",
		].join("\r\n") + "\r\n",
		dir("ACT_ADDRESS_DETAIL_psv.psv")
	)

	return dir.toString()
}

describe("buildGNAFRooftopDatabase", () => {
	it("stamps LicenseRef-Open-GNAF-EULA-2016 and populates street_scope_index", async () => {
		const standardDir = await writeSyntheticGNAFStandardDir()
		const outDir = fixtures.use(await temporaryDirectory("gnaf-out-")).path
		const out = outDir("db", "address-points", "address-points-au.db").toString()

		const result = await buildGNAFRooftopDatabase({
			standardDir,
			out,
			states: ["ACT"],
			release: "may26-gda2020",
			buildSHA: "0123456789abcdef0123456789abcdef01234567",
			createdAt: "2026-12-02T00:00:00.000Z",
		})

		expect(result.written).toBe(2)
		expect(result.retired).toBe(1)
		expect(result.alias).toBe(1)

		using db = new DatabaseClient<layerschemadatabase>(out, { readOnly: true })
		const manifest = await probeLayerManifest(db)

		expect(manifest.state).toBe(LayerManifestState.Present)

		if (manifest.state === LayerManifestState.Present) {
			expect(manifest.manifest.name).toBe("gnaf-address-points-au")
			expect(manifest.manifest.license).toBe(GNAF_LICENSE)
			expect(manifest.manifest.attribution).toBe(GNAF_ATTRIBUTION)
			expect(manifest.manifest.source).toBe("gnaf:au")
		}

		const scopes = db
			.prepare("SELECT scope_kind, scope, street_norm FROM street_scope_index ORDER BY scope_kind, scope, street_norm")
			.all()

		expect(scopes).toEqual([
			{ scope_kind: "locality", scope: "amaroo", street_norm: "wenlock street" },
			{ scope_kind: "locality", scope: "city", street_norm: "northbourne avenue north" },
			{ scope_kind: "postcode", scope: "2601", street_norm: "northbourne avenue north" },
			{ scope_kind: "postcode", scope: "2914", street_norm: "wenlock street" },
		])
	})
})
