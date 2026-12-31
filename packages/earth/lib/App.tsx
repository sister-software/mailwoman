// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `?runtime=fake` mounts the canned runtime the shell smoke and the stories use,
 *   so a deployment can be checked without a model download.
 */

import "maplibre-gl/dist/maplibre-gl.css"
import "@mailwoman/react/fonts.css"
import "@mailwoman/react/styles.css"
import "./styles/app.css"
import { EXAMPLE_ADDRESSES } from "@mailwoman/browser-runtime/classify"
import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import { MailwomanI18nProvider, resolveBrowserMailwomanLocale } from "@mailwoman/react/i18n"
import { Geocoder, type GeocoderPanels, type PlaceTarget } from "@mailwoman/react/map"
import { makeFakeGeocoderRuntime } from "@mailwoman/react/map/geocoder/fake-runtime"
import { ReachabilityProvider } from "@mailwoman/react/network/ReachabilityProvider"
import { useCallback, useEffect, useMemo, useState } from "react"

import { PRODUCTION_CONFIG } from "#config"
import { useMemoryProfile } from "#memory/profile"
import { pageTitle } from "#page-title"
import {
	cameraFromLocation,
	gazettePlaceFromPath,
	placeRefFromTarget,
	placeTargetFromSearch,
	queryFromSearch,
	Route,
	routeForPath,
	runtimeModeFromSearch,
	searchWithQuery,
} from "#routes"
import {
	BrowserRuntimeSlot,
	createLocalFallbackProvider,
	localFallbackPermitted,
	type LocalFallbackRuntime,
} from "#runtime/local-fallback"
import { DEFAULT_CENTER, useBrowserGeolocation } from "#runtime/use/browser-geolocation"
import { usePageScope } from "#runtime/use/gazetteer-reload"
import {
	type GeocoderRuntimeHandle,
	type GeocoderRuntimeOptions,
	useGeocoderRuntime,
	useHeadlessGeocoderRuntime,
} from "#runtime/use/geocoder-runtime"
import {
	type LocalFallback,
	remoteGeocoderHealthURL,
	remoteGeocoderURL,
	useRemoteGeocoderRuntime,
} from "#runtime/use/remote-geocoder-runtime"
import { useTraceRuntime } from "#runtime/use/trace-runtime"

import { GazettePage } from "./explorers/Gazette/GazettePage.tsx"
import { LiveModelVisualizer } from "./explorers/LiveModelVisualizer.tsx"
import { EarthFooter } from "./panels/EarthFooter.tsx"
import { useGeocoderPanels } from "./panels/GeocoderPanels.tsx"
import { ScreenshotMode } from "./panels/screenshot/ScreenshotMode.tsx"
import { SceneLookProvider } from "./scene/look/bridge.tsx"
import { SceneLookSync } from "./scene/look/SceneLookSync.tsx"
import { useScenePanels } from "./scene/look/useScenePanels.tsx"

import geocoderStyles from "./panels/geocoder.module.css"
import panelStyles from "./panels/panels.module.css"

const PRESETS = EXAMPLE_ADDRESSES.map((example) => ({ label: example.label, value: example.address }))

/**
 * The empty field's placeholder: an address, a place name, or any point shape the parser reads.
 */
const PLACEHOLDER = "Search an address, a place or coordinates"

function NotFound({ pathname }: { pathname: string }) {
	return (
		<section className="not-found" data-testid="not-found">
			<h1>Not here</h1>
			<p>
				<code>{pathname}</code> is not a page of Mailwoman Earth. <a href="/">Go to the geocoder.</a>
			</p>
		</section>
	)
}

/**
 * The map renders at the default center at once.
 *
 * The geolocation answer only moves the bias when it arrives, so no request
 * waits on the network before the first paint.
 */
function useRuntimeOptions(): GeocoderRuntimeOptions {
	const initialCenter = useBrowserGeolocation(PRODUCTION_CONFIG)
	const camera = cameraFromLocation(location.pathname, location.search)

	return {
		config: PRODUCTION_CONFIG,
		initialCenter: camera?.center ?? initialCenter ?? DEFAULT_CENTER,
		initialZoom: camera?.zoom ?? undefined,
	}
}

/**
 * The query the URL names, kept in step with the history: a submit records a new entry,
 * and the back and forward buttons restore the entry's query.
 */
interface URLQuery {
	query: string | null
	target: PlaceTarget | null
	/**
	 * Record a submitted query and optional place target as a history entry,
	 * or remove both for an emptied field.
	 */
	record: (query: string, target?: PlaceTarget | null) => void
}

