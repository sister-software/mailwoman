// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Pure Viterbi trellis projection and forward/backtrack solver over real parse traces.
 *
 * Implements Mailwoman's structural BIO transition mask (`0` legal, `-Infinity` illegal).
 * Supports raw neural logits, post-prior emissions, and interactive cell perturbation.
 */

const MIN_PRIOR_DELTA = 1e-4
const DEFAULT_MAX_TAGS = 6
const DEFAULT_MAX_TOKENS = 8
const PERTURBATION_EXTRA_MARGIN = 4
const PERTURBATION_MIN_FLOOR = -3
const PERTURBATION_STEP = 0.2

/**
 * One tokenized piece inside a parse trace.
 */
export interface ViterbiTrellisPiece {
	readonly piece: string
	readonly start?: number
	readonly end?: number
}

/**
 * Structural subset of `NeuralParseTrace` / `ParseTraceLike` consumed by {@link projectTrellisTrace}.
 */
export interface ViterbiTrellisTrace {
	readonly text: string
	readonly pieces: ReadonlyArray<ViterbiTrellisPiece>
	readonly labels: ReadonlyArray<string>
	readonly logits: ReadonlyArray<ReadonlyArray<number>>
	readonly emissions: ReadonlyArray<ReadonlyArray<number>>
	readonly path?: ReadonlyArray<number>
	readonly priors?: ReadonlyArray<{ readonly kind: string; readonly applied: boolean }>
}

/**
 * Interactive slider target chosen for a projected trellis.
 */
export interface TrellisPerturbationTarget {
	readonly tokenIndex: number
	readonly tagIndex: number
	readonly token: string
	readonly tag: string
	readonly baseEmission: number
	readonly baseLogit: number
	readonly min: number
	readonly max: number
	readonly step: number
	/**
	 * Score above which greedy argmax flips to the perturbed tag.
	 */
	readonly greedyFlipAt: number
	/**
	 * Score above which BIO-masked Viterbi switches to an alternate valid path, when applicable.
	 */
	readonly viterbiFlipAt: number | null
}

/**
 * Compact, legible lattice projected from a full model trace.
 */
export interface ProjectedTrellis {
	readonly text: string
	readonly tokens: readonly string[]
	readonly tags: readonly string[]
	readonly logits: readonly (readonly number[])[]
	readonly emissions: readonly (readonly number[])[]
	readonly hasPriorDelta: boolean
	readonly appliedPriors: readonly string[]
	readonly truncatedTokens: number
	readonly perturbationTarget: TrellisPerturbationTarget | null
}

/**
 * One incoming transition evaluated while filling cell `(tokenIndex, tagIndex)`.
 */
export interface TrellisIncomingCandidate {
	readonly prevTagIndex: number
	readonly prevTagLabel: string
	readonly prevScore: number
	readonly transScore: number
	readonly emission: number
	readonly total: number
	readonly isMasked: boolean
	readonly isWinner: boolean
}

/**
 * One dynamic programming cell in the Viterbi trellis.
 */
export interface TrellisDPCell {
	readonly tokenIndex: number
	readonly tagIndex: number
	readonly tag: string
	readonly logit: number
	readonly emission: number
	readonly priorDelta: number
	readonly score: number
	readonly bestPrev: number | null
	readonly incoming: readonly TrellisIncomingCandidate[]
}

/**
 * Coalesced component span produced by decoding a tag sequence.
 */
export interface TrellisDecodedSpan {
	readonly tag: string
	readonly text: string
}

/**
 * Options controlling live decoding of a {@link ProjectedTrellis}.
 */
export interface TrellisSolveOptions {
	readonly maskEnabled: boolean
	readonly usePriors: boolean
	readonly perturbation?: {
		readonly tokenIndex: number
		readonly tagIndex: number
		readonly value: number
	} | null
}

/**
 * Complete Greedy and Viterbi decode outputs for one trellis state.
 */
