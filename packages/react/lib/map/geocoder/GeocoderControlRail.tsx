// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Right-edge map control rail combining built-in geocoder sheet buttons, host-injected
 * `extraPanels` groups, geolocation control, and the live compass.
 */

import type { ReactNode } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import { useMapBearing } from "#map/camera/useMapBearing"
import { formatShortcutTitle } from "#map/keyboard/keymap"
import type { MapPanelEntry } from "#map/types"

import { MapCompass } from "../chrome/MapCompass.tsx"
import { MapControlButton, MapControlGroup, MapControlStack } from "../chrome/MapControlStack.tsx"

/**
 * Built-in side sheets owned by {@link GeocoderControls}.
 */
export type BuiltinSheet = "about" | "examples" | "layers" | "developer" | "shortcuts"

/**
 * Active side sheet state, unifying built-in and host-injected `extraPanels`.
 */
export type ActiveSheet =
	| { readonly kind: "builtin"; readonly name: BuiltinSheet }
	| { readonly kind: "extra"; readonly id: string }
	| null

/**
 * Props for {@link GeocoderControlRail}.
 */
export interface GeocoderControlRailProps {
	readonly map: MapInstance | null
	readonly activeSheet: ActiveSheet
	readonly sideSheetID: string
	readonly drawerRaised: boolean
	readonly hasExamples: boolean
	readonly hasLayers: boolean
	readonly hasScreenshot: boolean
	readonly screenshotActive: boolean
	readonly extraPanels: readonly MapPanelEntry[]
	readonly locationControl?: ReactNode
	readonly buttonRef: (key: string) => (element: HTMLButtonElement | null) => () => void
	readonly onToggleBuiltin: (name: BuiltinSheet) => void
	readonly onToggleExtra: (id: string) => void
	readonly onToggleScreenshot: () => void
}

const PANEL_GROUP_ORDER = ["scene", "lookdev", "tools"] as const

/**
 * Isolates map rotation subscriptions so heading updates re-render only the compass button.
 */
function LiveMapCompass({ map }: { readonly map: MapInstance | null }): ReactNode {
	const { bearing, resetNorth } = useMapBearing(map)

	return <MapCompass bearing={bearing} onResetNorth={resetNorth} />
}

/**
 * Renders the unified map-control rail with grouped built-in and host-injected panel buttons.
 */
export function GeocoderControlRail({
	map,
	activeSheet,
	sideSheetID,
	drawerRaised,
	hasExamples,
	hasLayers,
	hasScreenshot,
	screenshotActive,
	extraPanels,
	locationControl,
	buttonRef,
	onToggleBuiltin,
	onToggleExtra,
	onToggleScreenshot,
}: GeocoderControlRailProps): ReactNode {
	const groupedExtras = PANEL_GROUP_ORDER.map((group) => ({
		group,
		entries: extraPanels.filter((entry) => (entry.group ?? "tools") === group),
	})).filter((bucket) => bucket.entries.length > 0)

	const isBuiltinOpen = (name: BuiltinSheet): boolean => activeSheet?.kind === "builtin" && activeSheet.name === name
	const isExtraOpen = (id: string): boolean => activeSheet?.kind === "extra" && activeSheet.id === id

	return (
		<MapControlStack
			id="mw-map-controls"
			label="Map controls"
			className={drawerRaised ? "mw-map-control-stack--drawer-open" : undefined}
		>
			<MapControlGroup>
				<MapControlButton
					ref={buttonRef("builtin:about")}
					label="About this geocoder"
					disclosure={{ expanded: isBuiltinOpen("about"), controlsID: sideSheetID }}
					onPress={() => onToggleBuiltin("about")}
				>
					<span aria-hidden="true">i</span>
				</MapControlButton>

				{hasExamples ? (
					<MapControlButton
						ref={buttonRef("builtin:examples")}
						label="Example addresses"
						disclosure={{ expanded: isBuiltinOpen("examples"), controlsID: sideSheetID }}
						onPress={() => onToggleBuiltin("examples")}
					>
						<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
							<path
								d="M5 3.5h10a1 1 0 0 1 1 1v12.5l-6-3.4-6 3.4V4.5a1 1 0 0 1 1-1Z"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.6"
								strokeLinejoin="round"
							/>
						</svg>
					</MapControlButton>
				) : null}

				{hasLayers ? (
					<MapControlButton
						ref={buttonRef("builtin:layers")}
						label="Map layers"
						title={formatShortcutTitle("Map layers", "L")}
						disclosure={{ expanded: isBuiltinOpen("layers"), controlsID: sideSheetID }}
						onPress={() => onToggleBuiltin("layers")}
					>
						<span aria-hidden="true">≡</span>
					</MapControlButton>
				) : null}

				{hasScreenshot ? (
					<MapControlButton
						label="Screenshot mode"
						title={formatShortcutTitle("Screenshot mode", "S")}
						active={screenshotActive}
						onPress={onToggleScreenshot}
					>
						<svg viewBox="0 0 20 20" width="16" height="16" aria-hidden="true" focusable="false">
							<path
								d="M3.5 6.5h2.2l1.2-1.8h6.2l1.2 1.8h2.2a1 1 0 0 1 1 1v7a1 1 0 0 1-1 1h-13a1 1 0 0 1-1-1v-7a1 1 0 0 1 1-1Z"
								fill="none"
								stroke="currentColor"
								strokeWidth="1.5"
								strokeLinejoin="round"
							/>
							<circle cx="10" cy="11" r="2.6" fill="none" stroke="currentColor" strokeWidth="1.5" />
						</svg>
					</MapControlButton>
				) : null}

				<MapControlButton
					ref={buttonRef("builtin:developer")}
					label="Developer controls"
					disclosure={{ expanded: isBuiltinOpen("developer"), controlsID: sideSheetID }}
					onPress={() => onToggleBuiltin("developer")}
				>
					<span aria-hidden="true">⚙</span>
				</MapControlButton>

				<MapControlButton
					ref={buttonRef("builtin:shortcuts")}
					label="Keyboard shortcuts"
					title={formatShortcutTitle("Keyboard shortcuts", "?")}
					disclosure={{ expanded: isBuiltinOpen("shortcuts"), controlsID: sideSheetID }}
					onPress={() => onToggleBuiltin("shortcuts")}
				>
					<span aria-hidden="true">?</span>
				</MapControlButton>
			</MapControlGroup>

			{groupedExtras.map((bucket) => (
				<MapControlGroup key={bucket.group}>
					{bucket.entries.map((entry) => {
						const displayKey = entry.shortcut ? entry.shortcut.toUpperCase() : undefined

						return (
							<MapControlButton
								key={entry.id}
								ref={buttonRef(`extra:${entry.id}`)}
								label={entry.label}
								title={formatShortcutTitle(entry.title ?? entry.label, displayKey)}
								disclosure={{ expanded: isExtraOpen(entry.id), controlsID: sideSheetID }}
								onPress={() => onToggleExtra(entry.id)}
							>
								{entry.icon}
							</MapControlButton>
						)
					})}
				</MapControlGroup>
			))}

			{locationControl ? <MapControlGroup>{locationControl}</MapControlGroup> : null}

			<MapControlGroup className="mw-map-control-group--compass">
				<LiveMapCompass map={map} />
			</MapControlGroup>
		</MapControlStack>
	)
}
