// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads one built docs page into search records.
 *
 *   A heading starts a record, a text-keyed table row is a level-5 record, a glossary definition term
 *   is a level-4 record, and paragraph, list, and definition text joins the active record above it.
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
 * Hierarchy depth for glossary `<dt>` terms so they keep full BM25 weight
 * instead of sharing the 0.5x penalty applied to CLI/option table rows.
 */
const GLOSSARY_TERM_LEVEL = 4

/**
 * Extracted search record with optional page-level metadata from `<head>` indexed
 * into the weighted `headings` column of `records_fts`.
 */
export interface ExtractedSearchRecord extends SearchRecord {
	keywords?: string
}

/**
 * Headings across supported locales whose section is a link list to other pages.
 *
 * Each linked page is indexed under its own title, so the list yields no record.
 */
const LINK_LIST_HEADINGS = new Set([
	"related",
	"related pages",
	"related documents",
	"see also",
	"next",
	"next steps",
	"weiterführend",
	"siehe auch",
	"weiter",
	"voir aussi",
	"à lire aussi",
	"suivant",
	"relacionado",
	"ver también",
	"siguiente",
	"vedi anche",
	"correlati",
	"veja também",
	"relacionados",
	"関連ドキュメント",
	"関連ページ",
	"関連項目",
	"관련 문서",
	"관련 항목",
	"相关文档",
	"相关内容",
	"相關文件",
	"مواضيع ذات صلة",
	"انظر أيضًا",
])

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

const TITLE_SITE_SUFFIX = /\s*[|—–-]\s*Mailwoman$/i

function classList(element: Element): string[] {
	return (getAttributeValue(element, "class") ?? "").split(/\s+/).filter(Boolean)
}

function hasClass(element: Element, name: string): boolean {
	return classList(element).includes(name)
}

function hasClassPrefix(element: Element, prefix: string): boolean {
	return classList(element).some((token) => token.startsWith(prefix))
}

/**
 * Whether an element's text belongs to a control, badge, or popup rather than to the page.
 *
 * A glossary term's tooltip repeats the definition beside the term.
 * Hash links on headings hold a zero-width space, glossary count spans hold numeric badges,
 * and `data-search-ignore` marks UI blocks excluded from search across all locales.
 */
function isAside(element: Element): boolean {
	return (
		element.name === "button" ||
		getAttributeValue(element, "role") === "tooltip" ||
		getAttributeValue(element, "aria-hidden") === "true" ||
		getAttributeValue(element, "data-search-ignore") != null ||
		hasClass(element, "hash-link") ||
		hasClassPrefix(element, "categoryCount")
	)
}

/**
 * Whether an element lies inside page navigation, layout chrome, or a `data-search-ignore` subtree.
 */
