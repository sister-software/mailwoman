// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads one built docs page into search records.
 *
 *   A heading starts a record, a text-keyed table row or definition term is a level-5 record,
 *   and paragraph, list, and definition text joins the active record above it.
 */

import { sha256Hex } from "@mailwoman/core/crypto/hash"
import { AGREEMENT_VERSION, agreementPath, TRAINING_AGREEMENT_VERSION } from "@mailwoman/license/product/agreement"
import { HIERARCHY_DEPTH, type SearchRecord, TABLE_ROW_LEVEL } from "@mailwoman/react/search/types"
import { type AnyNode, type Document, type Element, isTag, isText } from "domhandler"
import { findAll, findOne, getAttributeValue } from "domutils"
import { parseDocument } from "htmlparser2"

const DEFAULT_CATEGORY = "Documentation"
const HEADING = /^h([1-6])$/

/**
 * Headings whose section is a list of links to other pages.
 *
 * Each linked page is indexed under its own title, so the list yields no record.
 */
const LINK_LIST_HEADINGS = new Set(["related", "see also", "next"])

/**
 * Current commercial agreement routes that remain searchable under `/license/terms/*`.
 *
 * Superseded snapshots stay published for existing key holders but stay out of search.
 */
const ACTIVE_LICENSE_TERMS_ROUTES: ReadonlySet<string> = new Set([
	agreementPath(AGREEMENT_VERSION),
	agreementPath(TRAINING_AGREEMENT_VERSION),
])

/**
 * Whether a route is a page of its own rather than a listing of other pages
 * or a superseded historical agreement snapshot.
 */
export function isIndexedRoute(route: string): boolean {
	if (route.startsWith("/license/terms/") && !ACTIVE_LICENSE_TERMS_ROUTES.has(route)) {
		return false
	}

	return !(
		route === "/404" ||
		route === "/404.html" ||
		route === "/research/archive" ||
		route === "/research/tags" ||
		route.startsWith("/research/tags/") ||
		/^\/research\/page\/\d+$/.test(route)
	)
}

/**
 * Zero-width and byte-order characters.
 * Docusaurus's heading anchors hold one as their text.
 */
const ZERO_WIDTH = /​|‌|‍|﻿/g

function hasClass(element: Element, name: string): boolean {
	return (getAttributeValue(element, "class") ?? "").split(/\s+/).includes(name)
}

/**
 * Whether an element's text belongs to a control or a popup rather than to the page.
 *
 * A glossary term's tooltip repeats the definition beside the term.
 * A heading's hash link holds only a zero-width space, and buttons hold interactive labels.
 */
function isAside(element: Element): boolean {
	return element.name === "button" || getAttributeValue(element, "role") === "tooltip" || hasClass(element, "hash-link")
}

/**
 * Whether an element lies inside page navigation or layout chrome when indexing `<main>`.
 */
function insideChrome(element: Element, root: Element): boolean {
	for (let current: AnyNode | null = element; current && current !== root; current = current.parent) {
		if (!isTag(current)) continue

		if (
			current.name === "nav" ||
			current.name === "footer" ||
			current.name === "aside" ||
			hasClass(current, "theme-doc-breadcrumbs") ||
			hasClass(current, "pagination-nav")
		) {
			return true
		}
	}

	return false
}

function visibleText(node: AnyNode): string {
	if (isText(node)) return node.data

	if (!isTag(node) || isAside(node)) return ""

	return node.children.map(visibleText).join("")
}

function cleanText(element: Element): string {
	return visibleText(element).replaceAll(ZERO_WIDTH, "").replaceAll(/\s+/g, " ").trim()
}

/**
 * A row becomes its own record only when its first cell holds a name rather than a number or a mark.
 */
function namesRow(firstCell: string): boolean {
	return /\p{L}/u.test(firstCell)
}

function insideTableRow(element: Element): boolean {
	for (let parent = element.parent; parent; parent = parent.parent) {
		if ("name" in parent && parent.name === "tr") return true
	}

	return false
}

function insideDefinition(element: Element): boolean {
	for (let parent = element.parent; parent; parent = parent.parent) {
		if ("name" in parent && (parent.name === "dt" || parent.name === "dd")) return true
	}

	return false
}

function category(document: Document): string {
	const active = findAll(
		(element) =>
			(hasClass(element, "menu__link--sublist") && hasClass(element, "menu__link--active")) ||
			hasClass(element, "navbar__link--active"),
		document.children
	)

	const last = active.at(-1)

	return (last && cleanText(last)) || DEFAULT_CATEGORY
}

