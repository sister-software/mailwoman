// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import { prettyJSON } from "@mailwoman/core/values/json"
import Heading from "@theme/Heading"
import clsx from "clsx"
import { useCallback, useId, useRef, useState, type FormEvent, type ReactNode } from "react"

import { KIND_LABELS, PLAYGROUND_PRESETS, TAG_LABELS, type PlaygroundChip, type PlaygroundPreset } from "./presets.ts"
import { isEngineLoaded, parseInBrowser } from "./runtime.ts"

import styles from "./styles.module.css"

const PERCENT_SCALE = 100
const MIN_DISPLAY_MS = 0.1
const DEFAULT_LOADING_PERCENT = 18

export interface ParserPlaygroundProps {
	/**
	 * Optional section heading rendered above the widget.
	 */
	heading?: string
	/**
	 * Optional short lead sentence under the heading.
	 */
	lead?: string
	/**
	 * Compact layout for embedding inside feature pages without a full-bleed band.
	 */
	compact?: boolean
}

type ExecutionMode = "preset" | "loading" | "live" | "error"

function formatTagLabel(tag: string): string {
	return TAG_LABELS[tag] ?? tag.replaceAll("_", " ")
}

function formatKindLabel(kind: string): string {
	return KIND_LABELS[kind] ?? kind.replaceAll("_", " ")
}

function formatElapsed(ms: number): string {
	if (ms < MIN_DISPLAY_MS) {
		return "< 0.1 ms"
	}

	return `${ms.toFixed(1)} ms`
}

/**
 * Interactive browser-WASM address parser playground.
 *
 * Precomputed chips render immediately for six presets with zero network calls.
 * A text edit or Run live click loads the packed neural parser in the tab.
 */