export interface TrellisDecodeResult {
	readonly dp: readonly (readonly TrellisDPCell[])[]
	readonly bestPath: readonly number[]
	readonly bestTags: readonly string[]
	readonly bestScore: number
	readonly bestIsBIOValid: boolean
	readonly greedyPath: readonly number[]
	readonly greedyTags: readonly string[]
	readonly greedyIsBIOValid: boolean
	readonly decodedSpans: readonly TrellisDecodedSpan[]
}

/**
 * Returns whether `tag` is a legal start-of-sequence BIO label (not `I-*`).
 */
export function isValidBIOStart(tag: string): boolean {
	return !tag.startsWith("I-")
}

/**
 * Returns whether `fromTag -> toTag` obeys BIO transition rules.
 */
export function isValidBIOTransition(fromTag: string, toTag: string): boolean {
	if (toTag === "O" || toTag.startsWith("B-")) return true

	if (toTag.startsWith("I-")) {
		const entity = toTag.slice(2)

		return fromTag === `B-${entity}` || fromTag === `I-${entity}`
	}

	return true
}

/**
 * Returns whether a full tag sequence obeys BIO validity rules from start to end.
 */
export function isBIOValidSequence(tags: readonly string[]): boolean {
	if (!tags.length) return true

	if (!isValidBIOStart(tags[0]!)) return false

	for (let index = 1; index < tags.length; index++) {
		if (!isValidBIOTransition(tags[index - 1]!, tags[index]!)) return false
	}

	return true
}

/**
 * Strips leading SentencePiece word-boundary markers (`▁`) for display in trellis columns.
 */
function displayPiece(piece: string): string {
	return piece.replace(/^▁+/, "") || piece
}

function argmaxRow(row: readonly number[]): number {
	let bestIndex = 0
	let bestScore = -Infinity

	for (let index = 0; index < row.length; index++) {
		const value = row[index]!

		if (value > bestScore) {
			bestScore = value
			bestIndex = index
		}
	}

	return bestIndex
}

function choosePerturbationTarget(
	tokens: readonly string[],
	tags: readonly string[],
	logits: readonly (readonly number[])[],
	emissions: readonly (readonly number[])[],
	winningPath: readonly number[]
): TrellisPerturbationTarget | null {
	const outsideIndex = tags.indexOf("O")

	if (!tokens.length || outsideIndex === -1) return null

	// Prefer the first B-X token followed by I-X so dragging O triggers both Greedy breakage and Viterbi recovery.
	let tokenIndex = 0
	let continuationMargin: number | null = null

	for (let t = 0; t + 1 < tokens.length; t++) {
		const currTag = tags[winningPath[t] ?? 0] ?? "O"
		const nextTag = tags[winningPath[t + 1] ?? 0] ?? "O"

		if (currTag.startsWith("B-") && nextTag === `I-${currTag.slice(2)}`) {
			tokenIndex = t

			const nextInsideIndex = tags.indexOf(nextTag)

			if (nextInsideIndex !== -1) {
				let bestValidFromO = -Infinity

				for (let y = 0; y < tags.length; y++) {
					if (isValidBIOTransition("O", tags[y]!)) {
						bestValidFromO = Math.max(bestValidFromO, emissions[t + 1]![y]!)
					}
				}

				if (Number.isFinite(bestValidFromO)) {
					continuationMargin = Math.max(0, emissions[t + 1]![nextInsideIndex]! - bestValidFromO)
				}
			}

			break
		}
	}

	const winIndex = winningPath[tokenIndex] ?? 0
	const baseEmission = emissions[tokenIndex]![outsideIndex]!
	const baseLogit = logits[tokenIndex]![outsideIndex]!
	const winEmission = emissions[tokenIndex]![winIndex]!
	const greedyFlipAt = Number(winEmission.toFixed(1))

	const viterbiFlipAt = continuationMargin != null ? Number((winEmission + continuationMargin).toFixed(1)) : null

	const min = Math.floor(Math.min(PERTURBATION_MIN_FLOOR, baseEmission - 1, baseLogit - 1))

	const max = Math.ceil(Math.max(baseEmission + 4, winEmission + (continuationMargin ?? 0) + PERTURBATION_EXTRA_MARGIN))

	return {
		tokenIndex,
		tagIndex: outsideIndex,
		token: tokens[tokenIndex]!,
		tag: "O",
		baseEmission,
		baseLogit,
		min,
		max,
		step: PERTURBATION_STEP,
		greedyFlipAt,
		viterbiFlipAt,
	}
}

