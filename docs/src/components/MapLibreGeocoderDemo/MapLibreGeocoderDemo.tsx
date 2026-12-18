// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "#shared/maplibre/worker/index"
import BrowserOnly from "@docusaurus/BrowserOnly"
import { useColorMode } from "@docusaurus/theme-common"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { type CarmenGeoJSONFeature, MailwomanGeocoderControl, type MapLibreMapLike } from "@mailwoman/maplibre-geocoder"

import "@mailwoman/maplibre-geocoder/styles.css"
import clsx from "clsx"
import * as maplibregl from "maplibre-gl"

import "maplibre-gl/dist/maplibre-gl.css"
import { useEffect, useRef, useState, type ReactNode } from "react"

import { createDocsBasemapStyle } from "../../shared/maplibre/basemap.ts"
import { createDemoGeocoderProvider, DEMO_FEATURES } from "./fixtures.ts"

import styles from "./styles.module.css"

type DemoBackend = "local" | "live"

const PRESET_QUERIES = [
	{ label: "Empire State Building", query: "350 5th Ave, New York, NY 10118" },
	{ label: "10 Downing St", query: "10 Downing Street, London" },
	{ label: "Tokyo Tower", query: "Tokyo Tower" },
] as const

const INITIAL_CENTER: [number, number] = [-73.98566, 40.74844]
const INITIAL_ZOOM = 11

function createMinimalFallbackStyle(colorMode: "light" | "dark"): maplibregl.StyleSpecification {
	return {
		version: 8,
		sources: {},
		layers: [
			{
				id: "background",
				type: "background",
				paint: {
					"background-color": colorMode === "dark" ? "#141820" : "#eef2f6",
				},
			},
		],
	}
}

function supportsWebGL(): boolean {
	try {
		const canvas = document.createElement("canvas")

		return Boolean(canvas.getContext("webgl2") ?? canvas.getContext("webgl"))
	} catch {
		return false
	}
}

