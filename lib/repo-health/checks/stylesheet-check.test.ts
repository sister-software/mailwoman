// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The stylesheet rules, driven on the shapes that shipped broken.
 *
 *   Every case here is a defect that reached production on earth.mailwoman.post: the candidate list that painted the
 *   user agent's near-black `buttontext` inside a dark sheet, the sheets that stood 34px past their own `max-height`
 *   because the cap measured the content box, the glass whose standard `backdrop-filter` the minifier dropped in
 *   favor of the `-webkit-` twin written after it. The reduced-transparency fallback covered four of the six
 *   surfaces the material did.
 *
 *   The passing cases matter as much: each is a shape the rules must not report, because an unsatisfiable rule
 *   gets an exemption instead of a fix.
 */

import { describe, expect, it } from "vitest"

import { stylesheetCheck, stylesheetDiagnostics } from "#repo-health/checks/stylesheet-check"
import { plantFixtureRepository } from "#repo-health/test/fixture-repository"

/**
 * The path the system-wide invariants are asserted on.
 *
 * A stylesheet at any other path is only run through the detectors.
 */
const SYSTEM = "packages/react/styles.css"
const OTHER = "packages/earth/lib/styles/app.css"

const messages = (file: string, css: string) => stylesheetDiagnostics(file, css).map((d) => d.message)

describe("stylesheet-interface", () => {
	describe("the system stylesheet's invariants", () => {
		const RESET = "@layer reset { *, *::before, *::after { box-sizing: border-box; } }"
		const BUTTON = "@layer base { button { color: inherit; } }"

		it("passes when both are present", () => {
			expect(stylesheetDiagnostics(SYSTEM, `${RESET}\n${BUTTON}`)).toEqual([])
		})

		it("reports a missing box-sizing reset", () => {
			expect(messages(SYSTEM, BUTTON)).toEqual([expect.stringContaining("box-sizing: border-box")])
		})

		it("reports a missing button color default", () => {
			expect(messages(SYSTEM, RESET)).toEqual([expect.stringContaining("button { color: inherit }")])
		})

		it("asks for neither on another stylesheet", () => {
			expect(stylesheetDiagnostics(OTHER, ".a { color: red; }")).toEqual([])
		})
	})

	describe("an interactive background without a color", () => {
		it("reports the shape the candidate list shipped", () => {
			const css = ".mw-candidates__btn { background: transparent; cursor: pointer; font: inherit; }"

			expect(messages(OTHER, css)).toEqual([expect.stringContaining("states no color")])
		})

		it("accepts the same rule once it states a color", () => {
			const css = ".mw-candidates__btn { background: transparent; color: var(--x); cursor: pointer; }"

			expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
		})

		it("accepts a state variant, which takes its color from the rule it varies", () => {
			const css = ".mw-btn:hover:not(:disabled) { background: var(--x); cursor: pointer; }"

			expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
		})

		it("ignores a background on something that is not interactive", () => {
			expect(stylesheetDiagnostics(OTHER, ".panel { background: var(--x); }")).toEqual([])
		})
	})

	describe("a vendor pair the minifier collapses", () => {
		it("reports the standard property written first", () => {
			const css = ".glass { backdrop-filter: blur(2px); -webkit-backdrop-filter: blur(2px); }"

			expect(messages(OTHER, css)).toEqual([expect.stringContaining("declares `backdrop-filter` before")])
		})

		it("accepts the prefixed property first", () => {
			const css = ".glass { -webkit-backdrop-filter: blur(2px); backdrop-filter: blur(2px); }"

			expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
		})

		it("accepts a standard property with no prefixed twin", () => {
			expect(stylesheetDiagnostics(OTHER, ".a { mask-image: linear-gradient(black, transparent); }")).toEqual([])
		})
	})

	describe("a material and its fallbacks", () => {
		const material = ".a, .b { background: var(--mw-material-glass-background); }"

		it("reports a fallback that names fewer surfaces than the material", () => {
			const css = `${material}
				@media (prefers-reduced-transparency: reduce) {
					.a { background: var(--mw-material-glass-fallback-background); }
				}`

			expect(messages(OTHER, css)).toEqual([expect.stringContaining("different set of surfaces")])
		})

		it("accepts a fallback naming the same surfaces in another order", () => {
			const css = `${material}
				@supports not ((backdrop-filter: blur(1px)) or (-webkit-backdrop-filter: blur(1px))) {
					.b, .a { background: var(--mw-material-glass-fallback-background); }
				}`

			expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
		})

		it("ignores the fallback color used as an ordinary background", () => {
			// The chip's hover state and a sticky sheet header both paint this token on purpose, outside any guard.
			const css = `${material}
				.c:hover { background: var(--mw-material-glass-fallback-background); }`

			expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
		})
	})

	describe("the radius scale", () => {
		it("reports a raw pixel radius", () => {
			expect(messages(OTHER, ".a { border-radius: 6px; }")).toEqual([expect.stringContaining("raw pixels")])
		})

		it("reports a raw pixel radius inside a multi-corner shorthand", () => {
			expect(messages(OTHER, ".a { border-radius: 2px 2px 0 0; }")).toEqual([expect.stringContaining("raw pixels")])
		})

		it("accepts a radius from the scale", () => {
			expect(stylesheetDiagnostics(OTHER, ".a { border-radius: var(--ss-radius-global); }")).toEqual([])
		})

		it("accepts the two lengths that are not steps on any scale", () => {
			expect(stylesheetDiagnostics(OTHER, ".a { border-radius: 0; }\n.b { border-radius: 50%; }")).toEqual([])
		})
	})

	it("reads no declaration out of a comment", () => {
		const css = "/* .fake { background: red; cursor: pointer; } */\n.real { color: red; }"

		expect(stylesheetDiagnostics(OTHER, css)).toEqual([])
	})

	describe("the check over tracked stylesheets", () => {
		const CLEAN = ".a {\n\tcolor: red;\n}\n"

		it("reports the stylesheet and line of a raw pixel radius", async () => {
			await using context = await plantFixtureRepository({
				[OTHER]: `${CLEAN}.b {\n\tborder-radius: 6px;\n}\n`,
				"packages/earth/lib/styles/clean.css": CLEAN,
			})

			const diagnostics = await stylesheetCheck.run(context)

			expect(diagnostics.map((diagnostic) => diagnostic.file)).toEqual([OTHER])
			expect(diagnostics[0]!.line).toBeGreaterThan(3)
		})

		it("accepts a tree whose stylesheets break no rule", async () => {
			await using context = await plantFixtureRepository({ [OTHER]: CLEAN })

			await expect(stylesheetCheck.run(context)).resolves.toEqual([])
		})
	})
})
