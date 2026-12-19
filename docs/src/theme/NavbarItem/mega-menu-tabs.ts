// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { MegaMenuSection } from "./mega-menu.d.ts"

/**
 * One horizontal tab inside a desktop mega menu.
 *
 * Ungrouped sections map one-to-one to tabs.
 * Consecutive sections sharing a `group` label collapse into one tab of subsections.
 */
export interface MegaMenuTab {
	readonly key: string
	readonly label: string
	readonly description?: string
	readonly sections: readonly MegaMenuSection[]
}

/**
 * Converts a display label into a stable ASCII key for translation IDs and tab keys.
 */
export function slugKey(value: string): string {
	return value
		.toLowerCase()
		.replaceAll(/[^a-z0-9]+/g, "-")
		.replaceAll(/^-|-$/g, "")
}

/**
 * Groups mega-menu sections into horizontal tabs while preserving configured order.
 */
export function groupMegaMenuTabs(sections: readonly MegaMenuSection[]): readonly MegaMenuTab[] {
	const tabs: { key: string; label: string; description?: string; group?: string; sections: MegaMenuSection[] }[] = []

	for (const section of sections) {
		const previous = tabs.at(-1)

		if (section.group && previous?.group === section.group) {
			previous.sections.push(section)

			continue
		}

		const label = section.group ?? section.label

		tabs.push({
			key: `${slugKey(label) || "tab"}-${tabs.length}`,
			label,
			description: section.group ? undefined : section.description,
			group: section.group,
			sections: [section],
		})
	}

	return tabs.map(({ key, label, description, sections: groupedSections }) => ({
		key,
		label,
		...(description ? { description } : {}),
		sections: groupedSections,
	}))
}