/**
 * Projects a full model `NeuralParseTrace` into a compact lattice for SVG rendering.
 *
 * Keeps decoded path labels, `"O"`, matching `B-`/`I-` pairs, and top competitors.
 */
export function projectTrellisTrace(
	trace: ViterbiTrellisTrace,
	options: { maxTags?: number; maxTokens?: number } = {}
): ProjectedTrellis {
	const maxTags = options.maxTags ?? DEFAULT_MAX_TAGS
	const maxTokens = options.maxTokens ?? DEFAULT_MAX_TOKENS

	const pieceCount = Math.min(trace.pieces.length, trace.emissions.length, trace.logits.length)
	const keptTokens = Math.min(pieceCount, maxTokens)
	const truncatedTokens = Math.max(0, pieceCount - keptTokens)
	const tokens = trace.pieces.slice(0, keptTokens).map((piece) => displayPiece(piece.piece))

	const emissionWidth = keptTokens ? Math.min(trace.labels.length, trace.emissions[0]?.length ?? 0) : 0
	const fullLabels = trace.labels.slice(0, emissionWidth)

	const selectedIndices: number[] = []
	const selectedSet = new Set<number>()

	const addLabelIndex = (index: number): void => {
		if (index < 0 || index >= emissionWidth || selectedSet.has(index)) return

		selectedSet.add(index)
		selectedIndices.push(index)
	}

	// 1. Always keep every label visited by the decoded path (or per-token emission argmax).
	const pathIndices: number[] = []

	for (let t = 0; t < keptTokens; t++) {
		const pathLabel = trace.path?.[t]

		const chosen =
			typeof pathLabel === "number" && pathLabel < emissionWidth ? pathLabel : argmaxRow(trace.emissions[t]!)

		pathIndices.push(chosen)
		addLabelIndex(chosen)
	}

	// 2. Always keep `"O"` so BIO-illegality comparisons remain inspectable.
	const outsideFullIndex = fullLabels.indexOf("O")

	if (outsideFullIndex !== -1) {
		addLabelIndex(outsideFullIndex)
	}

	// 3. Pair selected `I-X` labels with their `B-X` counterpart (and vice versa) when room remains.
	const initialSelectionCount = selectedIndices.length

	for (let i = 0; i < initialSelectionCount; i++) {
		if (selectedIndices.length >= maxTags) break

		const index = selectedIndices[i]!
		const label = fullLabels[index]!

		if (label.startsWith("I-")) {
			addLabelIndex(fullLabels.indexOf(`B-${label.slice(2)}`))
		} else if (label.startsWith("B-")) {
			addLabelIndex(fullLabels.indexOf(`I-${label.slice(2)}`))
		}
	}

	// 4. Fill remaining rows up to `maxTags` by peak emission score across kept tokens.
	if (selectedIndices.length < maxTags && keptTokens) {
		const scored: Array<{ index: number; peak: number }> = []

		for (let labelIndex = 0; labelIndex < emissionWidth; labelIndex++) {
			if (selectedSet.has(labelIndex)) continue

			let peak = -Infinity

			for (let t = 0; t < keptTokens; t++) {
				const value = trace.emissions[t]![labelIndex]!

				if (value > peak) {
					peak = value
				}
			}

			scored.push({ index: labelIndex, peak })
		}

		scored.sort((left, right) => right.peak - left.peak)

		for (const item of scored) {
			if (selectedIndices.length >= maxTags) break

			addLabelIndex(item.index)
		}
	}

	// Place `"O"` last so entity tags sit together at the top of the lattice.
	selectedIndices.sort((left, right) => {
		const leftIsO = fullLabels[left] === "O"
		const rightIsO = fullLabels[right] === "O"

		if (leftIsO !== rightIsO) return leftIsO ? 1 : -1

		return 0
	})

	const tags = selectedIndices.map((index) => fullLabels[index]!)
	const logits: number[][] = []
	const emissions: number[][] = []
	let hasPriorDelta = false

	for (let t = 0; t < keptTokens; t++) {
		const logitRow = selectedIndices.map((index) => trace.logits[t]![index]!)
		const emissionRow = selectedIndices.map((index) => trace.emissions[t]![index]!)

		for (let y = 0; y < selectedIndices.length; y++) {
			if (Math.abs(emissionRow[y]! - logitRow[y]!) > MIN_PRIOR_DELTA) {
				hasPriorDelta = true
			}
		}

		logits.push(logitRow)
		emissions.push(emissionRow)
	}

	const projectedWinningPath = pathIndices.map((fullIndex) => Math.max(0, selectedIndices.indexOf(fullIndex)))
	const appliedPriors = (trace.priors ?? []).filter((prior) => prior.applied).map((prior) => prior.kind)
	const perturbationTarget = choosePerturbationTarget(tokens, tags, logits, emissions, projectedWinningPath)

	return {
		text: trace.text,
		tokens,
		tags,
		logits,
		emissions,
		hasPriorDelta,
		appliedPriors,
		truncatedTokens,
		perturbationTarget,
	}
}

