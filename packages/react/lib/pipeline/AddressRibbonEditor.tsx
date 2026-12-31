// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Editable address ribbon that keeps text, selection, and undo history in the browser.
 *
 * Confidence ranges use the CSS Custom Highlight API, and tag captions stay outside the editable DOM.
 */

import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"
import {
	type MouseEvent as ReactMouseEvent,
	type ReactNode,
	useEffect,
	useId,
	useLayoutEffect,
	useRef,
	useState,
} from "react"

import { cx } from "#common/cx"
import {
	clearEditorHighlightRanges,
	createTextRange,
	readEditablePlainText,
	setEditorHighlightRanges,
} from "#pipeline/ribbon/highlights"
import {
	type CaptionCandidate,
	type CaptionPlacement,
	mergeLineRects,
	placeRibbonCaptions,
	type RibbonConfidenceTier,
	resolveRibbonSpans,
} from "#pipeline/ribbon/spans"

/**
 * Parsed component spans paired with the exact input string their offsets index into.
 */
export interface AddressRibbonAnnotations {
	/**
	 * The raw address string that `nodes[].start` and `nodes[].end` index into.
	 */
	input: string
	/**
	 * Parsed components to highlight and label when `input` matches the visible editor text.
	 */
	nodes: ReadonlyArray<ParsedComponent>
}

/**
 * Props for {@link AddressRibbonEditor}.
 */
export interface AddressRibbonEditorProps {
	/**
	 * Current address text displayed by the editor.
	 */
	value: string
	/**
	 * Called after each committed edit (typing, paste, deletion, native undo, or IME composition commit).
	 */
	onChange: (value: string) => void
	/**
	 * Parsed annotations for the current address, or `null` when no annotations match the visible text.
	 */
	annotations?: AddressRibbonAnnotations | null
	/**
	 * Visible heading and accessible label for the textbox.
	 *
	 * @defaultValue `"Address"`
	 */
	label?: string
	/**
	 * Placeholder text shown when the editor is empty.
	 *
	 * @defaultValue `"Type or paste an address"`
	 */
	placeholder?: string
	/**
	 * Whether to show the Low, Mid, and High confidence key beside the field heading.
	 *
	 * @defaultValue `true`
	 */
	showLegend?: boolean
	/**
	 * Optional `id` attribute for the editable textbox element.
	 */
	id?: string
	/**
	 * Optional `aria-describedby` attribute linking status or error messages to the textbox.
	 */
	ariaDescribedBy?: string
	/**
	 * Optional extra CSS class on the outer container.
	 */
	className?: string
}

/**
 * Subpixel delta in CSS pixels below which a re-measured caption keeps its prior placement.
 */
const CAPTION_POSITION_EPSILON_PX = 0.25

interface HighlightBox {
	key: string
	tier: RibbonConfidenceTier
	left: number
	top: number
	width: number
	height: number
}

function sameHighlights(a: ReadonlyArray<HighlightBox>, b: ReadonlyArray<HighlightBox>): boolean {
	if (a.length !== b.length) return false

	for (let index = 0; index < a.length; index++) {
		const left = a[index]
		const right = b[index]

		if (!left || !right) return false

		if (
			left.key !== right.key ||
			left.tier !== right.tier ||
			Math.abs(left.left - right.left) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.top - right.top) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.width - right.width) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.height - right.height) > CAPTION_POSITION_EPSILON_PX
		) {
			return false
		}
	}

	return true
}

function sameCaptions(a: ReadonlyArray<CaptionPlacement>, b: ReadonlyArray<CaptionPlacement>): boolean {
	if (a.length !== b.length) return false

	for (let index = 0; index < a.length; index++) {
		const left = a[index]
		const right = b[index]

		if (!left || !right) return false

		if (
			left.key !== right.key ||
			left.row !== right.row ||
			Math.abs(left.left - right.left) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.top - right.top) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.width - right.width) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.anchorX - right.anchorX) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.tickTop - right.tickTop) > CAPTION_POSITION_EPSILON_PX ||
			Math.abs(left.tickHeight - right.tickHeight) > CAPTION_POSITION_EPSILON_PX
		) {
			return false
		}
	}

	return true
}

/**
 * Renders an inline-editable address field with confidence highlights and tag captions.
 */
