// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { parseCommand } from "../../../native/spec.ts"
import { spec as adminSpec } from "./admin.tsx"
import { spec as candidateSpec } from "./candidate.tsx"

describe("mailwoman gazetteer build admin and candidate share-alike options", () => {
	it("defaults --overture to true and accepts --no-overture on admin", () => {
		expect(parseCommand(adminSpec, []).values.overture).toBe(true)
		expect(parseCommand(adminSpec, ["--no-overture"]).values.overture).toBe(false)
		expect(parseCommand(adminSpec, ["--overture-countries", "none"]).values["overture-countries"]).toBe("none")
	})

	it("defaults --exclude-share-alike to false and accepts it on candidate", () => {
		expect(parseCommand(candidateSpec, []).values["exclude-share-alike"]).toBe(false)
		expect(parseCommand(candidateSpec, ["--exclude-share-alike"]).values["exclude-share-alike"]).toBe(true)
	})
})
