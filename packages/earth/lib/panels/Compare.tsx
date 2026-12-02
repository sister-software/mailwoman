// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Compare>` — the host-side compare panel, injected into the geocoder via `GeocoderPanels.compare`.
 *
 *   The package owns only the compare toggle + version selection (`useCompareState`);
 *   the second parse stays host-side by design, so this component loads its own compare
 *   classifier and re-parses the current input whenever the primary result changes —
 *   then renders the `<VersionCompare>` diff.
 */

import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import { DEFAULT_LOCALE, runClassifyStage, type SelectPairIndex } from "mailwoman/browser-runtime/classify"
import { fetchWithRetry } from "mailwoman/browser-runtime/fetch"
import {
	fetchPairIndexManifest,
	postcodeAnchorFilesOf,
	postcodePrefixFilesOf,
	type ReleaseInfo,
} from "mailwoman/browser-runtime/manifest"
import { neuralClassifierLoadURLs, PAIR_INDEX_VERSION } from "mailwoman/browser-runtime/resources"
import type { MailwomanClassifierLike } from "mailwoman/browser-runtime/types"
import type React from "react"
import { useEffect, useState } from "react"

import { VersionCompare } from "./VersionCompare/VersionCompare.tsx"

export interface CompareProps {
	/**
	 * The primary (left) parse result from the package's compare context.
	 */
	primary: ParseResult | null
	/**
	 * Whether compare mode is on.
	 */
	compareMode: boolean
	/**
	 * The version selected to compare against, or `null`.
	 */
	compareVersion: string | null
	/**
	 * The primary version label.
	 */
	primaryVersion: string
	/**
	 * The selectable releases (for the compare release's postcode-anchor assets).
	 */
	releases: ReleaseInfo[]
}

/**
 * A loaded comparison classifier and the pair-index selector its load returned.
 */
interface CompareClassifier {
	classifier: MailwomanClassifierLike
	selectPairIndex: SelectPairIndex | null
}

/**
 * Load a compare classifier + re-parse the current input, rendering the side-by-side `<VersionCompare>`.
 */
export const Compare: React.FC<CompareProps> = ({ primary, compareMode, compareVersion, primaryVersion, releases }) => {
	const [classifier, setClassifier] = useState<CompareClassifier | null>(null)
	const [backend, setBackend] = useState<string>("")
	const [loading, setLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [compareResult, setCompareResult] = useState<ParseResult | null>(null)

	// Load the compare classifier when compare mode + a compare version are active.
	// The load-state reset marks the lifecycle boundary for a different requested classifier.

	useEffect(() => {
		if (!compareMode || !compareVersion) {
			// oxlint-disable-next-line react/set-state-in-effect -- A disabled comparison must release its version-scoped classifier immediately.
			setClassifier(null)
			setCompareResult(null)
			setError(null)
			setBackend("")

			return
		}

		let cancelled = false
		const release = releases.find((r) => r.version === compareVersion)
		// The loaded classifier's wasm heap outlives the JavaScript object, so cleanup releases it explicitly.
		let releaseLoaded: (() => Promise<void>) | undefined

		void (async () => {
			try {
				setClassifier(null)
				setCompareResult(null)
				setError(null)
				setLoading(true)
				setBackend("")

				const { loadNeuralClassifierFromURLs } = await import("@mailwoman/neural/web/loader")

				// The same generation manifest the primary classifier read, served from the browser's cache.
				const pairIndexManifest = await fetchPairIndexManifest(PAIR_INDEX_VERSION)

				const {
					classifier: cls,
					diagnostics,
					selectPairIndexForText,
					release: releaseClassifier,
				} = (await loadNeuralClassifierFromURLs({
					...neuralClassifierLoadURLs(DEFAULT_LOCALE, compareVersion, {
						postcodeAnchors: postcodeAnchorFilesOf(release ?? null),
						pairIndexCountries: pairIndexManifest?.countries ?? [],
						postcodePrefixes: postcodePrefixFilesOf(release ?? null),
						splitEmbeddings: release?.splitEmbeddings,
						encoder: release?.encoder,
					}),
					fetchImpl: fetchWithRetry,
				})) as {
					classifier: unknown
					diagnostics?: { backend: string; modelBytes: number } | null
					selectPairIndexForText?: SelectPairIndex | null
					release?: () => Promise<void>
				}

				if (cancelled) {
					await releaseClassifier?.()

					return
				}

				releaseLoaded = releaseClassifier

				setBackend(
					diagnostics
						? `${diagnostics.backend} (${(diagnostics.modelBytes / 1024 / 1024).toFixed(0)} MB int8)`
						: "unknown"
				)

				setClassifier({
					classifier: cls as MailwomanClassifierLike,
					selectPairIndex: selectPairIndexForText ?? null,
				})
			} catch (caught) {
				if (cancelled) return
				setError(caught instanceof Error ? caught.message : String(caught))
			} finally {
				if (!cancelled) {
					setLoading(false)
				}
			}
		})()

		return () => {
			cancelled = true
			void releaseLoaded?.()
		}
	}, [compareMode, compareVersion, releases])

	// Re-parse the current input through the compare classifier whenever the primary result changes.
	const primaryInput = primary?.input ?? null

	useEffect(() => {
		const loaded = classifier

		if (!compareMode || !loaded || !primaryInput) {
			// oxlint-disable-next-line react/set-state-in-effect -- The prior result belongs to a classifier or input that's no longer active.
			setCompareResult(null)

			return
		}

		let cancelled = false

		void (async () => {
			try {
				// The shared classify front-half — the compare arm loads a classifier
				// and its pair indexes, so the FST and street-morphology deps stay unset.
				const { tree, nodes, kindResult, timing } = await runClassifyStage(primaryInput, {
					classifier: loaded.classifier,
					selectPairIndex: loaded.selectPairIndex,
				})

				if (cancelled) return

				setCompareResult({
					input: primaryInput,
					tree,
					nodes,
					resolved: null,
					candidates: [],
					kindResult,
					fstActive: false,
					fstProvenance: null,
					timing: { ...timing, resolve: null },
				})
			} catch (caught) {
				if (cancelled) return
				setError(caught instanceof Error ? caught.message : String(caught))
			}
		})()

		return () => {
			cancelled = true
		}
	}, [compareMode, primaryInput, classifier])

	if (!compareMode) return null

	return (
		<div>
			{loading ? <p className="mw-status">Loading {compareVersion} model…</p> : null}
			{backend && !loading ? (
				<span style={{ fontSize: "0.8rem", opacity: 0.7 }}>
					Compare backend: <code>{backend}</code>
				</span>
			) : null}
			{error ? <p className="mw-error">{error}</p> : null}
			{compareResult && primary ? (
				<VersionCompare
					primary={primary as ParseResult}
					compare={compareResult}
					primaryVersion={primaryVersion}
					compareVersion={compareVersion ?? "?"}
				/>
			) : null}
		</div>
	)
}
