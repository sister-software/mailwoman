// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Headless state machine for address parsing and resolution.
 *
 * It owns query text, single-flight scheduling, revision and model checks,
 * delayed busy status, result state, and candidate selection.
 * It delegates inference to the injected {@link PipelineRuntime}.
 */

import type { ParseResult, ResolvedPlaceView } from "@mailwoman/core/pipeline/client-result"
import { useCallback, useEffect, useLayoutEffect, useRef, useState } from "react"

import type { PipelineRuntime } from "#pipeline/types"

/**
 * Default delay in milliseconds before `slowBusy` becomes true for an in-flight parse.
 */
const DEFAULT_SLOW_PARSE_DELAY_MS = 250

/**
 * The runtime, starting text, and scheduling options for {@link useParsePipeline}.
 */
export interface UseParsePipelineOptions {
	runtime: PipelineRuntime
	defaultText: string
	/**
	 * Identifies the active model selection.
	 *
	 * A new value invalidates pending parses and clears stale results.
	 */
	modelKey?: string | null
	/**
	 * When true, committed edits via `setText` schedule parses immediately.
	 *
	 * When the runtime becomes ready, it parses the current non-blank text automatically.
	 *
	 * @defaultValue `false`
	 */
	live?: boolean
	/**
	 * Delay in milliseconds before `slowBusy` becomes true while a parse is running.
	 *
	 * @defaultValue `250`
	 */
	slowParseDelayMs?: number
}

/**
 * The state and handlers that {@link useParsePipeline} returns.
 */
export interface UseParsePipeline {
	text: string
	setText: (text: string) => void
	busy: boolean
	/**
	 * Becomes true only after `busy` stays active longer than `slowParseDelayMs`.
	 * That delay avoids spinner flashes during fast edits.
	 */
	slowBusy: boolean
	/**
	 * 0-based index into `runtime.parseStageLabels`; -1 when idle.
	 */
	parseStage: number
	result: ParseResult | null
	/**
	 * True when `result` belongs to the current text revision and model selection.
	 */
	isResultCurrent: boolean
	parseError: string | null
	selectedCandidateIndex: number
	selectCandidate: (index: number) => void
	/**
	 * The currently-selected candidate (falls back to the first), or null.
	 */
	selectedCandidate: ResolvedPlaceView | null
	/**
	 * Parse and resolve the current text, safe to bind to a form's `onSubmit`.
	 *
	 * Pass `query` to submit a value the field hasn't re-rendered with yet.
	 *
	 * A submit during a parse replaces any pending queued query.
	 * Only a result whose text revision and model selection still match is published.
	 */
	submit: (query?: string) => Promise<void>
	/**
	 * Invalidate pending parses and clear the result and the parse error.
	 */
	reset: () => void
}

interface QueuedParse {
	input: string
	epoch: number
	modelKey: string | null
}

/**
 * Drives the injected runtime and exposes the explorer's UI state.
 */
