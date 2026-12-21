// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/core/fs/writers"
import { describe, expect, it } from "vitest"

import {
	extractInlineScriptHashes,
	inlineScriptSHA256,
	MAPS_HASH_PLACEHOLDER,
	MAX_INLINE_SCRIPT_HASHES,
	renderCSPHeaders,
	SITE_HASH_PLACEHOLDER,
	stampCSPHeaders,
} from "./stamp-csp-headers.mts"

describe("extractInlineScriptHashes", () => {
	it("hashes executable inline scripts and ignores external scripts and JSON-LD", () => {
		const inlineBody = "!function(){document.documentElement.dataset.theme='dark'}()"

		const html = [
			"<!doctype html><html><head>",
			'<script src="/assets/js/main.js" defer></script>',
			'<script type=application/ld+json>{"@context":"https://schema.org"}</script>',
			'<script type="application/ld+json">{"@type":"WebSite"}</script>',
			`<script>${inlineBody}</script>`,
			'<script type="text/javascript">   </script>',
			"</head></html>",
		].join("")

		expect(extractInlineScriptHashes(html)).toEqual([inlineScriptSHA256(inlineBody)])
	})

	it("preserves raw script entities without HTML decoding before hashing", () => {
		const inlineBody = "const ok = a < b && c > d;"
		const html = `<script>${inlineBody}</script>`

		expect(extractInlineScriptHashes(html)).toEqual([inlineScriptSHA256(inlineBody)])
	})
})

describe("renderCSPHeaders", () => {
	const template = [
		"/*",
		`  Content-Security-Policy: default-src 'self'; script-src 'self' ${SITE_HASH_PLACEHOLDER} 'wasm-unsafe-eval'`,
		"",
		"/maps/*",
		"  ! Content-Security-Policy",
		`  Content-Security-Policy: default-src 'self'; script-src 'self' ${MAPS_HASH_PLACEHOLDER} https://unpkg.com`,
	].join("\n")

	it("replaces placeholders while keeping two-space rule indentation intact", () => {
		const rendered = renderCSPHeaders(template, {
			siteHashes: ["'sha256-AAA='", "'sha256-BBB='"],
			mapsHashes: ["'sha256-CCC='"],
		})

		expect(rendered).toContain(
			"  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-AAA=' 'sha256-BBB=' 'wasm-unsafe-eval'"
		)

		expect(rendered).toContain(
			"  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-CCC=' https://unpkg.com"
		)
	})

	it("collapses extra spaces when a hash list is empty", () => {
		const rendered = renderCSPHeaders(template, { siteHashes: [], mapsHashes: [] })

		expect(rendered).toContain("  Content-Security-Policy: default-src 'self'; script-src 'self' 'wasm-unsafe-eval'")
	})

	it("emits per-locale CSP overrides only when a locale differs from root hashes", () => {
		const rendered = renderCSPHeaders(template, {
			siteHashes: ["'sha256-EN='"],
			mapsHashes: ["'sha256-MAP='"],
			localeHashes: {
				de: ["'sha256-EN='"],
				ja: ["'sha256-JA='"],
			},
		})

		expect(rendered).not.toContain("/de\n")

		expect(rendered).toContain(
			[
				"/ja",
				"  ! Content-Security-Policy",
				"  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-JA=' 'wasm-unsafe-eval'",
				"/ja/*",
				"  ! Content-Security-Policy",
				"  Content-Security-Policy: default-src 'self'; script-src 'self' 'sha256-JA=' 'wasm-unsafe-eval'",
			].join("\n")
		)
	})

	it("throws when distinct inline scripts exceed the configured cap", () => {
		const tooMany = Array.from({ length: MAX_INLINE_SCRIPT_HASHES + 1 }, (_, i) => `'sha256-${i}'`)

		expect(() => renderCSPHeaders(template, { siteHashes: tooMany, mapsHashes: [] })).toThrow(
			/distinct inline script hashes/
		)
	})
})

describe("stampCSPHeaders", () => {
	it("separates root, /maps/, and per-locale HTML script hashes", async () => {
		await using temp = await temporaryDirectory("mw-csp-headers-")
		const root = temp.path

		await makeDirectories(root("maps"))
		await makeDirectories(root("ja"))

		await writeLocalTextFile(
			[
				"/*",
				`  Content-Security-Policy: script-src 'self' ${SITE_HASH_PLACEHOLDER}`,
				"/maps/*",
				"  ! Content-Security-Policy",
				`  Content-Security-Policy: script-src 'self' ${MAPS_HASH_PLACEHOLDER}`,
			].join("\n"),
			root("_headers")
		)

		await writeLocalTextFile("<script>console.log('site')</script>", root("index.html"))
		await writeLocalTextFile("<script>console.log('map')</script>", root("maps", "demo.html"))
		await writeLocalTextFile("<script>console.log('ja')</script>", root("ja", "index.html"))

		const result = await stampCSPHeaders(root, undefined, new Set(["ja"]))
		const stamped = await readLocalTextFile(root("_headers"))

		expect(result.siteHashes).toEqual([inlineScriptSHA256("console.log('site')")])
		expect(result.mapsHashes).toEqual([inlineScriptSHA256("console.log('map')")])
		expect(result.localeHashes).toEqual({ ja: [inlineScriptSHA256("console.log('ja')")] })
		expect(stamped).toContain(`script-src 'self' ${inlineScriptSHA256("console.log('site')")}`)
		expect(stamped).toContain(`script-src 'self' ${inlineScriptSHA256("console.log('map')")}`)

		expect(stamped).toContain(
			`/ja\n  ! Content-Security-Policy\n  Content-Security-Policy: script-src 'self' ${inlineScriptSHA256("console.log('ja')")}`
		)

		expect(stamped).toContain(
			`/ja/*\n  ! Content-Security-Policy\n  Content-Security-Policy: script-src 'self' ${inlineScriptSHA256("console.log('ja')")}`
		)
	})
})