function groupDecodedSpans(tokens: readonly string[], tags: readonly string[]): TrellisDecodedSpan[] {
	const spans: TrellisDecodedSpan[] = []

	for (let t = 0; t < tokens.length; t++) {
		const label = tags[t] ?? "O"

		if (label === "O") continue

		const entity = label.startsWith("B-") || label.startsWith("I-") ? label.slice(2) : label
		const previous = spans.at(-1)

		if (label.startsWith("I-") && previous && previous.tag === entity) {
			spans[spans.length - 1] = { tag: entity, text: `${previous.text} ${tokens[t]!}` }
		} else {
			spans.push({ tag: entity, text: tokens[t]! })
		}
	}

	return spans
}

/**
 * Builds the active emission matrix after applying optional priors and a single-cell perturbation.
 */
export function buildEffectiveEmissions(
	projected: ProjectedTrellis,
	usePriors: boolean,
	perturbation?: TrellisSolveOptions["perturbation"]
): number[][] {
	const activeMatrix: number[][] = []

	for (let t = 0; t < projected.tokens.length; t++) {
		const sourceRow = usePriors ? projected.emissions[t]! : projected.logits[t]!
		const row = [...sourceRow]

		if (perturbation && perturbation.tokenIndex === t) {
			row[perturbation.tagIndex] = perturbation.value
		}

		activeMatrix.push(row)
	}

	return activeMatrix
}

/**
 * Runs both Greedy token-by-token argmax and Forward/Backtrack Viterbi DP over a projected lattice.
 */