function useURLQuery(): URLQuery {
	const [state, setState] = useState<{ query: string | null; target: PlaceTarget | null }>(() => ({
		query: queryFromSearch(location.search),
		target: placeTargetFromSearch(location.search),
	}))

	useEffect(() => {
		const onPopState = () =>
			setState({
				query: queryFromSearch(location.search),
				target: placeTargetFromSearch(location.search),
			})

		addEventListener("popstate", onPopState)

		return () => removeEventListener("popstate", onPopState)
	}, [])

	const record = useCallback((next: string, nextTarget?: PlaceTarget | null) => {
		const placeRef = placeRefFromTarget(nextTarget)

		writeQueryToURL(next, placeRef)

		setState({
			query: next.trim() === "" ? null : next,
			target: next.trim() === "" ? null : (nextTarget ?? null),
		})
	}, [])

	return { query: state.query, target: state.target, record }
}

function LocalGeocoder({ route, url }: { route: Route; url: URLQuery }) {
	const handle = useGeocoderRuntime(useRuntimeOptions())

	return <GeocoderView handle={handle} route={route} url={url} />
}

function RemoteGeocoder({ apiURL, route, url }: { apiURL: URL; route: Route; url: URLQuery }) {
	return (
		<ReachabilityProvider url={remoteGeocoderHealthURL(apiURL)}>
			<RemoteGeocoderView apiURL={apiURL} route={route} url={url} />
		</ReachabilityProvider>
	)
}

function RemoteGeocoderView({ apiURL, route, url }: { apiURL: URL; route: Route; url: URLQuery }) {
	const baseOptions = useRuntimeOptions()
	const pageScope = usePageScope(baseOptions.config.sqliteRuntimeBaseURL)
	const options = useMemo<GeocoderRuntimeOptions>(() => ({ ...baseOptions, pageScope }), [baseOptions, pageScope])
	const profile = useMemoryProfile()
	const [fallbackWanted, setFallbackWanted] = useState(false)
	const [browserRuntime] = useState(() => new BrowserRuntimeSlot())

	const fallback = useMemo<LocalFallback>(
		() => ({
			provider: createLocalFallbackProvider(browserRuntime.read, (result) => ({ result, engine: null })),
			request: () => setFallbackWanted(true),
		}),
		[browserRuntime]
	)

	const handle = useRemoteGeocoderRuntime(apiURL, options, fallback)

	return (
		<>
			{fallbackWanted && localFallbackPermitted(profile) ? (
				<BrowserFallbackRuntime options={options} onRuntime={browserRuntime.set} />
			) : null}
			<GeocoderView handle={handle} route={route} url={url} />
		</>
	)
}

/**
 * Loads the headless browser parser and resolver beside the hosted runtime and reports it to `onRuntime`.
 *
 * It renders no markup and skips map style and overlay hooks, reusing the hosted view's `pageScope`.
 * A hook cannot run conditionally, so the page mounts this component when the hosted API
 * first fails, and the model download starts then rather than on the cold load.
 */
function BrowserFallbackRuntime({
	options,
	onRuntime,
}: {
	options: Pick<GeocoderRuntimeOptions, "config" | "pageScope">
	onRuntime: (runtime: LocalFallbackRuntime | null) => void
}) {
	const runtime = useHeadlessGeocoderRuntime(options)

	useEffect(() => {
		onRuntime(runtime)

		return () => onRuntime(null)
	}, [runtime, onRuntime])

	return null
}

function GeocoderViewInner({ handle, route, url }: { handle: GeocoderRuntimeHandle; route: Route; url: URLQuery }) {
	const panels = useGeocoderPanels({ handle, debugDefault: route === Route.Debug })

	return (
		<Geocoder
			runtime={handle.runtime}
			panels={panels}
			// The URL's query pre-fills the field and is submitted.
			// A cold visit opens an empty field.
			defaultAddress={url.query ?? ""}
			placeholder={PLACEHOLDER}
			query={url.query}
			target={url.target}
			presets={PRESETS}
			// `/debug` exists to show the model's intermediate outputs, so it opens
			// the disclosure the default view collapses.
			developer={route === Route.Debug}
			onSubmitQuery={url.record}
			onResult={titleAfterResult}
		/>
	)
}

function GeocoderView({ handle, route, url }: { handle: GeocoderRuntimeHandle; route: Route; url: URLQuery }) {
	return (
		<SceneLookProvider>
			<GeocoderViewInner handle={handle} route={route} url={url} />
		</SceneLookProvider>
	)
}

/**
 * The tab reads as the matched place.
 */
