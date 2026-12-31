// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Re-exports the shared presentational components and hooks that both explorers are built from.
 *
 * No module in the root graph imports CSS, so the bare package import is Node-safe
 * and hosts load `@mailwoman/react/styles.css` themselves.
 */
export * from "#common"
/**
 * Re-exports `<MailwomanI18nProvider>`, `useMailwomanI18n`, and JSON-catalog locale helpers.
 */
export * from "#i18n"
/**
 * Re-exports `POIExplorer`, a POI-intent tester that needs no weights or network, with its related exports.
 */
export * from "#poi"
/**
 * Re-exports `PipelineExplorer`, a parse-and-resolve tester with model
 * and gazetteer access injected by the host.
 * It also exports the explorer's related declarations.
 */
export * from "#pipeline"
/**
 * Re-exports `useReleaseRuntime`, the Node-safe hook that loads a release manifest
 * and each selected version's assets through a host-injected loader.
 */
export * from "#runtime"

/**
 * Re-exports the map surface's types only, because its runtime lives behind the
 * `@mailwoman/react/map` subpath so that MapLibre stays out of the root import graph.
 */
export type {
	GeocoderRuntime,
	LngLatTuple,
	MapBias,
	MapCanvasExtraProps,
	MapCanvasProps,
	MapCanvasStyle,
	OverlaySpec,
	Suggestion,
	VersionOption,
} from "#map"
