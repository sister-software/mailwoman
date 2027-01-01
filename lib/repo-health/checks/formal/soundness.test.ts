// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Tests the formal soundness check against clean and unsound Lean 4 modules.
 */

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterAll, describe, expect, it } from "vitest"

import { formalSoundnessCheck } from "#repo-health/checks/formal/soundness"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

describe("formal-soundness", () => {
	it("accepts clean Lean files and ignores forbidden words inside comments and strings", async () => {
		const root = fixtures.use(await temporaryDirectory("formal-soundness-clean"))

		await writeLocalTextFile(
			[
				"/- Nested /- sorry axiom native_decide -/ comment -/",
				"-- sorry admit axiom native_decide",
				'def msg : String := "sorry axiom native_decide admit"',
				"theorem trivial_ok : 1 + 1 = 2 := rfl",
			].join("\n"),
			root.path("formal/Formal/Clean.lean")
		)

		const diagnostics = await formalSoundnessCheck.run({
			repoRoot: root.path.toString(),
			trackedFiles: ["formal/Formal/Clean.lean"],
		})

		expect(diagnostics).toEqual([])
	})

	it("reports sorry, admit, custom axiom, and native_decide with exact line numbers", async () => {
		const root = fixtures.use(await temporaryDirectory("formal-soundness-bad"))

		await writeLocalTextFile(
			[
				"axiom custom_escape : False",
				"theorem a : True := by sorry",
				"theorem b : True := by admit",
				"theorem c : 1 = 1 := by native_decide",
			].join("\n"),
			root.path("formal/Formal/Bad.lean")
		)

		const diagnostics = await formalSoundnessCheck.run({
			repoRoot: root.path.toString(),
			trackedFiles: ["formal/Formal/Bad.lean"],
		})

		expect(diagnostics.map((d) => ({ file: d.file, line: d.line }))).toEqual([
			{ file: "formal/Formal/Bad.lean", line: 1 },
			{ file: "formal/Formal/Bad.lean", line: 2 },
			{ file: "formal/Formal/Bad.lean", line: 3 },
			{ file: "formal/Formal/Bad.lean", line: 4 },
		])
	})
})