export function AddressRibbonEditor({
	value,
	onChange,
	annotations = null,
	label = "Address",
	placeholder = "Type or paste an address",
	showLegend = true,
	id,
	ariaDescribedBy,
	className,
}: AddressRibbonEditorProps): ReactNode {
	const generatedID = useId()
	const headingID = `${generatedID}-heading`

	const frameRef = useRef<HTMLDivElement>(null)
	const editableRef = useRef<HTMLDivElement>(null)
	const measureRef = useRef<HTMLSpanElement>(null)
	const [instanceID] = useState(() => Symbol("mw-ribbon-editor"))
	const composingRef = useRef(false)
	const lastCommittedRef = useRef(value)

	const [composing, setComposing] = useState(false)
	const [domEmpty, setDomEmpty] = useState(value.length === 0)
	const [captions, setCaptions] = useState<CaptionPlacement[]>([])
	const [highlightBoxes, setHighlightBoxes] = useState<HighlightBox[]>([])
	const [layoutVersion, setLayoutVersion] = useState(0)

	// Keep the browser-owned DOM untouched when `value` already matches the editable text,
	// preserving caret position, selection, and native undo history.
	useLayoutEffect(() => {
		const editable = editableRef.current

		if (!editable) return

		if (composingRef.current) {
			// If focus left the editor during an external replacement, end composition tracking.
			if (document.activeElement !== editable) {
				composingRef.current = false
				setComposing(false)
			} else {
				return
			}
		}

		const current = readEditablePlainText(editable)

		if (current !== value) {
			editable.textContent = value
		}

		lastCommittedRef.current = value
		setDomEmpty(value.length === 0)
	}, [value])

	// Recalculate caption positions when the frame width changes or webfonts finish loading.
	const hasAnnotations = Boolean(annotations && annotations.nodes.length > 0)

	useEffect(() => {
		const frame = frameRef.current

		if (!frame || !hasAnnotations) return

		const bump = () => setLayoutVersion((version) => version + 1)
		const observer = typeof ResizeObserver === "undefined" ? null : new ResizeObserver(bump)

		observer?.observe(frame)

		const fonts = document.fonts
		let cancelled = false

		if (fonts) {
			void fonts.ready.then(() => {
				if (!cancelled) {
					bump()
				}
			})

			fonts.addEventListener("loadingdone", bump)
		}

		return () => {
			cancelled = true
			observer?.disconnect()
			fonts?.removeEventListener("loadingdone", bump)
		}
	}, [hasAnnotations])

	// Clear shared CSS highlight ranges on unmount.
	useEffect(() => {
		return () => {
			clearEditorHighlightRanges(instanceID)
		}
	}, [instanceID])

	// Paint CSS Custom Highlight ranges and measure caption placements against the live text layout.
	useLayoutEffect(() => {
		const editable = editableRef.current
		const frame = frameRef.current
		const measure = measureRef.current

		if (!editable || !frame || !measure || composing || !annotations) {
			clearEditorHighlightRanges(instanceID)

			setCaptions((previous) => (previous.length ? [] : previous))
			setHighlightBoxes((previous) => (previous.length ? [] : previous))

			return
		}

		const domText = readEditablePlainText(editable)

		if (!domText || annotations.input !== domText) {
			clearEditorHighlightRanges(instanceID)
			setCaptions((previous) => (previous.length ? [] : previous))
			setHighlightBoxes((previous) => (previous.length ? [] : previous))

			return
		}

		const segments = resolveRibbonSpans(domText, annotations.nodes)

		if (!segments.length) {
			clearEditorHighlightRanges(instanceID)
			setCaptions((previous) => (previous.length ? [] : previous))
			setHighlightBoxes((previous) => (previous.length ? [] : previous))

			return
		}

		const byTier: Record<RibbonConfidenceTier, Range[]> = {
			high: [],
			mid: [],
			low: [],
			neutral: [],
		}

		const frameRect = frame.getBoundingClientRect()
		const originLeft = frameRect.left + frame.clientLeft
		const originTop = frameRect.top + frame.clientTop
		const candidates: CaptionCandidate[] = []
		const nextHighlights: HighlightBox[] = []
		const keyOccurrences = new Map<string, number>()

		for (const segment of segments) {
			const range = createTextRange(editable, segment.start, segment.end)

			if (!range) continue

			byTier[segment.tier].push(range)

			const fragments = mergeLineRects(Array.from(range.getClientRects()))

			if (!fragments.length) continue

			measure.textContent = segment.node.tag
			const labelRect = measure.getBoundingClientRect()
			const baseKey = `${segment.node.tag}:${segment.text}`
			const occurrence = keyOccurrences.get(baseKey) ?? 0
			keyOccurrences.set(baseKey, occurrence + 1)
			const spanKey = `${baseKey}:${occurrence}`

			for (let fragIndex = 0; fragIndex < fragments.length; fragIndex++) {
				const fragment = fragments[fragIndex]

				if (!fragment) continue

				nextHighlights.push({
					key: `${spanKey}:${fragIndex}`,
					tier: segment.tier,
					left: fragment.left - originLeft,
					top: fragment.top - originTop,
					width: fragment.width,
					height: fragment.height,
				})
			}

			candidates.push({
				key: spanKey,
				tag: segment.node.tag,
				labelWidth: labelRect.width,
				fragments,
			})
		}

		setEditorHighlightRanges(instanceID, byTier)
		setHighlightBoxes((previous) => (sameHighlights(previous, nextHighlights) ? previous : nextHighlights))

		const captionHeight = measure.getBoundingClientRect().height || 12

		const placed = placeRibbonCaptions(
			candidates,
			{
				frameLeft: originLeft,
				frameTop: originTop,
				frameWidth: frame.clientWidth,
				frameHeight: frame.clientHeight,
			},
			captionHeight
		)

		setCaptions((previous) => (sameCaptions(previous, placed) ? previous : placed))
	}, [instanceID, value, annotations, composing, layoutVersion])

	const clearVisualAnnotations = () => {
		clearEditorHighlightRanges(instanceID)

		setCaptions((previous) => (previous.length ? [] : previous))
		setHighlightBoxes((previous) => (previous.length ? [] : previous))
	}

	const handleInput = () => {
		const editable = editableRef.current

		if (!editable) return

		const nextText = readEditablePlainText(editable)
		setDomEmpty(nextText.length === 0)

		if (composingRef.current) {
			clearVisualAnnotations()

			return
		}

		if (nextText !== lastCommittedRef.current) {
			lastCommittedRef.current = nextText
			onChange(nextText)
		}
	}

	const handleCompositionStart = () => {
		composingRef.current = true
		setComposing(true)
		clearVisualAnnotations()
	}

	const handleCompositionEnd = () => {
		const editable = editableRef.current

		composingRef.current = false
		setComposing(false)

		if (!editable) return

		const nextText = readEditablePlainText(editable)
		setDomEmpty(nextText.length === 0)

		if (nextText !== lastCommittedRef.current) {
			lastCommittedRef.current = nextText
			onChange(nextText)
		}
	}

	const focusEditableAtEnd = () => {
		const editable = editableRef.current

		if (!editable) return

		editable.focus()

		const selection = globalThis.getSelection()

		if (!selection) return

		const range = document.createRange()
		range.selectNodeContents(editable)
		range.collapse(false)
		selection.removeAllRanges()
		selection.addRange(range)
	}

	const handleFrameMouseDown = (event: ReactMouseEvent<HTMLDivElement>) => {
		const editable = editableRef.current

		if (!editable || event.target === editable || editable.contains(event.target as Node)) return

		event.preventDefault()
		focusEditableAtEnd()
	}

	return (
		<div className={cx("mw-ribbon-editor", className)}>
			<div className="mw-ribbon-editor__header">
				<h2 id={headingID} className="mw-ribbon-editor__heading" onClick={() => editableRef.current?.focus()}>
					{label}
				</h2>
				{showLegend ? (
					<div className="mw-ribbon-editor__legend" aria-hidden="true">
						<span>Confidence</span>
						<span className="mw-ribbon-editor__key mw-ribbon-editor__key--low">Low</span>
						<span className="mw-ribbon-editor__key mw-ribbon-editor__key--mid">Mid</span>
						<span className="mw-ribbon-editor__key mw-ribbon-editor__key--high">High</span>
					</div>
				) : null}
			</div>

			<div ref={frameRef} className="mw-ribbon-editor__frame" onMouseDown={handleFrameMouseDown}>
				{domEmpty && !composing ? (
					<div className="mw-ribbon-editor__placeholder" aria-hidden="true">
						{placeholder}
					</div>
				) : null}

				<div className="mw-ribbon-editor__highlights" aria-hidden="true">
					{highlightBoxes.map((box) => (
						<span
							key={box.key}
							className={`mw-ribbon-editor__highlight mw-ribbon-editor__highlight--${box.tier}`}
							style={{
								left: `${box.left}px`,
								top: `${box.top}px`,
								width: `${box.width}px`,
								height: `${box.height}px`,
							}}
						/>
					))}
				</div>

				<div
					ref={editableRef}
					id={id}
					className="mw-ribbon-editor__input"
					role="textbox"
					aria-multiline="true"
					aria-labelledby={headingID}
					aria-describedby={ariaDescribedBy}
					contentEditable="plaintext-only"
					spellCheck={false}
					autoCapitalize="off"
					autoCorrect="off"
					dir="auto"
					tabIndex={0}
					onInput={handleInput}
					onCompositionStart={handleCompositionStart}
					onCompositionEnd={handleCompositionEnd}
				/>

				<div className="mw-ribbon-editor__captions" aria-hidden="true">
					{captions.map((caption) => (
						<span key={caption.key} className="mw-ribbon-editor__caption-group">
							{caption.tickHeight > 0 ? (
								<span
									className="mw-ribbon-editor__tick"
									style={{
										left: `${caption.anchorX}px`,
										top: `${caption.tickTop}px`,
										height: `${caption.tickHeight}px`,
									}}
								/>
							) : null}
							<span
								className="mw-ribbon-editor__caption"
								data-row={caption.row}
								style={{ left: `${caption.left}px`, top: `${caption.top}px` }}
							>
								{caption.tag}
							</span>
						</span>
					))}
				</div>

				<span ref={measureRef} className="mw-ribbon-editor__measure" aria-hidden="true" />
			</div>
		</div>
	)
}