function insideChrome(element: Element, root: Element): boolean {
	for (let current: AnyNode | null = element; current && current !== root; current = current.parent) {
		if (!isTag(current)) continue

		if (
			current.name === "nav" ||
			current.name === "footer" ||
			current.name === "aside" ||
			getAttributeValue(current, "data-search-ignore") != null ||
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

function normalizeWhitespace(value: string): string {
	return value.replaceAll(ZERO_WIDTH, "").replaceAll(/\s+/g, " ").trim()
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

function nearestAncestorID(element: Element, root: Element): string | null {
	for (let current = element.parent; current && current !== root; current = current.parent) {
		if (!isTag(current)) continue

		const id = getAttributeValue(current, "id")

		if (id) return id
	}

	return null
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

function readMetaContent(document: Document, name: string): string {
	const meta = findOne(
		(element) => element.name === "meta" && getAttributeValue(element, "name") === name,
		document.children
	)

	return meta ? normalizeWhitespace(getAttributeValue(meta, "content") ?? "") : ""
}

function readDocumentTitle(document: Document): string {
	const titleElement = findOne((element) => element.name === "title", document.children)

	if (!titleElement) return ""

	return cleanText(titleElement).replace(TITLE_SITE_SUFFIX, "").trim()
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

/**
 * Extracts a hero `<h1>` and its subtitle paragraphs when a custom TSX page
 * (such as `/` or `/pricing`) renders its hero `<header>` outside `<main>`.
 */
function extractExternalHero(document: Document, root: Element): { heading: string; parts: string[] } | null {
	if (findOne((element) => element.name === "h1", root.children)) return null

	const headers = findAll((element) => element.name === "header", document.children)

	for (const header of headers) {
		const h1 = findOne((element) => element.name === "h1", header.children)

		if (!h1) continue

		const heading = cleanText(h1)

		if (!heading) continue

		const parts = findAll((element) => element.name === "p", header.children)
			.map(cleanText)
			.filter((text) => text !== "")

		return { heading, parts }
	}

	return null
}

interface Draft {
	anchor: string
	hierarchy: (string | null)[]
	level: number
	parts: string[]
	keywords?: string
}

export function extractRecords(html: string, url: string): ExtractedSearchRecord[] {
	const document = parseDocument(html)
	const root = contentRoot(document)

	if (!root || isNoIndex(document)) return []

	const pageCategory = category(document)
	const metaDescription = readMetaContent(document, "description")
	const metaKeywords = readMetaContent(document, "keywords")
	const documentTitle = readDocumentTitle(document)

	const hierarchy: (string | null)[] = Array.from({ length: HIERARCHY_DEPTH }, () => null)

	hierarchy[0] = pageCategory

	const anchorsByLevel: string[] = Array.from({ length: HIERARCHY_DEPTH }, () => "")
	const drafts: Draft[] = []
	let section: Draft | null = null

	const externalHero = extractExternalHero(document, root)

	if (externalHero) {
		hierarchy[1] = externalHero.heading

		section = {
			anchor: "",
			hierarchy: [...hierarchy],
			level: 1,
			parts: [...externalHero.parts],
		}

		drafts.push(section)
	}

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

	function currentAnchor(): string {
		for (let depth = HIERARCHY_DEPTH - 1; depth >= 1; depth--) {
			if (anchorsByLevel[depth]) return anchorsByLevel[depth]!
		}

		return ""
	}

	for (const element of elements) {
		if (insideChrome(element, root)) continue

		const heading = HEADING.exec(element.name)

		if (heading) {
			const level = Number(heading[1])
			const name = cleanText(element)

			if (!name) continue

			if (level > 1 && hierarchy[1] === null && documentTitle) {
				hierarchy[1] = documentTitle
			}

			hierarchy[level] = name
			hierarchy.fill(null, level + 1)

			anchorsByLevel.fill("", level)

			if (level > 1) {
				const ownID = getAttributeValue(element, "id") ?? nearestAncestorID(element, root) ?? ""

				anchorsByLevel[level] = ownID
			}

			if (level > 1 && LINK_LIST_HEADINGS.has(name.toLowerCase())) {
				section = null

				continue
			}

			section = { anchor: level === 1 ? "" : currentAnchor(), hierarchy: [...hierarchy], level, parts: [] }
			drafts.push(section)
		} else if (element.name === "dt") {
			const term = cleanText(element)

			if (!term) continue

			const parentID = element.parent && isTag(element.parent) ? getAttributeValue(element.parent, "id") : undefined
			const termAnchor = getAttributeValue(element, "id") ?? parentID ?? currentAnchor()
			const termHierarchy = [...hierarchy]

			termHierarchy[GLOSSARY_TERM_LEVEL] = term
			termHierarchy.fill(null, GLOSSARY_TERM_LEVEL + 1)

			section = {
				anchor: termAnchor,
				hierarchy: termHierarchy,
				level: GLOSSARY_TERM_LEVEL,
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
				anchor: currentAnchor(),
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

	// Drop empty-body subsection headings (such as link-grid wrappers) so they don't win BM25 via zero length.
	const kept = drafts.filter((draft, index) => index === 0 || draft.level === 1 || draft.parts.length > 0)

	if (!kept.length && (documentTitle || metaDescription)) {
		const fallbackHierarchy: (string | null)[] = Array.from({ length: HIERARCHY_DEPTH }, () => null)

		fallbackHierarchy[0] = pageCategory
		fallbackHierarchy[1] = documentTitle || null

		kept.push({
			anchor: "",
			hierarchy: fallbackHierarchy,
			level: 1,
			parts: metaDescription ? [metaDescription] : [],
		})
	}

	const rootDraft = kept[0]

	if (rootDraft) {
		if (metaKeywords) {
			rootDraft.keywords = metaKeywords
		}

		if (metaDescription) {
			const existing = rootDraft.parts.join(" ")

			if (!existing.toLowerCase().includes(metaDescription.toLowerCase())) {
				rootDraft.parts.push(metaDescription)
			}
		}
	}

	return kept.map((draft, position) => ({
		id: sha256Hex(`${url}#${draft.anchor}\n${position}`).slice(0, 32),
		url,
		anchor: draft.anchor,
		hierarchy: draft.hierarchy,
		content: draft.parts.join(" "),
		level: draft.level,
		position,
		...(draft.keywords ? { keywords: draft.keywords } : {}),
	}))
}
