// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import { stringifyJSON } from "@mailwoman/core/values/json"
import Heading from "@theme/Heading"
import clsx from "clsx"
import {
	Fragment,
	useCallback,
	useEffect,
	useId,
	useRef,
	useState,
	type CSSProperties,
	type FormEvent,
	type ReactNode,
} from "react"

import { KIND_LABELS, PLAYGROUND_PRESETS, TAG_LABELS, type PlaygroundChip, type PlaygroundPreset } from "./presets.ts"
import { isEngineLoaded, parseInBrowser } from "./runtime.ts"

import styles from "./styles.module.css"

const PERCENT_SCALE = 100
const MIN_DISPLAY_MS = 0.1
const DEFAULT_LOADING_PERCENT = 18
const LIVE_DEBOUNCE_MS = 85
const COLD_DEBOUNCE_MS = 280
const CHIP_EXIT_MS = 170
const MAX_STAGGER_INDEX = 8
const STAGGER_STEP_MS = 32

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

interface AnimatedChip {
	readonly key: string
	readonly tag: string
	readonly value: string
	readonly state: "enter" | "steady" | "exit"
	readonly delayMs: number
}

function chipKey(chip: PlaygroundChip, occurrence: number): string {
	return `${chip.tag}:${chip.value}:${occurrence}`
}

function toKeyedChips(items: readonly PlaygroundChip[]): { key: string; tag: string; value: string }[] {
	const counts = new Map<string, number>()

	return items.map((chip) => {
		const base = `${chip.tag}:${chip.value}`
		const occurrence = counts.get(base) ?? 0
		counts.set(base, occurrence + 1)

		return { key: chipKey(chip, occurrence), tag: chip.tag, value: chip.value }
	})
}

function pruneExitingChips(items: readonly AnimatedChip[]): AnimatedChip[] {
	return items.filter((item) => item.state !== "exit")
}

function mergeAnimatedChips(
	previous: readonly AnimatedChip[],
	nextChips: readonly PlaygroundChip[]
): { merged: AnimatedChip[]; hasExiting: boolean } {
	const nextKeyed = toKeyedChips(nextChips)
	const nextKeys = new Set(nextKeyed.map((item) => item.key))
	const prevActive = pruneExitingChips(previous)
	const prevKeys = new Set(prevActive.map((item) => item.key))

	let enterIndex = 0

	const nextList: AnimatedChip[] = nextKeyed.map((item) => {
		if (prevKeys.has(item.key)) {
			return { ...item, state: "steady", delayMs: 0 }
		}

		const delayMs = Math.min(enterIndex, MAX_STAGGER_INDEX) * STAGGER_STEP_MS
		enterIndex += 1

		return { ...item, state: "enter", delayMs }
	})

	const exiting: AnimatedChip[] = prevActive
		.filter((item) => !nextKeys.has(item.key))
		.map((item) => ({ ...item, state: "exit", delayMs: 0 }))

	return { merged: [...nextList, ...exiting], hasExiting: Boolean(exiting.length) }
}

function formatTagLabel(tag: string): string {
	const fallback = TAG_LABELS[tag] ?? tag.replaceAll("_", " ")

	return translate({ id: `playground.tag.${tag}`, message: fallback })
}

function formatKindLabel(kind: string): string {
	const fallback = KIND_LABELS[kind] ?? kind.replaceAll("_", " ")

	return translate({ id: `playground.kind.${kind}`, message: fallback })
}

function formatElapsed(ms: number): string {
	if (ms < MIN_DISPLAY_MS) {
		return "< 0.1 ms"
	}

	return `${ms.toFixed(1)} ms`
}

