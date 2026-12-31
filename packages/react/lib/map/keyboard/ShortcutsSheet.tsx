// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Keyboard shortcuts reference sheet rendered inside `<MapSheet>` when the visitor presses `?`.
 */

import type { ReactNode } from "react"

import type { ShortcutBinding, ShortcutGroup } from "#map/keyboard/keymap"

/**
 * Static display row representing a continuous camera shortcut not bound through `useKeymap`.
 *
 * @public
 */
export interface StaticShortcutRow {
	readonly displayKey: string
	readonly description: string
	readonly group: ShortcutGroup
}

/**
 * Props for {@link ShortcutsSheet}.
 *
 * @public
 */
export interface ShortcutsSheetProps {
	readonly bindings: readonly ShortcutBinding[]
	readonly staticShortcuts?: readonly StaticShortcutRow[]
}

const DEFAULT_NAVIGATION_SHORTCUTS: readonly StaticShortcutRow[] = [
	{ displayKey: "Arrow keys", description: "Pan the map", group: "Navigation" },
	{ displayKey: "Shift + Arrow", description: "Orbit and tilt camera", group: "Navigation" },
	{ displayKey: "+ / -", description: "Zoom in or out", group: "Navigation" },
	{ displayKey: "E / Q", description: "Raise or lower camera elevation", group: "Navigation" },
	{ displayKey: "Esc", description: "Close topmost menu, sheet, or card", group: "Search & Help" },
]

const GROUP_ORDER: readonly ShortcutGroup[] = ["Navigation", "Panels", "Search & Help"]

/**
 * Lists active map keyboard shortcuts grouped by category.
 *
 * @public
 */
export function ShortcutsSheet({
	bindings,
	staticShortcuts = DEFAULT_NAVIGATION_SHORTCUTS,
}: ShortcutsSheetProps): ReactNode {
	const rows: readonly StaticShortcutRow[] = [
		...staticShortcuts,
		...bindings.map((binding) => ({
			displayKey: binding.displayKey,
			description: binding.description,
			group: binding.group,
		})),
	]

	return (
		<div className="mw-map-shortcuts">
			{GROUP_ORDER.map((group) => {
				const items = rows.filter((row) => row.group === group)

				if (!items.length) return null

				return (
					<section key={group} className="mw-map-shortcuts__group" aria-label={group}>
						<h3 className="mw-map-shortcuts__heading">{group}</h3>
						<dl className="mw-map-shortcuts__list">
							{items.map((item) => (
								<div key={`${group}:${item.displayKey}:${item.description}`} className="mw-map-shortcuts__row">
									<dt className="mw-map-shortcuts__desc">{item.description}</dt>
									<dd className="mw-map-shortcuts__keys">
										<kbd className="mw-map-shortcuts__kbd">{item.displayKey}</kbd>
									</dd>
								</div>
							))}
						</dl>
					</section>
				)
			})}
		</div>
	)
}
