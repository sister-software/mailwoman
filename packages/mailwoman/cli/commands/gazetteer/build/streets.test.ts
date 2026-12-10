// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { spec } from "./streets.tsx"

describe("mailwoman gazetteer build streets spec", () => {
	it("requires --source with registered adapters and exposes generic build options", () => {
		expect(spec.name).toBe("streets")
		expect(spec.options.source.required).toBe(true)
		expect(spec.options.source.choices).toEqual(["gb-os-open-roads", "us-tiger"])
		expect(spec.options.input.type).toBe("string")
		expect(spec.options.out.type).toBe("string")
		expect(spec.options["layer-version"].type).toBe("string")
		expect(spec.options.release.type).toBe("string")
		expect(spec.options.subdivision.type).toBe("string")
		expect(spec.options.index.type).toBe("string")
		expect(spec.options.boundaries.type).toBe("string")
		expect(spec.options.candidate.type).toBe("string")
	})
})