function HighlightedJSON({ kind, chips }: { kind: string; chips: readonly PlaygroundChip[] }): ReactNode {
	const entries = chips.map((chip) => [chip.tag, chip.value] as const)

	return (
		<pre className={styles.jsonCode}>
			<code>
				<span className={styles.jsonPunct}>{"{"}</span>
				{"\n  "}
				<span className={styles.jsonKey}>&quot;kind&quot;</span>
				<span className={styles.jsonPunct}>{": "}</span>
				<span className={styles.jsonString}>{stringifyJSON(kind)}</span>
				<span className={styles.jsonPunct}>{","}</span>
				{"\n  "}
				<span className={styles.jsonKey}>&quot;components&quot;</span>
				<span className={styles.jsonPunct}>{": {"}</span>
				{entries.length ? (
					<>
						{"\n"}
						{entries.map(([tag, value], index) => (
							<Fragment key={`${tag}-${value}-${index}`}>
								{"    "}
								<span className={styles.jsonKey}>{stringifyJSON(tag)}</span>
								<span className={styles.jsonPunct}>{": "}</span>
								<span className={styles.jsonString}>{stringifyJSON(value)}</span>
								{index < entries.length - 1 ? <span className={styles.jsonPunct}>{","}</span> : null}
								{"\n"}
							</Fragment>
						))}
						{"  "}
					</>
				) : null}
				<span className={styles.jsonPunct}>{"}"}</span>
				{"\n"}
				<span className={styles.jsonPunct}>{"}"}</span>
			</code>
		</pre>
	)
}

/**
 * Interactive browser-WASM address parser playground.
 *
 * Precomputed chips render immediately for six presets with zero network calls.
 * Each keystroke parses live inside the browser tab via WebAssembly SIMD.
 */