export function ParserPlayground({
	heading = "Try the address parser right in your browser",
	lead = "Click an example below or type any messy address. Live runs download the 22 MB global model once and execute entirely inside this browser tab with zero API calls.",
	compact = false,
}: ParserPlaygroundProps): ReactNode {
	const inputID = useId()
	const initialPreset = PLAYGROUND_PRESETS[0]

	const [input, setInput] = useState(initialPreset.input)
	const [activePresetID, setActivePresetID] = useState<string | null>(initialPreset.id)
	const [mode, setMode] = useState<ExecutionMode>("preset")
	const [chips, setChips] = useState<readonly PlaygroundChip[]>(initialPreset.chips)
	const [kind, setKind] = useState<string>(initialPreset.kind)
	const [note, setNote] = useState<string>(initialPreset.note)
	const [progressMessage, setProgressMessage] = useState<string>("")
	const [progressFraction, setProgressFraction] = useState<number | null>(null)
	const [errorMessage, setErrorMessage] = useState<string | null>(null)
	const [liveMeta, setLiveMeta] = useState<{ elapsedMs: number; version: string; backend: string } | null>(null)
	const runSeqRef = useRef(0)

	const runLiveParse = useCallback(async (text: string) => {
		const trimmed = text.trim()

		if (!trimmed.length) {
			setChips([])
			setKind("non_address")
			setNote("Type or paste an address to parse it locally in WebAssembly.")
			setErrorMessage(null)

			return
		}

		const seq = ++runSeqRef.current
		setMode("loading")
		setErrorMessage(null)
		setProgressMessage(isEngineLoaded() ? "Running local WASM parser…" : "Loading 22 MB global model…")
		setProgressFraction(null)

		try {
			const output = await parseInBrowser(trimmed, {
				onMessage: (message) => {
					if (runSeqRef.current === seq) {
						setProgressMessage(message)
					}
				},
				onFraction: (fraction) => {
					if (runSeqRef.current === seq) {
						setProgressFraction(fraction)
					}
				},
			})

			if (runSeqRef.current !== seq) {
				return
			}

			setChips(output.chips)
			setKind(output.kind)
			setLiveMeta({ elapsedMs: output.elapsedMs, version: output.version, backend: output.backend })

			setNote(
				output.kind === "non_address"
					? "Abstained locally in this browser tab: input looks like free text rather than a postal address."
					: "Parsed locally inside your browser tab with the Rust WebAssembly SIMD kernel. Zero address bytes left your device."
			)

			setMode("live")
		} catch (error: unknown) {
			if (runSeqRef.current !== seq) {
				return
			}

			const detail = error instanceof Error ? error.message : "Could not initialize the browser parser."
			setErrorMessage(detail)
			setMode("error")
		}
	}, [])

	const handleSelectPreset = useCallback(
		(preset: PlaygroundPreset) => {
			setInput(preset.input)
			setActivePresetID(preset.id)
			setErrorMessage(null)

			if (isEngineLoaded()) {
				void runLiveParse(preset.input)

				return
			}

			setChips(preset.chips)
			setKind(preset.kind)
			setNote(preset.note)
			setLiveMeta(null)
			setMode("preset")
		},
		[runLiveParse]
	)

	const handleSubmit = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault()
			void runLiveParse(input)
		},
		[input, runLiveParse]
	)

	const structuredJSON = prettyJSON({
		kind,
		components: Object.fromEntries(chips.map((chip) => [chip.tag, chip.value])),
	}).trimEnd()

	const progressPercent = progressFraction != null ? Math.round(progressFraction * PERCENT_SCALE) : null

	return (
		<div className={clsx(styles.playground, compact && styles.playgroundCompact)}>
			<div className={styles.header}>
				<div>
					<span className={styles.eyebrow}>Live browser parser · Zero API key</span>
					<Heading as={compact ? "h2" : "h2"} className={styles.heading}>
						{heading}
					</Heading>
					<p className={styles.lead}>{lead}</p>
				</div>
				<div className={styles.statusBadges} aria-live="polite">
					{mode === "live" && liveMeta ? (
						<>
							<span className={clsx(styles.badge, styles.badgeLive)}>
								WASM live · {formatElapsed(liveMeta.elapsedMs)}
							</span>
							<span className={styles.badge}>0 network requests</span>
						</>
					) : mode === "loading" ? (
						<span className={clsx(styles.badge, styles.badgeLoading)}>
							{progressPercent != null ? `Downloading model (${progressPercent}%)` : "Loading WASM…"}
						</span>
					) : (
						<span className={styles.badge}>Instant preview · Click Run live for WASM</span>
					)}
				</div>
			</div>

			<div className={styles.presets} role="group" aria-label="Sample addresses">
				{PLAYGROUND_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						className={clsx(styles.presetBtn, activePresetID === preset.id && styles.presetBtnActive)}
						onClick={() => handleSelectPreset(preset)}
					>
						{preset.label}
					</button>
				))}
			</div>

			<form className={styles.form} onSubmit={handleSubmit}>
				<label htmlFor={inputID} className={styles.srOnly}>
					Address to parse locally in WebAssembly
				</label>
				<input
					id={inputID}
					type="text"
					className={styles.input}
					value={input}
					onChange={(event) => {
						setInput(event.target.value)
						setActivePresetID(null)
					}}
					placeholder="Paste any free-form address (US, UK, German, Japanese, PO box, or junk)…"
					autoComplete="off"
					spellCheck={false}
				/>
				<button type="submit" className={clsx("button button--primary", styles.runBtn)} disabled={mode === "loading"}>
					{mode === "loading" ? "Loading…" : isEngineLoaded() ? "Parse locally" : "Run live in browser (WASM)"}
				</button>
			</form>

			{mode === "loading" && (
				<div className={styles.progressBarWrap} role="status" aria-live="polite">
					<div className={styles.progressMeta}>
						<span>{progressMessage}</span>
						{progressPercent != null && <span>{progressPercent}%</span>}
					</div>
					<div className={styles.progressTrack}>
						<div className={styles.progressFill} style={{ width: `${progressPercent ?? DEFAULT_LOADING_PERCENT}%` }} />
					</div>
				</div>
			)}

			{errorMessage != null && (
				<p className={styles.errorBanner} role="alert">
					Could not load the browser model ({errorMessage}). You can still run the parser locally via{" "}
					<code>npx mailwoman parse</code>.
				</p>
			)}

			<div className={styles.outputGrid}>
				<div className={styles.chipsPanel}>
					<div className={styles.panelHead}>
						<span className={styles.panelLabel}>Extracted components</span>
						<span className={clsx(styles.kindPill, kind === "non_address" && styles.kindPillAbstain)}>
							{formatKindLabel(kind)}
						</span>
					</div>

					{chips.length ? (
						<ul className={styles.chipList} aria-label="Parsed address fields">
							{chips.map((chip, index) => (
								<li key={`${chip.tag}-${chip.value}-${index}`} className={styles.chip}>
									<span className={styles.chipTag}>{formatTagLabel(chip.tag)}</span>
									<span className={styles.chipValue}>{chip.value}</span>
								</li>
							))}
						</ul>
					) : (
						<p className={styles.emptyChips}>
							No postal address components emitted. Mailwoman abstains rather than forcing non-address text into a
							street or city field.
						</p>
					)}

					<p className={styles.note}>{note}</p>
				</div>

				<div className={styles.jsonPanel}>
					<div className={styles.panelHead}>
						<span className={styles.panelLabel}>Structured output</span>
						<span className={styles.panelHint}>
							{liveMeta ? `v${liveMeta.version.replace(/^v/i, "")} · ${liveMeta.backend}` : "JSON shape"}
						</span>
					</div>
					<pre className={styles.jsonCode}>
						<code>{structuredJSON}</code>
					</pre>
				</div>
			</div>

			<div className={styles.footer}>
				<span>
					Need coordinates too? Pair the browser parser with local SQLite geocoding or try worldwide rooftop search on{" "}
					<Link to="https://earth.mailwoman.post/">Earth</Link>.
				</span>
				<Link to="/docs/guides/parse-in-browser" className={styles.footerLink}>
					Browser setup guide →
				</Link>
			</div>
		</div>
	)
}
