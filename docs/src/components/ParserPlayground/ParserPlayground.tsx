// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import "@mailwoman/react/styles.css"
import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { AddressRibbonEditor } from "@mailwoman/react/pipeline/AddressRibbonEditor"
import Heading from "@theme/Heading"
import clsx from "clsx"
import {
	Fragment,
	useCallback,
	useEffect,
	useId,
	useMemo,
	useRef,
	useState,
	type FormEvent,
	type ReactNode,
} from "react"

import {
	buildPresetNodes,
	KIND_LABELS,
	PLAYGROUND_PRESETS,
	type PlaygroundChip,
	type PlaygroundPreset,
} from "./presets.ts"
import { isEngineLoaded, parseInBrowser } from "./runtime.ts"

import styles from "./styles.module.css"

const PERCENT_SCALE = 100
const DEFAULT_LOADING_PERCENT = 18
const LIVE_DEBOUNCE_MS = 85
const COLD_DEBOUNCE_MS = 280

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

function formatKindLabel(kind: string): string {
	const fallback = KIND_LABELS[kind] ?? kind.replaceAll("_", " ")

	return translate({ id: `playground.kind.${kind}`, message: fallback })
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
 * Precomputed annotations render immediately for six presets with zero network calls.
 * Each edit parses live inside the browser tab via WebAssembly SIMD.
 */
export function ParserPlayground({ heading, lead, compact = false }: ParserPlaygroundProps): ReactNode {
	const resolvedHeading =
		heading ??
		translate({
			id: "playground.heading",
			message: "Test the address parser in your browser",
		})

	const resolvedLead =
		lead ??
		translate({
			id: "playground.lead",
			message:
				"Choose an example or enter any address. Live runs load the 22 MB offline engine once and run inside your browser tab with no external calls.",
		})

	const loadingModelLabel = translate({
		id: "playground.loadingModel",
		message: "Loading 22 MB offline engine…",
	})

	const editorID = useId()
	const initialPreset = PLAYGROUND_PRESETS[0]

	const [input, setInput] = useState(initialPreset.input)
	const [activePresetID, setActivePresetID] = useState<string | null>(initialPreset.id)
	const [chips, setChips] = useState<readonly PlaygroundChip[]>(initialPreset.chips)
	const [nodes, setNodes] = useState<readonly ParsedComponent[]>(() => buildPresetNodes(initialPreset))
	const [annotatedInput, setAnnotatedInput] = useState(initialPreset.input)
	const [kind, setKind] = useState<string>(initialPreset.kind)
	const [isDownloading, setIsDownloading] = useState(false)
	const [progressMessage, setProgressMessage] = useState<string>("")
	const [progressFraction, setProgressFraction] = useState<number | null>(null)
	const [errorMessage, setErrorMessage] = useState<string | null>(null)

	const runSeqRef = useRef(0)
	const debounceRef = useRef<ReturnType<typeof setTimeout> | null>(null)

	useEffect(
		() => () => {
			if (debounceRef.current != null) {
				clearTimeout(debounceRef.current)
			}
		},
		[]
	)

	const runLiveParse = useCallback(
		async (text: string) => {
			const trimmed = text.trim()

			if (!trimmed.length) {
				runSeqRef.current += 1
				setChips([])
				setNodes([])
				setAnnotatedInput(text)
				setKind("non_address")
				setErrorMessage(null)

				return
			}

			const seq = ++runSeqRef.current
			const coldStart = !isEngineLoaded()

			if (coldStart) {
				setIsDownloading(true)
				setProgressMessage(loadingModelLabel)
				setProgressFraction(null)
			}

			setErrorMessage(null)

			try {
				const output = await parseInBrowser(text, {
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
				setNodes(output.nodes)
				setAnnotatedInput(text)
				setKind(output.kind)
				setIsDownloading(false)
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
			}
		},
		[loadingModelLabel]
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

			setChips(preset.chips)
			setNodes(buildPresetNodes(preset))
			setAnnotatedInput(preset.input)
			setKind(preset.kind)
		},
		[runLiveParse]
	)

	const handleEditorChange = useCallback(
		(next: string) => {
			setInput(next)
			setActivePresetID(null)
			scheduleLiveParse(next)
		},
		[scheduleLiveParse]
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

	const annotations = useMemo(
		() => (annotatedInput === input ? { input: annotatedInput, nodes } : null),
		[annotatedInput, input, nodes]
	)

	const progressPercent = progressFraction != null ? Math.round(progressFraction * PERCENT_SCALE) : null

	return (
		<div className={clsx(styles.root, compact && styles.rootCompact)}>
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
						className={clsx(styles.presetButton, activePresetID === preset.id && styles.presetButtonActive)}
						onClick={() => handleSelectPreset(preset)}
					>
						{translate({ id: `playground.preset.${preset.id}`, message: preset.label })}
					</button>
				))}
			</div>

			<form className={styles.editorForm} onSubmit={handleSubmit}>
				<div className={styles.editorField}>
					<AddressRibbonEditor
						id={editorID}
						value={input}
						onChange={handleEditorChange}
						annotations={annotations}
						label={translate({ id: "playground.inputLabel", message: "Address" })}
						placeholder={translate({
							id: "playground.inputPlaceholder",
							message: "Paste or type any free-form address (US, UK, German, Japanese, PO box, or junk)…",
						})}
						showLegend
					/>
				</div>
				<button type="submit" className={clsx("button button--primary", styles.submitButton)} disabled={isDownloading}>
					{isDownloading
						? translate({ id: "playground.buttonLoading", message: "Loading…" })
						: isEngineLoaded()
							? translate({ id: "playground.buttonParseLocally", message: "Parse locally" })
							: translate({ id: "playground.buttonRunWasm", message: "Run live in browser" })}
				</button>
			</form>

			<div
				className={clsx(styles.progressReveal, isDownloading && styles.progressRevealOpen)}
				aria-hidden={!isDownloading}
			>
				<div className={styles.progressRevealInner}>
					<div className={styles.progressBar} role="status" aria-live="polite">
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

			<div className={styles.outputSection}>
				<div className={styles.outputHeader}>
					<span className={styles.outputLabel}>
						<Translate id="playground.structuredOutput">Structured output</Translate>
					</span>
					<span className={clsx(styles.kindBadge, kind === "non_address" && styles.kindBadgeAbstain)}>
						{formatKindLabel(kind)}
					</span>
				</div>
				<div className={styles.outputBox}>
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
							"Need coordinates too? Pair the browser parser with offline geocoding or try worldwide rooftop search on {earthLink}."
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
