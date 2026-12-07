// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Builds the navbar's mega menus from the docs sidebars.
 *
 *   Each sidebar category becomes a section in the menu's rail.
 *   Menu labels come from the sidebar or the document's frontmatter.
 *
 *   Only descriptions written for the menu appear below a link.
 *   Add a page to its sidebar to include it in the menu.
 */

import { readLocalTextFileSync } from "@mailwoman/core/fs/readers"
import { isFileSync } from "@mailwoman/core/fs/readers/stat"
import { resolvePath } from "path-ts"

import sidebars from "../sidebars.mts"

/**
 * The sidebar entries this builder reads: a doc id, a doc, a link or a category.
 */
type SidebarItemConfig =
	| string
	| { type: "doc"; id: string }
	| { type: "link"; label: string; href: string; customProps?: { description?: string } }
	| { type: "category"; label: string; items: SidebarItemConfig[] }
	| { type: string }

interface MenuLink {
	label: string
	to?: string
	href?: string
	description?: string
}

interface MenuSection {
	label: string
	group?: string
	description?: string
	items: MenuLink[]
}

export interface SidebarMenuOptions {
	/**
	 * The navbar tab's label.
	 */
	label: string
	className?: string
	activeBasePath?: string
	/**
	 * The rail heading over the sidebar's top-level categories.
	 * Nested categories sit under their parent's label instead.
	 */
	topGroup?: string
	/**
	 * The section name for documents that sit at the sidebar's top level, outside any category.
	 */
	looseLabel?: string
	/**
	 * A line beside each section's heading, by section label.
	 */
	descriptions?: Readonly<Record<string, string>>
	footer?: { label: string; to: string }
	featured?: { eyebrow?: string; title: string; body?: string; to: string; linkLabel?: string; image?: string }
}

/**
 * The scalar `key: value` lines of a page's frontmatter block.
 *
 * Docusaurus loads this file through jiti. jiti rejects `import.meta`,
 * which the fuller parser uses in the docs scripts.
 */
const frontmatter = (source: string) => {
	const fields = new Map<string, string>()
	const block = /^---\n([\s\S]*?)\n---/.exec(source)?.[1] ?? ""

	for (const match of block.matchAll(/^([\w-]+):\s*(.+)$/gm)) {
		fields.set(match[1]!, match[2]!.trim().replace(/^(["'])(.*)\1$/, "$2"))
	}

	return fields
}

const tryReadMarkdown = (baseDir: string, relativeID: string): string | null => {
	const candidates = [`${relativeID}.mdx`, `${relativeID}.md`, `${relativeID}/index.mdx`, `${relativeID}/index.md`]

	for (const candidate of candidates) {
		const path = resolvePath(baseDir, candidate)

		if (isFileSync(path)) return readLocalTextFileSync(path)
	}

	return null
}

const readArticle = (articlesDir: string, id: string) => {
	const source = tryReadMarkdown(articlesDir, id)

	if (source != null) return source

	throw new Error(`The sidebar references ${id}, which has no file under docs/articles`)
}

const docLink = (articlesDir: string, id: string): MenuLink => {
	const fields = frontmatter(readArticle(articlesDir, id))

	return {
		label: fields.get("sidebar_label") ?? fields.get("title") ?? id,
		to: `/docs/${id.replace(/\/index$/, "")}`,
	}
}

const isCategory = (item: SidebarItemConfig): item is Extract<SidebarItemConfig, { type: "category" }> =>
	typeof item === "object" && item.type === "category"

const itemLink = (articlesDir: string, item: SidebarItemConfig): MenuLink | null => {
	if (typeof item === "string") return docLink(articlesDir, item)

	if ("id" in item) return docLink(articlesDir, item.id)

	if ("href" in item) {
		const description = item.customProps?.description

		if (item.href.startsWith("/")) {
			return { label: item.label, to: item.href, description }
		}

		return { label: item.label, href: item.href, description }
	}

	return null
}

/**
 * Returns the builder for one sidebar's mega menu, as a `custom-megaMenu` navbar item.
 *
 * `siteDir` is the docs workspace.
 * It contains `articles/` and `src/pages/`.
 */
export const createSidebarMegaMenu = (siteDir: string) => (sidebarID: string, options: SidebarMenuOptions) => {
	const articlesDir = resolvePath(siteDir, "articles").toString()
	const sidebar = (sidebars as Record<string, unknown>)[sidebarID]

	if (!Array.isArray(sidebar)) throw new TypeError(`No sidebar named ${sidebarID}`)

	const sections: MenuSection[] = []
	const loose: MenuLink[] = []

	const addCategory = (label: string, items: readonly SidebarItemConfig[], group?: string) => {
		const links: MenuLink[] = []

		for (const item of items) {
			if (isCategory(item)) {
				addCategory(item.label, item.items, label)
			} else {
				const link = itemLink(articlesDir, item)

				if (link) {
					links.push(link)
				}
			}
		}

		if (links.length) {
			sections.push({ label, group, description: options.descriptions?.[label], items: links })
		}
	}

	for (const item of sidebar as SidebarItemConfig[]) {
		if (isCategory(item)) {
			addCategory(item.label, item.items, options.topGroup)
		} else {
			const link = itemLink(articlesDir, item)

			if (link) {
				loose.push(link)
			}
		}
	}

	if (loose.length) {
		const label = options.looseLabel ?? options.label

		sections.push({ label, description: options.descriptions?.[label], items: loose })
	}

	return {
		type: "custom-megaMenu",
		position: "left" as const,
		label: options.label,
		className: options.className,
		activeBasePath: options.activeBasePath,
		sections,
		footer: options.footer,
		featured: options.featured,
	}
}
