// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { ObligationRefusal } from "@mailwoman/license/refusals"
import { describe, expect, test } from "vitest"

import { itemsRefusal } from "#ogc/refusal"

/**
 * The admin gazetteer's recorded license on the lab data root.
 */
const ADMIN_LICENSE = "LicenseRef-WhosOnFirst-Mixed AND ODbL-1.0 AND CC-BY-4.0"

describe("itemsRefusal", () => {
	test("a refused class the license carries keeps items off and states why", () => {
		expect(itemsRefusal(ADMIN_LICENSE, [ObligationRefusal.ShareAlike])).toContain("ODbL-1.0 carries share-alike")

		expect(itemsRefusal("LicenseRef-KR-Juso-Coordinates-Domestic-Only", [ObligationRefusal.DataResidency])).toContain(
			"LicenseRef-KR-Juso-Coordinates-Domestic-Only carries data-residency"
		)

		expect(
			itemsRefusal("LicenseRef-UPU-POSTCODE-Proprietary", [
				ObligationRefusal.Confidentiality,
				ObligationRefusal.DeletionOnTermination,
				ObligationRefusal.ThirdPartySoftwareRestriction,
			])
		).toContain("LicenseRef-UPU-POSTCODE-Proprietary carries third-party-software-restriction")
	})

	test("an identifier with no recorded obligations keeps items off under unresolved", () => {
		expect(itemsRefusal(ADMIN_LICENSE, [ObligationRefusal.Unresolved])).toBeNull()

		expect(itemsRefusal(`${ADMIN_LICENSE} AND LicenseRef-Undeclared-Input`, [ObligationRefusal.Unresolved])).toContain(
			"LicenseRef-Undeclared-Input resolves to no recorded obligations"
		)

		expect(itemsRefusal(null, [ObligationRefusal.Unresolved])).toContain("records no license")
	})

	test("no refusal, or a refused class the license doesn't carry, serves items", () => {
		expect(itemsRefusal(ADMIN_LICENSE, [])).toBeNull()
		expect(itemsRefusal("CC-BY-4.0", [ObligationRefusal.ShareAlike, ObligationRefusal.Unresolved])).toBeNull()
		expect(itemsRefusal(null, [ObligationRefusal.ShareAlike])).toBeNull()
	})
})
