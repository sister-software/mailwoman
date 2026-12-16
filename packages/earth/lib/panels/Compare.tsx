// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   `<Compare>` — the host-side compare panel, injected into the geocoder via `GeocoderPanels.compare`.
 *
 *   The package owns only the compare toggle and version selection (`useCompareState`).
 *   This component spawns a dedicated Parser Web Worker for the comparison release under
 *   `guardHeavyPhase(HeavyPhase.Model)` and `verifyingFetch`, re-parses the current
 *   input whenever the primary result changes, and terminates the worker immediately
 *   when closed so its WASM heap returns to the browser.
 */

import { DEFAULT_LOCALE } from "@mailwoman/browser-runtime/classify"
import { silentAssetProgress } from "@mailwoman/browser-runtime/family-bundles"
import type { ReleaseInfo } from "@mailwoman/browser-runtime/manifest"
import type { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"
import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import type React from "react"
import { useEffect, useState } from "react"

import { HeavyPhase } from "#memory/crash-guard"
import { guardHeavyPhase } from "#memory/profile"
import { resolveNeuralWASMURL, spawnParserWorker } from "#runtime/parser/factory"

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
	 * The selectable releases (for the compare release's postcode-anchor and integrity metadata).
	 */
	releases: ReleaseInfo[]
}

/**
 * Fallback release descriptor when a compare version isn't listed in `releases`.
 */
function fallbackRelease(version: string): ReleaseInfo {
	return {
		version,
		label: version,
		description: "",
		modelSize: "?",
		tokenizerVocab: 0,
		steps: 0,
		hasFST: false,
		hasWOFDB: false,
	}
}

/**
 * Load a compare classifier in its own Parser Web Worker and re-parse the current input,
 * rendering the side-by-side `<VersionCompare>`.
 */
export const Compare: React.FC<CompareProps> = ({ primary, compareMode, compareVersion, primaryVersion, releases }) => {
	const [workerClient, setWorkerClient] = useState<ParserWorkerClient | null>(null)
	const [backend, setBackend] = useState<string>("")
	const [loading, setLoading] = useState(false)
	const [error, setError] = useState<string | null>(null)
	const [compareResult, setCompareResult] = useState<ParseResult | null>(null)

	// Load the compare classifier in a dedicated worker when compare mode and a compare version are active.
	useEffect(() => {
		if (!compareMode || !compareVersion) {
			// oxlint-disable-next-line react/set-state-in-effect -- A disabled comparison must clear its version-scoped worker state immediately.
			setWorkerClient(null)
			setCompareResult(null)
			setError(null)
			setBackend("")

			return
		}

		let cancelled = false
		const abortController = new AbortController()
		const client = spawnParserWorker()
		const release = releases.find((r) => r.version === compareVersion) ?? fallbackRelease(compareVersion)

		void (async () => {
			try {
				setWorkerClient(null)
				setCompareResult(null)
				setError(null)
				setLoading(true)
				setBackend("")

				const loaded = await guardHeavyPhase(HeavyPhase.Model, () =>
					client.loadRelease(release, silentAssetProgress(abortController.signal), {
						neuralWASMURL: resolveNeuralWASMURL(),
						locale: DEFAULT_LOCALE,
						includeFST: false,
						includeCalibration: false,
					})
				)

				if (cancelled) {
					client.terminate()

					return
				}

				setBackend(loaded.backend)
				setWorkerClient(client)
			} catch (caught) {
				if (cancelled) return
				client.terminate()
				setError(caught instanceof Error ? caught.message : String(caught))
			} finally {
				if (!cancelled) {
					setLoading(false)
				}
			}
		})()

		return () => {
			cancelled = true
			abortController.abort()
			client.terminate()
		}
	}, [compareMode, compareVersion, releases])

	// Re-parse the current input through the compare worker whenever the primary result changes.
	const primaryInput = primary?.input ?? null

	useEffect(() => {
		const client = workerClient

		if (!compareMode || !client || !primaryInput) {
			// oxlint-disable-next-line react/set-state-in-effect -- The prior result belongs to a classifier or input that's no longer active.
			setCompareResult(null)

			return
		}

		let cancelled = false

		void (async () => {
			try {
				const { tree, nodes, kindResult, timing } = await client.classify(primaryInput)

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
	}, [compareMode, primaryInput, workerClient])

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