function titleAfterResult(result: ParseResult | null): void {
	document.title = pageTitle(result?.resolved?.name ?? null)
}

/**
 * The trace workbench has no map.
 *
 * It loads only the classifier bundle needed for `traceParse`, skipping the geolocation request,
 * the map panels, and `CandidateLookupService` (`candidate.db` and `warmUp()`).
 */
function TracePage({ query }: { query: string | null }) {
	const handle = useTraceRuntime()

	return (
		<div className="trace">
			<LiveModelVisualizer
				traceParse={handle.traceParse}
				supportsTrace={handle.supportsTrace}
				ready={handle.ready}
				loadingProgress={handle.loadingProgress}
				errorMessage={handle.errorMessage}
				initialText={query}
				onTextTraced={replaceQueryInURL}
			/>
		</div>
	)
}

/**
 * Each submitted query is a history entry, as on Google Maps, so the back
 * button returns to the previous search.
 *
 * An emptied field isn't a search, so it rewrites the entry instead, and a query
 * equal to the URL's leaves the history as it is.
 */
function writeQueryToURL(query: string, placeRef?: string | null): void {
	const next = searchWithQuery(new URL(location.href), query, placeRef)

	if (next === `${location.pathname}${location.search}${location.hash}`) return

	if (query.trim() === "") {
		history.replaceState(history.state, "", next)
	} else {
		history.pushState(history.state, "", next)
	}
}

/**
 * The trace workbench writes the traced text on every keystroke, so it rewrites the entry
 * rather than adding one per keystroke.
 */
function replaceQueryInURL(query: string): void {
	history.replaceState(history.state, "", searchWithQuery(new URL(location.href), query))
}

/**
 * The app's identity and source credits belong to the page rather than the runtime,
 * so the canned runtime shows the same footer as the real one.
 */
const IDENTITY_PANELS: GeocoderPanels = {
	footer: <EarthFooter />,
	screenshot: ({ map, cleanChrome, onCleanChromeChange, onClose }) => (
		<ScreenshotMode map={map} cleanChrome={cleanChrome} onCleanChromeChange={onCleanChromeChange} onClose={onClose} />
	),
}

function FakeGeocoderInner({ query }: { query: string | null }) {
	const runtime = useMemo(() => makeFakeGeocoderRuntime(), [])
	const extraPanels = useScenePanels()

	const panels = useMemo<GeocoderPanels>(
		() => ({
			...IDENTITY_PANELS,
			extraPanels,
			mapControls: <SceneLookSync />,
		}),
		[extraPanels]
	)

	return (
		<Geocoder
			runtime={runtime}
			panels={panels}
			defaultAddress={query ?? ""}
			placeholder={PLACEHOLDER}
			presets={PRESETS}
		/>
	)
}

function FakeGeocoder({ query }: { query: string | null }) {
	return (
		<SceneLookProvider>
			<FakeGeocoderInner query={query} />
		</SceneLookProvider>
	)
}

export function App() {
	const locale = useMemo(() => resolveBrowserMailwomanLocale(), [])
	const route = routeForPath(location.pathname)
	const url = useURLQuery()
	const { query } = url
	const mode = runtimeModeFromSearch(location.search)
	const apiURL = remoteGeocoderURL(PRODUCTION_CONFIG)

	if (!route)
		return (
			<MailwomanI18nProvider locale={locale}>
				<NotFound pathname={location.pathname} />
			</MailwomanI18nProvider>
		)

	// The gazette reads the gazetteer without the classifier and has no canned runtime, so it ignores the runtime mode.
	if (route === Route.Gazette) {
		return (
			<MailwomanI18nProvider locale={locale}>
				<main className={`${panelStyles.demoRoot} ${geocoderStyles.geocoderRoot}`} data-route={route}>
					<div className="gazette">
						<GazettePage config={PRODUCTION_CONFIG} query={query} place={gazettePlaceFromPath(location.pathname)} />
					</div>
				</main>
			</MailwomanI18nProvider>
		)
	}

	return (
		<MailwomanI18nProvider locale={locale}>
			<main className={`${panelStyles.demoRoot} ${geocoderStyles.geocoderRoot}`} data-route={route} data-runtime={mode}>
				{mode === "fake" ? (
					<FakeGeocoder query={query} />
				) : route === Route.Trace ? (
					<TracePage query={query} />
				) : apiURL ? (
					<RemoteGeocoder apiURL={apiURL} route={route} url={url} />
				) : (
					<LocalGeocoder route={route} url={url} />
				)}
			</main>
		</MailwomanI18nProvider>
	)
}