function MapLibreGeocoderCanvas(): ReactNode {
	const { colorMode } = useColorMode()

	const {
		i18n: { currentLocale },
	} = useDocusaurusContext()

	const mapContainerRef = useRef<HTMLDivElement | null>(null)
	const fallbackMountRef = useRef<HTMLDivElement | null>(null)
	const mapRef = useRef<maplibregl.Map | null>(null)
	const controlRef = useRef<MailwomanGeocoderControl | null>(null)
	const [backend, setBackend] = useState<DemoBackend>("local")
	const [selected, setSelected] = useState<CarmenGeoJSONFeature | null>(DEMO_FEATURES[0] ?? null)
	const [statusMessage, setStatusMessage] = useState<string | null>(null)
	const [webglUnavailable, setWebglUnavailable] = useState(() => !supportsWebGL())

	// Initialize the MapLibre map once and update its style when light or dark mode toggles.
	useEffect(() => {
		const container = mapContainerRef.current

		if (!container || webglUnavailable) return

		let map: maplibregl.Map

		try {
			map = new maplibregl.Map({
				container,
				style: createMinimalFallbackStyle(colorMode),
				center: INITIAL_CENTER,
				zoom: INITIAL_ZOOM,
				attributionControl: false,
			})
		} catch {
			queueMicrotask(() => setWebglUnavailable(true))

			return
		}

		map.on("error", () => {
			// Keep the interactive control responsive if remote basemap tiles are unreachable.
		})

		map.addControl(new maplibregl.NavigationControl({ showCompass: false }), "bottom-right")
		mapRef.current = map

		return () => {
			map.remove()
			mapRef.current = null
		}
		// eslint-disable-next-line react-hooks/exhaustive-deps -- map mounts once; style updates run below
	}, [webglUnavailable])

	// Sync light/dark theme onto the map basemap style.
	useEffect(() => {
		const map = mapRef.current

		if (!map) return

		try {
			map.setStyle(
				backend === "live"
					? createDocsBasemapStyle({ lang: currentLocale, colorMode, variant: "guide" })
					: createMinimalFallbackStyle(colorMode)
			)
		} catch {
			// Ignore style transitions while map is tearing down.
		}
	}, [colorMode, backend, currentLocale])

	// Mount or rebuild MailwomanGeocoderControl whenever the selected backend changes.
	useEffect(() => {
		const map = mapRef.current
		const fallbackHost = fallbackMountRef.current

		const control = new MailwomanGeocoderControl({
			...(backend === "live"
				? {
						mode: "native" as const,
						apiURL: "https://api.mailwoman.post/",
						autocompleteURL: "https://places.mailwoman.post/",
						includeTree: true,
					}
				: {
						mode: "custom" as const,
						provider: createDemoGeocoderProvider(),
					}),
			placeholder:
				backend === "live"
					? "Search live via api.mailwoman.post…"
					: "Try New York, Downing, Paris, Tokyo, Sydney, Berlin…",
			debounceMs: 80,
			minLength: 2,
			locale: currentLocale,
			maplibre: maplibregl,
			onResult(feature) {
				setSelected(feature)
				setStatusMessage(null)
			},
			onClear() {
				setSelected(null)
				setStatusMessage(null)
			},
			onError(error) {
				setStatusMessage(error.message)
			},
		})

		controlRef.current = control

		if (map && !webglUnavailable) {
			map.addControl(control, "top-left")

			return () => {
				try {
					map.removeControl(control)
				} catch {
					control.onRemove()
				}

				controlRef.current = null
			}
		}

		if (fallbackHost) {
			const fakeMap: MapLibreMapLike = {
				getCenter: () => ({ lng: INITIAL_CENTER[0], lat: INITIAL_CENTER[1] }),
			}

			const element = control.onAdd(fakeMap)
			fallbackHost.replaceChildren(element)

			return () => {
				control.onRemove()
				controlRef.current = null
			}
		}

		return undefined
	}, [backend, currentLocale, webglUnavailable])

	const runPreset = (query: string) => {
		void controlRef.current?.query(query)
	}

	const mailwoman = selected?.properties.mailwoman

	return (
		<div className={styles.demoShell} data-testid="maplibre-geocoder-demo">
			<div className={styles.toolbar}>
				<div className={styles.modeGroup} role="group" aria-label="Geocoder backend mode">
					<button
						type="button"
						className={clsx(styles.modeButton, backend === "local" && styles.modeButtonActive)}
						aria-pressed={backend === "local"}
						onClick={() => setBackend("local")}
					>
						Local demo index
					</button>
					<button
						type="button"
						className={clsx(styles.modeButton, backend === "live" && styles.modeButtonActive)}
						aria-pressed={backend === "live"}
						onClick={() => setBackend("live")}
					>
						Live hosted API
					</button>
				</div>

				<div className={styles.presetGroup} role="group" aria-label="Sample address queries">
					{PRESET_QUERIES.map((preset) => (
						<button
							key={preset.label}
							type="button"
							className={styles.presetButton}
							onClick={() => runPreset(preset.query)}
						>
							{preset.label}
						</button>
					))}
				</div>
			</div>

			<div className={styles.mapStage}>
				{!webglUnavailable && <div ref={mapContainerRef} className={styles.mapCanvas} />}
				{webglUnavailable && <div ref={fallbackMountRef} className={styles.fallbackMount} />}
			</div>

			<div className={styles.inspector} aria-live="polite">
				{statusMessage ? (
					<p className={styles.hint}>{statusMessage}</p>
				) : selected ? (
					<>
						<div className={styles.inspectorHeader}>
							<span className={styles.inspectorTitle}>{selected.place_name}</span>
							<span className={styles.inspectorCoords}>
								{selected.center[1].toFixed(5)}, {selected.center[0].toFixed(5)}
							</span>
						</div>
						<div className={styles.badges}>
							{mailwoman?.resolution_tier && <span className={styles.badge}>tier: {mailwoman.resolution_tier}</span>}
							{mailwoman?.epistemic_status && (
								<span className={styles.badge}>status: {mailwoman.epistemic_status}</span>
							)}
							{mailwoman?.placement && <span className={styles.badge}>placement: {mailwoman.placement}</span>}
							{mailwoman?.coordinate_source?.source && (
								<span className={styles.badge}>source: {mailwoman.coordinate_source.source}</span>
							)}
						</div>
						{mailwoman?.components && Object.keys(mailwoman.components).length > 0 && (
							<p className={styles.hint}>
								Components:{" "}
								{Object.entries(mailwoman.components)
									.map(([tag, value]) => `${tag}=${value}`)
									.join(" · ")}
							</p>
						)}
					</>
				) : (
					<p className={styles.hint}>
						Type an address or place in the search box above, use ArrowDown and Enter to select a suggestion, or pick a
						sample query.
					</p>
				)}
			</div>
		</div>
	)
}

/**
 * Interactive MapLibre GL JS demo mounting {@link MailwomanGeocoderControl}.
 */
export function MapLibreGeocoderDemo(): ReactNode {
	return (
		<BrowserOnly
			fallback={
				<div className={styles.demoShell}>
					<div className={styles.placeholder}>Loading interactive MapLibre geocoder control…</div>
				</div>
			}
		>
			{() => <MapLibreGeocoderCanvas />}
		</BrowserOnly>
	)
}
