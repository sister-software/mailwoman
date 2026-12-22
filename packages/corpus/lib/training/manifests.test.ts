// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalJSONFile } from "@mailwoman/core/fs/readers"
import { resolveModulePath } from "@mailwoman/core/module/resolvers"
import { readCorpusSourceInputs } from "@mailwoman/source-register/corpus-inputs"
import { readAddressSourceRegister } from "@mailwoman/source-register/register"
import { auditReservationHistory } from "@mailwoman/source-register/reservations"
import { describe, expect, it } from "vitest"

import { BUILTIN_ADAPTERS } from "#sdk/adapters"
import { readCommittedTrainingManifests } from "#training/manifests"

describe("readCommittedTrainingManifests", () => {
	it("finds no committed training manifest that read a source the register reserves", async () => {
		const register = await readAddressSourceRegister()
		const reserved = register.sources.filter((source) => source.reservation)

		// The audit judges a lift against the held-out datasets frozen under the data root.
		// This suite doesn't read them.
		expect(reserved.filter((source) => source.reservation!.lifted)).toEqual([])
		expect(reserved.length).toBeGreaterThan(0)

		expect(
			auditReservationHistory(register, {
				inputs: await readCorpusSourceInputs(register),
				trainingManifests: await readCommittedTrainingManifests(),
				heldoutDatasets: [],
			})
		).toEqual([])
	})

	it("maps every builtin adapter id in corpus-source-inputs.json", async () => {
		const register = await readAddressSourceRegister()
		const inputs = await readCorpusSourceInputs(register)
		const declared = BUILTIN_ADAPTERS.map((adapter) => adapter.id)

		expect(declared.filter((source) => !inputs.resolve(source))).toEqual([])
	})

	it.each(["v0.7.0-de-holdout.effective.json", "v0.7.2-address-systems.effective.json", "v0.7.7-no-ppd.json"])(
		"maps every source the committed training manifest %s records",
		async (name) => {
			const register = await readAddressSourceRegister()
			const inputs = await readCorpusSourceInputs(register)

			const effective = await readLocalJSONFile<{ sources: Array<{ source: string }> }>(
				resolveModulePath(`@mailwoman/corpus/data/training-manifests/${name}`)
			)

			expect(effective.sources.map((entry) => entry.source).filter((source) => !inputs.resolve(source))).toEqual([])
		}
	)
})