export function useParsePipeline({
	runtime,
	defaultText,
	modelKey = null,
	live = false,
	slowParseDelayMs = DEFAULT_SLOW_PARSE_DELAY_MS,
}: UseParsePipelineOptions): UseParsePipeline {
	const normalizedModelKey = modelKey ?? null

	const [text, setTextState] = useState(defaultText)
	const [busy, setBusy] = useState(false)
	const [slowBusyEpoch, setSlowBusyEpoch] = useState<number | null>(null)
	const [parseStage, setParseStage] = useState(-1)
	const [result, setResult] = useState<ParseResult | null>(null)
	const [selectedCandidateIndex, setSelectedCandidateIndex] = useState(0)
	const [parseError, setParseError] = useState<string | null>(null)
	const [currentEpoch, setCurrentEpoch] = useState(0)
	const [resultEpoch, setResultEpoch] = useState<number | null>(null)

	const mountedRef = useRef(true)
	const runtimeRef = useRef(runtime)
	const liveRef = useRef(live)
	const textRef = useRef(defaultText)
	const epochRef = useRef(0)
	const modelKeyRef = useRef<string | null>(normalizedModelKey)
	const parsingRef = useRef(false)
	const queuedRef = useRef<QueuedParse | null>(null)
	const lastDispatchedRef = useRef<{ epoch: number; modelKey: string | null } | null>(null)

	useLayoutEffect(() => {
		runtimeRef.current = runtime
		liveRef.current = live
	}, [runtime, live])

	useEffect(() => {
		mountedRef.current = true

		return () => {
			mountedRef.current = false
		}
	}, [])

	const isRequestCurrent = useCallback((request: QueuedParse): boolean => {
		return mountedRef.current && request.epoch === epochRef.current && request.modelKey === modelKeyRef.current
	}, [])

	const advanceEpoch = useCallback((): number => {
		const nextEpoch = epochRef.current + 1
		epochRef.current = nextEpoch
		setCurrentEpoch(nextEpoch)

		return nextEpoch
	}, [])

	const drainQueue = useCallback(
		async (initial: QueuedParse): Promise<void> => {
			parsingRef.current = true

			for (let current: QueuedParse | null = initial; current !== null;) {
				const request = current
				const activeRuntime = runtimeRef.current

				if (!isRequestCurrent(request) || !activeRuntime.ready || !request.input.trim()) {
					const nextQueued = queuedRef.current
					queuedRef.current = null
					current = nextQueued

					continue
				}

				setBusy(true)
				setParseStage(0)
				setParseError(null)

				try {
					const parsed = await activeRuntime.runParse(request.input, {
						onStage: (stage) => {
							if (isRequestCurrent(request)) {
								setParseStage(stage)
							}
						},
					})

					if (isRequestCurrent(request)) {
						setSelectedCandidateIndex(0)
						setResult(parsed)
						setResultEpoch(request.epoch)
						setParseError(null)
					}
				} catch (error) {
					if (isRequestCurrent(request)) {
						// The error answers this revision, so the previous query's result leaves with it.
						setResult(null)
						setResultEpoch(null)
						setParseError(error instanceof Error ? error.message : String(error))
					}
				}

				const nextQueued = queuedRef.current
				queuedRef.current = null
				current = nextQueued
			}

			parsingRef.current = false

			if (mountedRef.current) {
				setBusy(false)
				setParseStage(-1)
			}
		},
		[isRequestCurrent]
	)

	const scheduleParse = useCallback(
		(input: string, epoch: number, targetModelKey: string | null): Promise<void> => {
			if (!runtimeRef.current.ready || !input.trim()) {
				return Promise.resolve()
			}

			const request: QueuedParse = { input, epoch, modelKey: targetModelKey }
			lastDispatchedRef.current = { epoch, modelKey: targetModelKey }

			if (parsingRef.current) {
				queuedRef.current = request
				setBusy(true)

				return Promise.resolve()
			}

			return drainQueue(request)
		},
		[drainQueue]
	)

	// Invalidate pending parses and clear stale output when the model selection changes.
	useLayoutEffect(() => {
		if (modelKeyRef.current === normalizedModelKey) return

		modelKeyRef.current = normalizedModelKey
		advanceEpoch()
		queuedRef.current = null
		lastDispatchedRef.current = null
		setResult(null)
		setResultEpoch(null)
		setParseError(null)
		setBusy(false)
		setParseStage(-1)
	}, [normalizedModelKey, advanceEpoch])

	// In live mode, parse the current non-blank text whenever the selected model becomes ready.
	useEffect(() => {
		if (!live || !runtime.ready) return

		const currentText = textRef.current

		if (!currentText.trim()) return

		const currentRevision = epochRef.current
		const previous = lastDispatchedRef.current

		if (previous && previous.epoch === currentRevision && previous.modelKey === normalizedModelKey) {
			return
		}

		void scheduleParse(currentText, currentRevision, normalizedModelKey)
	}, [live, runtime.ready, normalizedModelKey, scheduleParse])

	// Delay the visible "Parsing…" status so ordinary fast edits produce no flash.
	useEffect(() => {
		if (!busy) return

		const delay = Math.max(0, slowParseDelayMs)
		const targetEpoch = currentEpoch

		const timer = setTimeout(() => {
			setSlowBusyEpoch(targetEpoch)
		}, delay)

		return () => {
			clearTimeout(timer)
		}
	}, [busy, currentEpoch, slowParseDelayMs])

	const setText = useCallback(
		(next: string) => {
			textRef.current = next
			const nextEpoch = advanceEpoch()
			setTextState(next)

			if (!next.trim()) {
				queuedRef.current = null
				lastDispatchedRef.current = null
				setResult(null)
				setResultEpoch(null)
				setParseError(null)
				setBusy(false)
				setParseStage(-1)

				return
			}

			if (liveRef.current) {
				setParseError(null)
				void scheduleParse(next, nextEpoch, modelKeyRef.current)
			}
		},
		[advanceEpoch, scheduleParse]
	)

	const submit = useCallback(
		async (query?: string) => {
			const input = query ?? textRef.current

			if (!input.trim()) {
				advanceEpoch()
				queuedRef.current = null
				lastDispatchedRef.current = null
				setResult(null)
				setResultEpoch(null)
				setParseError(null)
				setBusy(false)
				setParseStage(-1)

				return
			}

			if (!runtimeRef.current.ready) return

			const nextEpoch = advanceEpoch()

			await scheduleParse(input, nextEpoch, modelKeyRef.current)
		},
		[advanceEpoch, scheduleParse]
	)

	const reset = useCallback(() => {
		advanceEpoch()
		queuedRef.current = null
		lastDispatchedRef.current = null
		setResult(null)
		setResultEpoch(null)
		setParseError(null)
		setBusy(false)
		setParseStage(-1)
	}, [advanceEpoch])

	const selectedCandidate = result ? (result.candidates[selectedCandidateIndex] ?? result.candidates[0] ?? null) : null
	const isResultCurrent = result !== null && resultEpoch === currentEpoch
	const slowBusy = busy && slowBusyEpoch === currentEpoch

	return {
		text,
		setText,
		busy,
		slowBusy,
		parseStage,
		result,
		isResultCurrent,
		parseError,
		selectedCandidateIndex,
		selectCandidate: setSelectedCandidateIndex,
		selectedCandidate,
		submit,
		reset,
	}
}