export function solveTrellis(projected: ProjectedTrellis, options: TrellisSolveOptions): TrellisDecodeResult {
	const tokenCount = projected.tokens.length
	const tagCount = projected.tags.length

	if (!tokenCount || !tagCount) {
		return {
			dp: [],
			bestPath: [],
			bestTags: [],
			bestScore: 0,
			bestIsBIOValid: true,
			greedyPath: [],
			greedyTags: [],
			greedyIsBIOValid: true,
			decodedSpans: [],
		}
	}

	const activeMatrix = buildEffectiveEmissions(projected, options.usePriors, options.perturbation)

	const greedyPath = activeMatrix.map((row) => argmaxRow(row))
	const greedyTags = greedyPath.map((tagIndex) => projected.tags[tagIndex]!)
	const greedyIsBIOValid = isBIOValidSequence(greedyTags)

	const dp: TrellisDPCell[][] = []

	for (let t = 0; t < tokenCount; t++) {
		const column: TrellisDPCell[] = []

		for (let y = 0; y < tagCount; y++) {
			const tag = projected.tags[y]!
			const emission = activeMatrix[t]![y]!
			const logit = projected.logits[t]![y]!
			const priorDelta = options.usePriors ? projected.emissions[t]![y]! - logit : 0

			if (t === 0) {
				const isMasked = options.maskEnabled && !isValidBIOStart(tag)
				const transScore = isMasked ? -Infinity : 0
				const total = isMasked ? -Infinity : transScore + emission

				const candidate: TrellisIncomingCandidate = {
					prevTagIndex: -1,
					prevTagLabel: "START",
					prevScore: 0,
					transScore,
					emission,
					total,
					isMasked,
					isWinner: !isMasked,
				}

				column.push({
					tokenIndex: 0,
					tagIndex: y,
					tag,
					logit,
					emission,
					priorDelta,
					score: total,
					bestPrev: isMasked ? null : -1,
					incoming: [candidate],
				})

				continue
			}

			const prevColumn = dp[t - 1]!
			let bestPrev: number | null = null
			let bestTotal = -Infinity
			const rawCandidates: Array<Omit<TrellisIncomingCandidate, "isWinner">> = []

			for (let prevIndex = 0; prevIndex < tagCount; prevIndex++) {
				const prevCell = prevColumn[prevIndex]!
				const isMasked = options.maskEnabled && !isValidBIOTransition(prevCell.tag, tag)
				const transScore = isMasked ? -Infinity : 0
				const total = isMasked || !Number.isFinite(prevCell.score) ? -Infinity : prevCell.score + transScore + emission

				rawCandidates.push({
					prevTagIndex: prevIndex,
					prevTagLabel: prevCell.tag,
					prevScore: prevCell.score,
					transScore,
					emission,
					total,
					isMasked,
				})

				if (total > bestTotal) {
					bestTotal = total
					bestPrev = prevIndex
				}
			}

			const incoming: TrellisIncomingCandidate[] = rawCandidates.map((candidate) => ({
				...candidate,
				isWinner: bestPrev !== null && candidate.prevTagIndex === bestPrev && Number.isFinite(candidate.total),
			}))

			column.push({
				tokenIndex: t,
				tagIndex: y,
				tag,
				logit,
				emission,
				priorDelta,
				score: bestTotal,
				bestPrev,
				incoming,
			})
		}

		dp.push(column)
	}

	const lastColumn = dp[tokenCount - 1]!
	let bestLastTag = 0
	let bestScore = -Infinity

	for (let y = 0; y < tagCount; y++) {
		if (lastColumn[y]!.score > bestScore) {
			bestScore = lastColumn[y]!.score
			bestLastTag = y
		}
	}

	const bestPath = new Array<number>(tokenCount).fill(0)
	let cursor = bestLastTag

	for (let t = tokenCount - 1; t >= 0; t--) {
		bestPath[t] = cursor
		const prev = dp[t]![cursor]!.bestPrev

		if (prev !== null && prev >= 0) {
			cursor = prev
		}
	}

	const bestTags = bestPath.map((tagIndex) => projected.tags[tagIndex]!)
	const bestIsBIOValid = isBIOValidSequence(bestTags)
	const decodedSpans = groupDecodedSpans(projected.tokens, bestTags)

	return {
		dp,
		bestPath,
		bestTags,
		bestScore,
		bestIsBIOValid,
		greedyPath,
		greedyTags,
		greedyIsBIOValid,
		decodedSpans,
	}
}

/**
 * Reconstructs the highest-scoring legal path ending at `(tokenIndex, tagIndex)`.
 */
export function reconstructPathToCell(
	dp: readonly (readonly TrellisDPCell[])[],
	tokenIndex: number,
	tagIndex: number
): readonly number[] | null {
	const cell = dp[tokenIndex]?.[tagIndex]

	if (!cell || !Number.isFinite(cell.score)) return null

	const path = new Array<number>(tokenIndex + 1).fill(0)
	let cursor = tagIndex

	for (let t = tokenIndex; t >= 0; t--) {
		path[t] = cursor
		const prev = dp[t]?.[cursor]?.bestPrev

		if (t > 0 && (prev === null || prev === undefined || prev < 0)) {
			return null
		}

		if (prev !== null && prev !== undefined && prev >= 0) {
			cursor = prev
		}
	}

	return path
}
