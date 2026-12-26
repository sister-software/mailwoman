// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Single side-sheet surface rendering whichever built-in or host-injected panel is open.
 *
 * Keeps `<MapSheet>` mounted synchronously while placing `<Suspense>` inside the sheet body
 * so lazy host panels never delay sheet presence or close controls.
 */

import { type ReactNode, Suspense } from "react"
import type { MapInstance } from "react-map-gl/maplibre"

import { cx } from "#common/cx"
import type { UseCompareState } from "#map/geocoder/useCompareState"
import type { ShortcutBinding } from "#map/keyboard/keymap"
import type { GeocoderPanels, GeocoderRuntime, MapPanelEntry, VersionOption } from "#map/types"

import { DebugInfo } from "../chrome/DebugInfo.tsx"
import { MapSheet } from "../chrome/MapSheet.tsx"
import { ShortcutsSheet } from "../keyboard/ShortcutsSheet.tsx"
import { CompareToggle } from "./CompareToggle.tsx"
import type { ActiveSheet } from "./GeocoderControlRail.tsx"
import { VersionPicker } from "./VersionPicker.tsx"

/**
 * Props for {@link GeocoderSideSheet}.
 */
export interface GeocoderSideSheetProps {
	readonly sideSheetID: string
	readonly activeSheet: ActiveSheet
	readonly map: MapInstance | null
	readonly runtime: GeocoderRuntime
	readonly panels: GeocoderPanels
	readonly extraPanels: readonly MapPanelEntry[]
	readonly shortcutBindings: readonly ShortcutBinding[]
	readonly chips: ReadonlyArray<{ readonly label: string; readonly value: string }>
	readonly currentQueryText: string
	readonly busy: boolean
	readonly versions: readonly VersionOption[]
	readonly compare: UseCompareState
	readonly onSelectVersion: (version: string) => void
	readonly onSelectExample: (value: string) => void
	readonly onClose: () => void
}

/**
 * Renders the currently open built-in or host-injected side sheet inside `<MapSheet>`.
 */
export function GeocoderSideSheet({
	sideSheetID,
	activeSheet,
	map,
	runtime,
	panels,
	extraPanels,
	shortcutBindings,
	chips,
	currentQueryText,
	busy,
	versions,
	compare,
	onSelectVersion,
	onSelectExample,
	onClose,
}: GeocoderSideSheetProps): ReactNode {
	if (!activeSheet) return null

	if (activeSheet.kind === "extra") {
		const entry = extraPanels.find((panel) => panel.id === activeSheet.id)

		if (!entry) return null

		const title = entry.title ?? entry.label
		const PanelComponent = entry.Component

		return (
			<MapSheet id={sideSheetID} title={title} onClose={onClose}>
				<Suspense key={entry.id} fallback={<p className="mw-map-sheet__hint">Loading {title}…</p>}>
					<PanelComponent map={map} onClose={onClose} />
				</Suspense>
			</MapSheet>
		)
	}

	if (activeSheet.name === "about") {
		return (
			<MapSheet id={sideSheetID} title="About" onClose={onClose}>
				{panels.header}
			</MapSheet>
		)
	}

	if (activeSheet.name === "shortcuts") {
		return (
			<MapSheet id={sideSheetID} title="Keyboard Shortcuts" onClose={onClose}>
				<ShortcutsSheet bindings={shortcutBindings} />
			</MapSheet>
		)
	}

	if (activeSheet.name === "examples") {
		return (
			<MapSheet id={sideSheetID} title="Examples" onClose={onClose}>
				<div className="mw-map-examples" role="group" aria-label="Example addresses">
					{chips.map((chip) => {
						const value = chip.value ?? chip.label
						const active = value === currentQueryText

						return (
							<button
								key={value}
								type="button"
								className={cx("mw-map-example-item", active && "mw-map-example-item--active")}
								aria-pressed={active}
								disabled={!runtime.ready || busy}
								onClick={() => onSelectExample(value)}
							>
								<span className="mw-map-example-item__label">{chip.label}</span>
								{chip.value && chip.value !== chip.label ? (
									<span className="mw-map-example-item__value">{chip.value}</span>
								) : null}
							</button>
						)
					})}
				</div>
			</MapSheet>
		)
	}

	if (activeSheet.name === "layers") {
		return (
			<MapSheet id={sideSheetID} title="Layers" onClose={onClose}>
				{panels.layers?.({ map })}
			</MapSheet>
		)
	}

	return (
		<MapSheet id={sideSheetID} title="Developer" onClose={onClose}>
			{panels.releaseInfo ? (
				<div className="mw-map-sheet__row">
					<span className="mw-map-sheet__label">This release</span>
					{panels.releaseInfo}
				</div>
			) : null}

			<div className="mw-map-sheet__row">
				<VersionPicker
					versions={versions}
					selected={runtime.selectedVersion ?? null}
					onSelect={onSelectVersion}
					disabled={busy}
				/>
			</div>

			<div className="mw-map-sheet__row">
				<span className="mw-map-sheet__label">Debug info</span>
				<DebugInfo
					activeBackend={runtime.activeBackend}
					selectedVersion={runtime.selectedVersion}
					ready={runtime.ready}
				/>
			</div>

			<div className="mw-map-sheet__row">
				<CompareToggle
					versions={versions}
					primaryVersion={runtime.selectedVersion ?? null}
					compareMode={compare.compareMode}
					onCompareModeChange={compare.setCompareMode}
					compareVersion={compare.compareVersion}
					onCompareVersionChange={compare.setCompareVersion}
					disabled={busy}
				/>
			</div>

			{panels.developerExtras}
		</MapSheet>
	)
}