export function ParserPlayground({ heading, lead, compact = false }: ParserPlaygroundProps): ReactNode {
	const resolvedHeading =
		heading ??
		translate({
			id: "playground.heading",
			message: "Try the address parser right in your browser",
		})

	const resolvedLead =
		lead ??
		translate({
			id: "playground.lead",
			message:
				"Click an example below or type any messy address. Live runs download the 22 MB global model once and execute entirely inside this browser tab with zero API calls.",
		})

	const loadingModelLabel = translate({
		id: "playground.loadingModel",
		message: "Loading 22 MB global model…",
	})

	const inputID = useId()
	const initialPreset = PLAYGROUND_PRESETS[0]

	const [input, setInput] = useState(initialPreset.input)
	const [activePresetID, setActivePresetID] = useState<string | null>(initialPreset.id)
	const [mode, setMode] = useState<ExecutionMode>("preset")
	const [chips, setChips] = useState<readonly PlaygroundChip[]>(initialPreset.chips)

	const [animatedChips, setAnimatedChips] = useState<readonly AnimatedChip[]>(() =>
		toKeyedChips(initialPreset.chips).map((item) => ({ ...item, state: "steady", delayMs: 0 }))
	)

	const [kind, setKind] = useState<string>(initialPreset.kind)
	const [isDownloading, setIsDownloading] = useState(false)
	const [progressMessage, setProgressMessage] = useState<string>("")
	const [progressFraction, setProgressFraction] = useState<number | null>(null)
	const [errorMessage, setErrorMessage] = useState<string | null>(null)
	const [liveMeta, setLiveMeta] = useState<{ elapsedMs: number; version: string; backend: string } | null>(null)

	const runSeqRef = useRef(0)
	const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)
	const exitTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	const transitionChips = useCallback((nextChips: readonly PlaygroundChip[]) => {
		setChips(nextChips)

		if (exitTimerRef.current != null) {
			clearTimeout(exitTimerRef.current)
			exitTimerRef.current = null
		}

		setAnimatedChips((previous) => {
			const { merged, hasExiting } = mergeAnimatedChips(previous, nextChips)

			if (hasExiting) {
				exitTimerRef.current = setTimeout(() => {
					setAnimatedChips(pruneExitingChips)
					exitTimerRef.current = null
				}, CHIP_EXIT_MS)
			}

			return merged
		})
	}, [])

	useEffect(
		() => () => {
			if (debounceRef.current != null) {
				clearTimeout(debounceRef.current)
			}

			if (exitTimerRef.current != null) {
				clearTimeout(exitTimerRef.current)
			}
		},
		[]
	)

	const runLiveParse = useCallback(
		async (text: string) => {
			const trimmed = text.trim()

			if (!trimmed.length) {
				runSeqRef.current += 1
				transitionChips([])
				setKind("non_address")
				setErrorMessage(null)

				return
			}

			const seq = ++runSeqRef.current
			const coldStart = !isEngineLoaded()

			if (coldStart) {
				setMode("loading")
				setIsDownloading(true)
				setProgressMessage(loadingModelLabel)
				setProgressFraction(null)
			}

			setErrorMessage(null)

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

				transitionChips(output.chips)
				setKind(output.kind)
				setLiveMeta({ elapsedMs: output.elapsedMs, version: output.version, backend: output.backend })
				setIsDownloading(false)
				setMode("live")
			} catch (error: unknown) {
				if (runSeqRef.current !== seq) {
					return
				}

				const detail =
					error instanceof Error
						? error.message
						: translate({
								id: "playground.initError",
								message: "Could not initialize the browser parser.",
							})

				setErrorMessage(detail)
				setIsDownloading(false)
				setMode("error")
			}
		},
		[loadingModelLabel, transitionChips]
	)

	const scheduleLiveParse = useCallback(
		(nextText: string) => {
			if (debounceRef.current != null) {
				clearTimeout(debounceRef.current)
			}

			const delay = isEngineLoaded() ? LIVE_DEBOUNCE_MS : COLD_DEBOUNCE_MS

			debounceRef.current = setTimeout(() => {
				debounceRef.current = null
				void runLiveParse(nextText)
			}, delay)
		},
		[runLiveParse]
	)

	const handleSelectPreset = useCallback(
		(preset: PlaygroundPreset) => {
			if (debounceRef.current != null) {
				clearTimeout(debounceRef.current)
				debounceRef.current = null
			}

			setInput(preset.input)
			setActivePresetID(preset.id)
			setErrorMessage(null)

			if (isEngineLoaded()) {
				void runLiveParse(preset.input)

				return
			}

			transitionChips(preset.chips)
			setKind(preset.kind)
			setLiveMeta(null)
			setMode("preset")
		},
		[runLiveParse, transitionChips]
	)

	const handleSubmit = useCallback(
		(event: FormEvent<HTMLFormElement>) => {
			event.preventDefault()

			if (debounceRef.current != null) {
				clearTimeout(debounceRef.current)
				debounceRef.current = null
			}

			void runLiveParse(input)
		},
		[input, runLiveParse]
	)

	const progressPercent = progressFraction != null ? Math.round(progressFraction * PERCENT_SCALE) : null

	return (
		<div className={clsx(styles.playground, compact && styles.playgroundCompact)}>
			<div className={styles.header}>
				<div>
					<Heading as="h2" className={styles.heading}>
						{resolvedHeading}
					</Heading>
					<p className={styles.lead}>{resolvedLead}</p>
				</div>
			</div>

			<div
				className={styles.presets}
				role="group"
				aria-label={translate({ id: "playground.presetsLabel", message: "Sample addresses" })}
			>
				{PLAYGROUND_PRESETS.map((preset) => (
					<button
						key={preset.id}
						type="button"
						className={clsx(styles.presetBtn, activePresetID === preset.id && styles.presetBtnActive)}
						onClick={() => handleSelectPreset(preset)}
					>
						{translate({ id: `playground.preset.${preset.id}`, message: preset.label })}
					</button>
				))}
			</div>

			<form className={styles.form} onSubmit={handleSubmit}>
				<label htmlFor={inputID} className={styles.srOnly}>
					<Translate id="playground.inputLabel">Address to parse locally in WebAssembly</Translate>
				</label>
				<input
					id={inputID}
					type="text"
					className={styles.input}
					value={input}
					onChange={(event) => {
						const next = event.target.value
						setInput(next)
						setActivePresetID(null)
						scheduleLiveParse(next)
					}}
					placeholder={translate({
						id: "playground.inputPlaceholder",
						message: "Paste or type any free-form address (US, UK, German, Japanese, PO box, or junk)…",
					})}
					autoComplete="off"
					spellCheck={false}
				/>
				<button type="submit" className={clsx("button button--primary", styles.runBtn)} disabled={isDownloading}>
					{isDownloading
						? translate({ id: "playground.buttonLoading", message: "Loading…" })
						: isEngineLoaded()
							? translate({ id: "playground.buttonParseLocally", message: "Parse locally" })
							: translate({ id: "playground.buttonRunWasm", message: "Run live in browser (WASM)" })}
				</button>
			</form>

			<div
				className={clsx(styles.progressReveal, isDownloading && styles.progressRevealOpen)}
				aria-hidden={!isDownloading}
			>
				<div className={styles.progressRevealInner}>
					<div className={styles.progressBarWrap} role="status" aria-live="polite">
						<div className={styles.progressMeta}>
							<span>{progressMessage || loadingModelLabel}</span>
							{progressPercent != null && <span>{progressPercent}%</span>}
						</div>
						<div className={styles.progressTrack}>
							<div
								className={styles.progressFill}
								style={{ width: `${progressPercent ?? DEFAULT_LOADING_PERCENT}%` }}
							/>
						</div>
					</div>
				</div>
			</div>

			{errorMessage != null && (
				<p className={styles.errorBanner} role="alert">
					<Translate
						id="playground.errorBanner"
						values={{
							detail: errorMessage,
							command: <code>npx mailwoman parse</code>,
						}}
					>
						{"Could not load the browser model ({detail}). You can still run the parser locally via {command}."}
					</Translate>
				</p>
			)}

			<div className={styles.outputGrid}>
				<div className={styles.chipsPanel}>
					<div className={styles.panelHead}>
						<span className={styles.panelLabel}>
							<Translate id="playground.extractedComponents">Extracted components</Translate>
						</span>
						<span className={clsx(styles.kindPill, kind === "non_address" && styles.kindPillAbstain)}>
							{formatKindLabel(kind)}
						</span>
					</div>

					{animatedChips.length ? (
						<ul
							className={styles.chipList}
							aria-label={translate({ id: "playground.parsedFieldsLabel", message: "Parsed address fields" })}
						>
							{animatedChips.map((chip) => (
								<li
									key={chip.key}
									className={clsx(
										styles.chip,
										chip.state === "enter" && styles.chipEnter,
										chip.state === "exit" && styles.chipExit
									)}
									style={chip.delayMs > 0 ? ({ "--chip-delay": `${chip.delayMs}ms` } as CSSProperties) : undefined}
								>
									<span className={styles.chipTag}>{formatTagLabel(chip.tag)}</span>
									<span className={styles.chipValue}>{chip.value}</span>
								</li>
							))}
						</ul>
					) : (
						<p className={styles.emptyChips}>
							<Translate id="playground.emptyChips">
								No postal address components emitted. Mailwoman abstains rather than forcing non-address text into a
								street or city field.
							</Translate>
						</p>
					)}

					<div className={styles.chipsFooter} aria-live="polite">
						{mode === "live" && liveMeta ? (
							<>
								<span className={clsx(styles.badge, styles.badgeLive)}>
									{translate(
										{ id: "playground.badgeLive", message: "WASM live · {elapsed}" },
										{ elapsed: formatElapsed(liveMeta.elapsedMs) }
									)}
								</span>
								<span className={styles.badge}>
									<Translate id="playground.badgeZeroNetwork">0 network requests</Translate>
								</span>
							</>
						) : isDownloading ? (
							<span className={clsx(styles.badge, styles.badgeLoading)}>
								{progressPercent != null
									? translate(
											{ id: "playground.badgeDownloading", message: "Downloading model ({percent}%)" },
											{ percent: String(progressPercent) }
										)
									: translate({ id: "playground.badgeLoadingWasm", message: "Loading WASM…" })}
							</span>
						) : (
							<span className={styles.badge}>
								<Translate id="playground.badgePreview">Preset preview · Type to run in browser</Translate>
							</span>
						)}
					</div>
				</div>

				<div className={styles.jsonPanel}>
					<div className={styles.panelHead}>
						<span className={styles.panelLabel}>
							<Translate id="playground.structuredOutput">Structured output</Translate>
						</span>
						<span className={styles.panelHint}>
							{liveMeta
								? `v${liveMeta.version.replace(/^v/i, "")} · ${liveMeta.backend}`
								: translate({ id: "playground.jsonShape", message: "JSON shape" })}
						</span>
					</div>
					<HighlightedJSON kind={kind} chips={chips} />
				</div>
			</div>

			<div className={styles.footer}>
				<p className={styles.footerText}>
					<Translate
						id="playground.footerText"
						values={{
							earthLink: <Link to="https://earth.mailwoman.post/">Earth</Link>,
						}}
					>
						{
							"Need coordinates too? Pair the browser parser with local SQLite geocoding or try worldwide rooftop search on {earthLink}."
						}
					</Translate>
				</p>
				<Link to="/guides/parse-in-browser" className={styles.footerLink}>
					<Translate id="playground.footerLink">Browser setup guide →</Translate>
				</Link>
			</div>
		</div>
	)
}
