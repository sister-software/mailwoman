// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AGREEMENT_VERSION, agreementPath, TRAINING_AGREEMENT_VERSION } from "@mailwoman/license/product/agreement"
import { TABLE_ROW_LEVEL } from "@mailwoman/react/search/types"
import { describe, expect, test } from "vitest"

import { extractRecords, isIndexedRoute } from "./extract.mts"

function page(article: string, head = ""): string {
	return `<html><head>${head}</head><body>
		<nav><a class="menu__link menu__link--sublist menu__link--active">Reference</a></nav>
		<article>${article}</article></body></html>`
}

describe("extractRecords", () => {
	test("starts a record at each heading and aggregates the text below it", () => {
		const records = extractRecords(
			page(`<h1>Decoder</h1><p>Intro text.</p><h2 id="objective">Objective</h2><p>First.</p><ul><li>Second.</li></ul>`),
			"/decoder"
		)

		expect(records.map((record) => [record.level, record.anchor, record.content])).toEqual([
			[1, "", "Intro text."],
			[2, "objective", "First. Second."],
		])

		expect(records[1]?.hierarchy).toEqual(["Reference", "Decoder", "Objective", null, null, null, null])
		expect(records.map((record) => record.position)).toEqual([0, 1])
	})

	test("yields one level-5 record per table row and preserves all remaining columns", () => {
		const records = extractRecords(
			page(`<h1>Coverage</h1><h2 id="rows">Rows</h2><table><tbody>
				<tr><td>Norway</td><td>Kartverket register</td><td>Elected</td></tr>
				<tr><td>Sweden</td><td>Open data</td><td>Refused</td></tr></tbody></table>`),
			"/coverage"
		)

		const rows = records.filter((record) => record.level === TABLE_ROW_LEVEL)

		expect(rows.map((record) => [record.hierarchy[5], record.content, record.anchor])).toEqual([
			["Norway", "Kartverket register Elected", "rows"],
			["Sweden", "Open data Refused", "rows"],
		])

		expect(rows[0]?.hierarchy.slice(0, 3)).toEqual(["Reference", "Coverage", "Rows"])
	})

	test("falls back to main when a page has zero or multiple articles and skips nav chrome", () => {
		const multiArticle = `<html><body><main>
			<nav class="theme-doc-breadcrumbs"><ul><li>Breadcrumb</li></ul></nav>
			<h1>Pricing</h1><p>Choose a tier.</p>
			<article><h2>Open Source</h2><p>AGPL-3.0 self-hosted.</p></article>
			<article><h2>Commercial</h2><p>Proprietary runtime license.</p></article>
			<article><h2>Enterprise</h2><p>Dedicated support and SLA.</p></article>
			<footer><p>Footer notice.</p></footer>
		</main></body></html>`

		const pricingRecords = extractRecords(multiArticle, "/pricing")

		expect(pricingRecords.map((record) => [record.hierarchy[1], record.hierarchy[2], record.content])).toEqual([
			["Pricing", null, "Choose a tier."],
			["Pricing", "Open Source", "AGPL-3.0 self-hosted."],
			["Pricing", "Commercial", "Proprietary runtime license."],
			["Pricing", "Enterprise", "Dedicated support and SLA."],
		])

		const glossary = `<html><body><main>
			<h1>Glossary</h1>
			<h2 id="postal">Postal terms<span class="categoryCount_abc">12</span></h2>
			<p>Postal terms overview.</p>
			<dl>
				<div id="address-management-system">
					<dt>Address Management System (AMS)</dt>
					<dd>USPS deliverable address database.<button type="button">postal</button></dd>
				</div>
			</dl>
		</main></body></html>`

		const glossaryRecords = extractRecords(glossary, "/glossary")
		const categoryHeading = glossaryRecords.find((record) => record.anchor === "postal")
		const term = glossaryRecords.find((record) => record.anchor === "address-management-system")

		expect(categoryHeading?.hierarchy[2]).toBe("Postal terms")
		expect(term?.level).toBe(4)
		expect(term?.hierarchy[4]).toBe("Address Management System (AMS)")
		expect(term?.content).toBe("USPS deliverable address database.")
	})

	test("resets deeper hierarchy entries when a shallower heading follows", () => {
		const records = extractRecords(
			page(`<h1>A</h1><p>a</p><h2>B</h2><p>b</p><h3>C</h3><p>c</p><h2>D</h2><p>d</p>`),
			"/a"
		)

		expect(records.at(-1)?.hierarchy).toEqual(["Reference", "A", "D", null, null, null, null])
	})

	test("captures external hero h1, meta keywords, meta description, and skips data-search-ignore and empty subsections", () => {
		const html = `<html><head>
			<title>Pricing | Mailwoman</title>
			<meta name="description" content="Flat-rate licensing for any address volume.">
			<meta name="keywords" content="pricing, cost, commercial license">
		</head><body>
			<header><h1>Flat-rate licensing</h1><p>Predictable costs at any volume.</p></header>
			<main>
				<section><h2 id="purchase">Purchase</h2><p>Monthly plan.</p></section>
				<section data-search-ignore="true"><h2>Enterprise deployment guides</h2><p>Links only.</p></section>
				<section><h2>Empty wrapper</h2></section>
				<div id="verdict"><section><h2>Choose Competitor when…</h2><p>Details.</p></section></div>
			</main>
		</body></html>`

		const records = extractRecords(html, "/pricing")

		expect(records[0]?.position).toBe(0)
		expect(records[0]?.hierarchy[1]).toBe("Flat-rate licensing")
		expect(records[0]?.keywords).toBe("pricing, cost, commercial license")
		expect(records[0]?.content).toContain("Flat-rate licensing for any address volume.")
		expect(records.map((record) => record.hierarchy[2])).not.toContain("Enterprise deployment guides")
		expect(records.map((record) => record.hierarchy[2])).not.toContain("Empty wrapper")
		expect(records.find((record) => record.hierarchy[2] === "Choose Competitor when…")?.anchor).toBe("verdict")
	})

	test("drops localized link-list headings such as Japanese Related documents", () => {
		const records = extractRecords(
			page(
				`<h1>逆ジオコーディング</h1><p>座標を住所に変換します。</p><h2 id="関連ドキュメント">関連ドキュメント</h2><ul><li><a href="/ja/a">ガイド</a></li></ul>`
			),
			"/ja/guides/reverse-geocode"
		)

		expect(records).toHaveLength(1)
		expect(records[0]?.anchor).toBe("")
	})

	test("counts a list item's paragraph text once", () => {
		const records = extractRecords(page(`<h1>A</h1><ul><li><p>Once.</p></li></ul>`), "/a")

		expect(records[0]?.content).toBe("Once.")
	})

	test("counts a table cell's paragraph and list text only in the row record", () => {
		const records = extractRecords(
			page(`<h1>A</h1><p>Above.</p><table><tbody>
				<tr><td>Norway</td><td><p>Elected.</p> <ul><li>Notes.</li></ul></td></tr></tbody></table>`),
			"/a"
		)

		expect(records.map((record) => [record.level, record.content])).toEqual([
			[1, "Above."],
			[5, "Elected. Notes."],
		])
	})

	test("gives distinct ids to headings that share an id or have none", () => {
		const records = extractRecords(
			page(`<h1>A</h1><p>a</p><h2 id="x">B</h2><p>b</p><h2 id="x">C</h2><p>c</p><h2>D</h2><p>d</p>`),
			"/a"
		)

		expect(new Set(records.map((record) => record.id)).size).toBe(records.length)
		expect(records.at(-1)?.anchor).toBe("")
	})

	test("gives the same id to the same heading across builds", () => {
		const first = extractRecords(page(`<h1>A</h1><p>one</p>`), "/a")
		const changed = extractRecords(page(`<h1>A</h1><p>two</p>`), "/a")

		expect(changed[0]?.id).toBe(first[0]?.id)
	})

	test("uses the default category when the page marks no active sidebar entry", () => {
		const records = extractRecords(`<html><body><article><h1>A</h1></article></body></html>`, "/a")

		expect(records[0]?.hierarchy[0]).toBe("Documentation")
	})

	test("yields zero records for a noindex page and for a page without an article or main", () => {
		expect(extractRecords(page(`<h1>A</h1>`, `<meta name="robots" content="noindex, nofollow">`), "/a")).toEqual([])
		expect(extractRecords(`<html><body><h1>A</h1></body></html>`, "/a")).toEqual([])
	})

	test("drops a heading's hash link and its zero-width space from the heading text", () => {
		const records = extractRecords(
			page(
				`<h1>A</h1><p>Intro.</p><h2 class="anchor" id="scope">Scope<a href="#scope" class="hash-link" aria-label="Direct link to Scope">​</a></h2><p>Body.</p>`
			),
			"/a"
		)

		expect(records[1]?.hierarchy[2]).toBe("Scope")
		expect(records.flatMap((record) => [...record.hierarchy, record.content]).join("")).not.toMatch(/​/)
	})

	test("reads a glossary term once and leaves its tooltip definition out", () => {
		const records = extractRecords(
			page(
				`<h1>A</h1><p>A <span class="glossary-term-wrapper"><span><a class="glossaryTerm" href="/glossary#locale">locale</a><span role="tooltip"><strong>locale</strong>The combination of language and country.</span></span></span> is chosen.</p>`
			),
			"/a"
		)

		expect(records[0]?.content).toBe("A locale is chosen.")
	})

	test("joins a table row keyed by a number to the section instead of making it a record", () => {
		const records = extractRecords(
			page(`<h1>Tiers</h1><h2 id="tiers">Tiers</h2><table><tbody>
				<tr><td>1</td><td>Trained, with a regression bar.</td></tr>
				<tr><td>Norway</td><td>Elected</td></tr></tbody></table>`),
			"/tiers"
		)

		expect(
			records.filter((record) => record.level === TABLE_ROW_LEVEL).map((record) => record.hierarchy[TABLE_ROW_LEVEL])
		).toEqual(["Norway"])

		expect(records[1]?.content).toBe("1 Trained, with a regression bar.")
	})

	test("yields no record for a Related, See also or Next link list", () => {
		const records = extractRecords(
			page(`<h1>Deploy</h1><p>Run it.</p>
				<h2 id="related">Related</h2><ul><li><a href="/a">Docker</a></li></ul>
				<h2 id="see-also">See also</h2><ul><li><a href="/b">Footprints</a></li></ul>
				<h2 id="next">Next</h2><ul><li><a href="/c">Pricing</a></li></ul>`),
			"/deploy"
		)

		expect(records.map((record) => record.anchor)).toEqual([""])
		expect(records[0]?.content).toBe("Run it.")
	})
})

describe("isIndexedRoute", () => {
	test("admits pages and active agreements while refusing research listings, 404, and superseded terms", () => {
		expect(
			[
				"/",
				"/reference/cli",
				"/research/2026/05/27/fst-ships-to-browser",
				agreementPath(AGREEMENT_VERSION),
				agreementPath(TRAINING_AGREEMENT_VERSION),
			].map(isIndexedRoute)
		).toEqual([true, true, true, true, true])

		expect(
			[
				"/404",
				"/404.html",
				"/research/archive",
				"/research/tags",
				"/research/tags/hybrid",
				"/research/page/2",
				"/license/terms/commercial-2026-10",
				"/license/terms/commercial-2026-11",
				"/license/terms/commercial-2026-12",
			].map(isIndexedRoute)
		).toEqual([false, false, false, false, false, false, false, false, false])
	})
})