function isNoIndex(document: Document): boolean {
	return findAll(
		(element) => element.name === "meta" && getAttributeValue(element, "name") === "robots",
		document.children
	).some((meta) => (getAttributeValue(meta, "content") ?? "").includes("noindex"))
}

/**
 * Selects the content container for a built page.
 *
 * Standard doc pages have one `<article>`.
 * Custom landing, pricing, glossary, and training pages have zero or multiple
 * `<article>` cards inside `<main>`, so they fall back to `<main>`.
 */
function contentRoot(document: Document): Element | null {
	const articles = findAll((element) => element.name === "article", document.children)

	if (articles.length === 1) return articles[0]!

	return findOne((element) => element.name === "main", document.children)
}

interface Draft {
	anchor: string
	hierarchy: (string | null)[]
	level: number
	parts: string[]
}

export function extractRecords(html: string, url: string): SearchRecord[] {
	const document = parseDocument(html)
	const root = contentRoot(document)

	if (!root || isNoIndex(document)) return []

	const hierarchy: (string | null)[] = Array.from({ length: HIERARCHY_DEPTH }, () => null)

	hierarchy[0] = category(document)

	const drafts: Draft[] = []
	let anchor = ""
	let section: Draft | null = null

	const elements = findAll(
		(element) =>
			HEADING.test(element.name) ||
			element.name === "tr" ||
			element.name === "dt" ||
			element.name === "dd" ||
			element.name === "p" ||
			element.name === "li",
		root.children
	)

	for (const element of elements) {
		if (insideChrome(element, root)) continue

		const heading = HEADING.exec(element.name)

		if (heading) {
			const level = Number(heading[1])
			const name = cleanText(element)

			if (!name) continue

			hierarchy[level] = name
			hierarchy.fill(null, level + 1)
			anchor = level === 1 ? "" : (getAttributeValue(element, "id") ?? anchor)

			if (level > 1 && LINK_LIST_HEADINGS.has(name.toLowerCase())) {
				section = null

				continue
			}

			section = { anchor, hierarchy: [...hierarchy], level, parts: [] }
			drafts.push(section)
		} else if (element.name === "dt") {
			const term = cleanText(element)

			if (!term) continue

			const parentID = element.parent && isTag(element.parent) ? getAttributeValue(element.parent, "id") : undefined
			const termAnchor = getAttributeValue(element, "id") ?? parentID ?? anchor
			const termHierarchy = [...hierarchy]

			termHierarchy[TABLE_ROW_LEVEL] = term
			termHierarchy.fill(null, TABLE_ROW_LEVEL + 1)

			section = {
				anchor: termAnchor,
				hierarchy: termHierarchy,
				level: TABLE_ROW_LEVEL,
				parts: [],
			}

			drafts.push(section)
		} else if (element.name === "dd") {
			if (!section) continue

			const text = cleanText(element)

			if (text !== "") {
				section.parts.push(text)
			}
		} else if (element.name === "tr") {
			const cells = findAll((cell) => cell.name === "td", element.children)
			const first = cells[0]

			if (!first) continue

			const name = cleanText(first)

			// A row keyed by a number or a mark joins the section's text instead of standing as a hit.
			if (!namesRow(name)) {
				const text = cells
					.map(cleanText)
					.filter((cell) => cell !== "")
					.join(" ")

				if (section && text !== "") {
					section.parts.push(text)
				}

				continue
			}

			const rowHierarchy = [...hierarchy]

			rowHierarchy[TABLE_ROW_LEVEL] = name
			rowHierarchy.fill(null, TABLE_ROW_LEVEL + 1)

			const remainingCells = cells
				.slice(1)
				.map(cleanText)
				.filter((cell) => cell !== "")

			drafts.push({
				anchor,
				hierarchy: rowHierarchy,
				level: TABLE_ROW_LEVEL,
				parts: remainingCells,
			})
		} else if (section) {
			// A list item that holds a paragraph would add the same text twice.
			if (element.name === "li" && findOne((child) => child.name === "p", element.children)) continue

			// Text inside a table cell or definition term belongs to that item's record.
			if (insideTableRow(element) || insideDefinition(element)) continue

			const text = cleanText(element)

			if (text !== "") {
				section.parts.push(text)
			}
		}
	}

	return drafts.map((draft, position) => ({
		id: sha256Hex(`${url}#${draft.anchor}\n${position}`).slice(0, 32),
		url,
		anchor: draft.anchor,
		hierarchy: draft.hierarchy,
		content: draft.parts.join(" "),
		level: draft.level,
		position,
	}))
}
