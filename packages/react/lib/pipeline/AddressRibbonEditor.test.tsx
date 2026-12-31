// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParsedComponent } from "@mailwoman/core/pipeline/client-result"
import { type AddressRibbonAnnotations, AddressRibbonEditor } from "@mailwoman/react/pipeline/AddressRibbonEditor"
import { act, type ReactNode, useState } from "react"
import { describe, expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import { createTextRange } from "#pipeline/ribbon/highlights"

import { renderComponent } from "../../test/render.tsx"

const HIGHLIGHT_HIGH = "mw-ribbon-high"
const HIGHLIGHT_MID = "mw-ribbon-mid"
const HIGHLIGHT_LOW = "mw-ribbon-low"
const HIGHLIGHT_NEUTRAL = "mw-ribbon-neutral"

const EMPIRE_STATE = "350 5th Ave, New York, NY 10118"
const EMPIRE_STATE_AVENUE = "350 5th Avenue, New York, NY 10118"

function nodesForEmpireState(text: string): ParsedComponent[] {
	const suffix = text.includes("Avenue") ? "Avenue" : "Ave"
	const suffixStart = text.indexOf(suffix)
	const suffixEnd = suffixStart + suffix.length
	const localityStart = text.indexOf("New York")
	const regionStart = text.indexOf("NY")
	const postcodeStart = text.indexOf("10118")
	const houseStart = text.indexOf("350")
	const streetStart = text.indexOf("5th")

	return [
		{ tag: "house_number", value: "350", confidence: 0.96, start: houseStart, end: houseStart + 3 },
		{ tag: "street", value: "5th", confidence: 0.97, start: streetStart, end: streetStart + 3 },
		{ tag: "street_suffix", value: suffix, confidence: 0.96, start: suffixStart, end: suffixEnd },
		{ tag: "locality", value: "New York", confidence: 0.97, start: localityStart, end: localityStart + 8 },
		{ tag: "region", value: "NY", confidence: 0.95, start: regionStart, end: regionStart + 2 },
		{ tag: "postcode", value: "10118", confidence: 0.96, start: postcodeStart, end: postcodeStart + 5 },
	]
}

function getCaretOffset(editable: HTMLElement): number | null {
	const selection = globalThis.getSelection()

	if (!selection || selection.rangeCount === 0) return null

	const range = selection.getRangeAt(0)

	if (!editable.contains(range.endContainer)) return null

	const prefix = document.createRange()
	prefix.selectNodeContents(editable)
	prefix.setEnd(range.endContainer, range.endOffset)

	return prefix.toString().length
}

function setSelectionOffsets(editable: HTMLElement, start: number, end: number): void {
	const range =
		start === end
			? (() => {
					const probe = createTextRange(editable, Math.max(0, start - 1), Math.max(1, start))
					const r = document.createRange()

					if (probe) {
						r.setStart(probe.endContainer, start === 0 ? 0 : probe.endOffset)
					} else {
						r.selectNodeContents(editable)
					}

					r.collapse(true)

					return r
				})()
			: createTextRange(editable, start, end)

	if (!range) throw new Error(`could not select offsets [${start}, ${end}]`)

	const selection = globalThis.getSelection()
	selection?.removeAllRanges()
	selection?.addRange(range)
}

function registeredHighlightTexts(tierName: string): string[] {
	const css = (globalThis as { CSS?: { highlights?: Map<string, Set<AbstractRange>> } }).CSS
	const highlight = css?.highlights?.get(tierName)

	if (!highlight) return []

	return Array.from(highlight).map((range) => (range as Range).toString())
}

describe("AddressRibbonEditor", () => {
	test("inserts 'nue' after 'Ave' in place, preserves caret after parsing, supports cross-component selection, plain-text copy, and native undo", async () => {
		let applyParsed: (() => void) | null = null
		const changes: string[] = []

		function Harness(): ReactNode {
			const [value, setValue] = useState(EMPIRE_STATE)

			const [annotations, setAnnotations] = useState<AddressRibbonAnnotations | null>(() => ({
				input: EMPIRE_STATE,
				nodes: nodesForEmpireState(EMPIRE_STATE),
			}))

			applyParsed = () => {
				setAnnotations({
					input: EMPIRE_STATE_AVENUE,
					nodes: nodesForEmpireState(EMPIRE_STATE_AVENUE),
				})
			}

			return (
				<div style={{ width: "760px" }}>
					<AddressRibbonEditor
						value={value}
						onChange={(next) => {
							changes.push(next)
							setValue(next)
						}}
						annotations={annotations}
					/>
				</div>
			)
		}

		const { container } = renderComponent(<Harness />)
		const editable = container.querySelector('[role="textbox"]') as HTMLDivElement

		expect(editable).toBeTruthy()
		expect(editable.getAttribute("contenteditable")).toBe("plaintext-only")
		expect(editable.textContent).toBe(EMPIRE_STATE)

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual(["350", "5th", "Ave", "New York", "NY", "10118"])
		})

		// Captions stay outside the editable DOM and stagger across two rows so narrow spans still show their full tags.
		const initialCaptions = Array.from(container.querySelectorAll(".mw-ribbon-editor__caption")).map(
			(el) => el.textContent
		)

		expect(initialCaptions).toEqual(["house_number", "street", "street_suffix", "locality", "region", "postcode"])
		expect(editable.textContent).not.toContain("locality")
		expect(editable.textContent).not.toContain("house_number")

		// Place caret directly after `Ave` (offset 11) and type `nue`.
		editable.focus()
		setSelectionOffsets(editable, 11, 11)
		expect(getCaretOffset(editable)).toBe(11)

		await userEvent.keyboard("nue")

		expect(editable.textContent).toBe(EMPIRE_STATE_AVENUE)
		expect(changes.at(-1)).toBe(EMPIRE_STATE_AVENUE)
		expect(getCaretOffset(editable)).toBe(14)

		// Previous revision's annotations cleared immediately while the new parse is pending.
		expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual([])
		expect(container.querySelectorAll(".mw-ribbon-editor__caption")).toHaveLength(0)

		const caretBeforeParse = globalThis.getSelection()?.getRangeAt(0).getBoundingClientRect()

		// Deliver the parse for the edited address and verify caret position is preserved after `Avenue`.
		act(() => {
			applyParsed?.()
		})

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual(["350", "5th", "Avenue", "New York", "NY", "10118"])
		})

		expect(getCaretOffset(editable)).toBe(14)
		const caretAfterParse = globalThis.getSelection()?.getRangeAt(0).getBoundingClientRect()
		expect(caretBeforeParse).toBeTruthy()
		expect(caretAfterParse).toBeTruthy()
		expect(Math.abs((caretAfterParse?.left ?? 0) - (caretBeforeParse?.left ?? 0))).toBeLessThanOrEqual(1)
		expect(Math.abs((caretAfterParse?.top ?? 0) - (caretBeforeParse?.top ?? 0))).toBeLessThanOrEqual(1)

		// Selection across multiple components yields exact plain address text without caption labels.
		setSelectionOffsets(editable, 4, 24)
		expect(globalThis.getSelection()?.toString()).toBe("5th Avenue, New York")

		let copiedText = ""

		const onCopy = (event: ClipboardEvent) => {
			copiedText = globalThis.getSelection()?.toString() ?? ""
			event.clipboardData?.setData("text/plain", copiedText)
		}

		editable.addEventListener("copy", onCopy)
		document.execCommand("copy")
		editable.removeEventListener("copy", onCopy)
		expect(copiedText).toBe("5th Avenue, New York")

		// Native browser undo steps revert the typed characters back to `350 5th Ave, New York, NY 10118`.
		setSelectionOffsets(editable, 14, 14)

		for (let step = 0; step < 3 && editable.textContent !== EMPIRE_STATE; step++) {
			await userEvent.keyboard("{Control>}z{/Control}")
		}

		await vi.waitFor(() => expect(editable.textContent).toBe(EMPIRE_STATE))
		expect(changes.at(-1)).toBe(EMPIRE_STATE)
	})

	test("long labels leave address character positions unchanged", async () => {
		let setWithAnnotations: ((enabled: boolean) => void) | null = null

		function Harness(): ReactNode {
			const [enabled, setEnabled] = useState(false)
			setWithAnnotations = setEnabled

			return (
				<div style={{ width: "760px" }}>
					<AddressRibbonEditor
						value={EMPIRE_STATE}
						onChange={() => {}}
						annotations={enabled ? { input: EMPIRE_STATE, nodes: nodesForEmpireState(EMPIRE_STATE) } : null}
					/>
				</div>
			)
		}

		const { container } = renderComponent(<Harness />)
		const editable = container.querySelector('[role="textbox"]') as HTMLDivElement

		const measurePositions = () =>
			[0, 4, 8, 13, 23, 26].map((offset) => {
				const range = createTextRange(editable, offset, offset + 1)

				return range?.getBoundingClientRect().left ?? -1
			})

		const before = measurePositions()

		act(() => {
			setWithAnnotations?.(true)
		})

		await vi.waitFor(() => {
			expect(container.querySelectorAll(".mw-ribbon-editor__caption").length).toBeGreaterThan(0)
		})

		const after = measurePositions()
		expect(after).toEqual(before)
	})

	test("selects exact ranges for leading whitespace, punctuation, Unicode, mixed tiers, and unknown confidence", async () => {
		const leadingInput = "  350 5th Ave, New York, NY 10118"

		const leadingNodes: ParsedComponent[] = [
			{ tag: "house_number", value: "350", confidence: 0.96, start: 2, end: 5 },
			{ tag: "street", value: "5th", confidence: 0.72, start: 6, end: 9 },
			{ tag: "street_suffix", value: "Ave", confidence: 0.31, start: 10, end: 13 },
			{ tag: "locality", value: "New York", confidence: null, start: 15, end: 23 },
			{ tag: "region", value: "NY", confidence: 0.95, start: 25, end: 27 },
			{ tag: "postcode", value: "10118", confidence: 0.96, start: 28, end: 33 },
		]

		const { container } = renderComponent(
			<div style={{ width: "760px" }}>
				<AddressRibbonEditor
					value={leadingInput}
					onChange={() => {}}
					annotations={{ input: leadingInput, nodes: leadingNodes }}
				/>
			</div>
		)

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual(["350", "NY", "10118"])
			expect(registeredHighlightTexts(HIGHLIGHT_MID)).toEqual(["5th"])
			expect(registeredHighlightTexts(HIGHLIGHT_LOW)).toEqual(["Ave"])
			expect(registeredHighlightTexts(HIGHLIGHT_NEUTRAL)).toEqual(["New York"])
		})

		// Unknown-confidence span still shows its caption when wide enough.
		const captionTexts = Array.from(container.querySelectorAll(".mw-ribbon-editor__caption")).map(
			(el) => el.textContent
		)

		expect(captionTexts).toContain("locality")
	})

	test("selects exact Unicode ranges for German sharp-s and CJK characters", async () => {
		const german = "  Straußstraße 27, 12623 Berlin"

		const germanNodes: ParsedComponent[] = [
			{ tag: "street", value: "Straußstraße", confidence: 0.94, start: 2, end: 14 },
			{ tag: "house_number", value: "27", confidence: 0.97, start: 15, end: 17 },
			{ tag: "postcode", value: "12623", confidence: 0.96, start: 19, end: 24 },
			{ tag: "locality", value: "Berlin", confidence: 0.98, start: 25, end: 31 },
		]

		renderComponent(
			<div style={{ width: "760px" }}>
				<AddressRibbonEditor value={german} onChange={() => {}} annotations={{ input: german, nodes: germanNodes }} />
			</div>
		)

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual(["Straußstraße", "27", "12623", "Berlin"])
		})
	})

	test("handles wrapped lines, narrow 320px width, and width resizes without overflow or caption collision", async () => {
		let setWidth: ((width: number) => void) | null = null
		const longAddress = "350 5th Ave, San Francisco Metropolitan District, CA 94103"

		const longNodes: ParsedComponent[] = [
			{ tag: "house_number", value: "350", confidence: 0.96, start: 0, end: 3 },
			{ tag: "street", value: "5th", confidence: 0.95, start: 4, end: 7 },
			{ tag: "street_suffix", value: "Ave", confidence: 0.94, start: 8, end: 11 },
			{ tag: "locality", value: "San Francisco Metropolitan District", confidence: 0.92, start: 13, end: 48 },
			{ tag: "region", value: "CA", confidence: 0.97, start: 50, end: 52 },
			{ tag: "postcode", value: "94103", confidence: 0.98, start: 53, end: 58 },
		]

		function Harness(): ReactNode {
			const [width, setWidthState] = useState(320)
			setWidth = setWidthState

			return (
				<div style={{ width: `${width}px` }}>
					<AddressRibbonEditor
						value={longAddress}
						onChange={() => {}}
						annotations={{ input: longAddress, nodes: longNodes }}
					/>
				</div>
			)
		}

		const { container } = renderComponent(<Harness />)
		const frame = container.querySelector(".mw-ribbon-editor__frame") as HTMLDivElement

		await vi.waitFor(() => {
			const captions = container.querySelectorAll(".mw-ribbon-editor__caption")
			expect(captions.length).toBeGreaterThan(0)
		})

		// Wrapped multi-line locality span renders its caption once.
		const localityCaptions = Array.from(container.querySelectorAll(".mw-ribbon-editor__caption")).filter(
			(el) => el.textContent === "locality"
		)

		expect(localityCaptions).toHaveLength(1)
		expect(frame.scrollWidth).toBeLessThanOrEqual(frame.clientWidth + 1)

		// Highlight boxes match tight glyph rectangles rather than spanning the 4rem line-height.
		const highlights = Array.from(container.querySelectorAll(".mw-ribbon-editor__highlight"))
		expect(highlights.length).toBeGreaterThan(0)

		for (const box of highlights) {
			const rect = box.getBoundingClientRect()
			expect(rect.height).toBeGreaterThan(0)
			expect(rect.height).toBeLessThan(40)
		}

		const frameRect = frame.getBoundingClientRect()
		const narrowCaptionRect = localityCaptions[0]?.getBoundingClientRect()
		expect(narrowCaptionRect).toBeTruthy()
		expect((narrowCaptionRect?.left ?? -1) >= frameRect.left).toBe(true)
		expect((narrowCaptionRect?.right ?? Infinity) <= frameRect.right + 1).toBe(true)

		// A wider frame recalculates caption coordinates inside the updated bounds.
		act(() => {
			setWidth?.(720)
		})

		await vi.waitFor(() => {
			const wideRect = container.querySelector(".mw-ribbon-editor__caption")?.getBoundingClientRect()
			expect(wideRect).toBeTruthy()
			expect(wideRect?.top).not.toBe(narrowCaptionRect?.top)
		})
	})

	test("uses browser text rectangles for right-to-left input", async () => {
		const arabic = "شارع الملك فهد 123، الرياض 11564"
		const streetStart = 0
		const streetEnd = arabic.indexOf(" 123")
		const localityStart = arabic.indexOf("الرياض")
		const localityEnd = localityStart + "الرياض".length

		const { container } = renderComponent(
			<div style={{ width: "640px" }}>
				<AddressRibbonEditor
					value={arabic}
					onChange={() => {}}
					annotations={{
						input: arabic,
						nodes: [
							{
								tag: "street",
								value: arabic.slice(streetStart, streetEnd),
								confidence: 0.94,
								start: streetStart,
								end: streetEnd,
							},
							{
								tag: "locality",
								value: arabic.slice(localityStart, localityEnd),
								confidence: 0.92,
								start: localityStart,
								end: localityEnd,
							},
						],
					}}
				/>
			</div>
		)

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual([
				arabic.slice(streetStart, streetEnd),
				arabic.slice(localityStart, localityEnd),
			])
		})

		const frame = container.querySelector(".mw-ribbon-editor__frame") as HTMLDivElement
		const frameRect = frame.getBoundingClientRect()
		const captions = Array.from(container.querySelectorAll(".mw-ribbon-editor__caption"))

		expect(captions.map((el) => el.textContent)).toContain("street")

		for (const caption of captions) {
			const rect = caption.getBoundingClientRect()
			expect(rect.left).toBeGreaterThanOrEqual(frameRect.left - 1)
			expect(rect.right).toBeLessThanOrEqual(frameRect.right + 1)
		}
	})

	test("waits for CJK IME composition commit before calling onChange and clears stale annotations during composition", async () => {
		const changes: string[] = []
		const initial = "東京"

		const { container } = renderComponent(
			<div style={{ width: "640px" }}>
				<AddressRibbonEditor
					value={initial}
					onChange={(next) => changes.push(next)}
					annotations={{
						input: initial,
						nodes: [{ tag: "region", value: "東京", confidence: 0.95, start: 0, end: 2 }],
					}}
				/>
			</div>
		)

		const editable = container.querySelector('[role="textbox"]') as HTMLDivElement

		await vi.waitFor(() => {
			expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual(["東京"])
		})

		// Begin composition and insert uncommitted hiragana.
		act(() => {
			editable.dispatchEvent(new CompositionEvent("compositionstart", { bubbles: true, data: "" }))
			editable.textContent = "東京と"
			editable.dispatchEvent(new InputEvent("input", { bubbles: true, isComposing: true, data: "と" }))
		})

		expect(changes).toEqual([])
		expect(registeredHighlightTexts(HIGHLIGHT_HIGH)).toEqual([])

		// Commit kanji and finish composition.
		act(() => {
			editable.textContent = "東京都"
			editable.dispatchEvent(new CompositionEvent("compositionend", { bubbles: true, data: "都" }))
		})

		expect(changes).toEqual(["東京都"])
	})

	test("staggers contiguous CJK spans into two rows with non-overlapping captions and leader ticks", async () => {
		const tokyo = "東京都千代田区丸の内1丁目9-1"

		const tokyoNodes: ParsedComponent[] = [
			{ tag: "prefecture", value: "東京都", confidence: 0.96, start: 0, end: 3 },
			{ tag: "municipality", value: "千代田区", confidence: 0.96, start: 3, end: 7 },
			{ tag: "district", value: "丸の内", confidence: 0.96, start: 7, end: 10 },
			{ tag: "block", value: "1丁目", confidence: 0.94, start: 10, end: 13 },
			{ tag: "house_number", value: "9-1", confidence: 0.96, start: 13, end: 16 },
		]

		const { container } = renderComponent(
			<div style={{ width: "760px" }}>
				<AddressRibbonEditor value={tokyo} onChange={() => {}} annotations={{ input: tokyo, nodes: tokyoNodes }} />
			</div>
		)

		await vi.waitFor(() => {
			expect(container.querySelectorAll(".mw-ribbon-editor__caption")).toHaveLength(5)
		})

		const captionElements = Array.from(container.querySelectorAll(".mw-ribbon-editor__caption"))

		expect(captionElements.map((el) => el.textContent)).toEqual([
			"prefecture",
			"municipality",
			"district",
			"block",
			"house_number",
		])

		// Verify no two rendered caption boxes overlap on screen.
		const rects = captionElements.map((el) => el.getBoundingClientRect())

		for (let i = 0; i < rects.length; i++) {
			for (let j = i + 1; j < rects.length; j++) {
				const a = rects[i]!
				const b = rects[j]!
				const overlapX = a.left < b.right && b.left < a.right
				const overlapY = a.top < b.bottom && b.top < a.bottom
				expect(overlapX && overlapY).toBe(false)
			}
		}

		// Lower-row captions render vertical leader ticks.
		expect(container.querySelectorAll(".mw-ribbon-editor__tick").length).toBeGreaterThan(0)
	})

	test("shows placeholder when empty and focuses editor when clicking frame padding", async () => {
		const { container } = renderComponent(
			<div style={{ width: "640px" }}>
				<AddressRibbonEditor value="" onChange={() => {}} />
			</div>
		)

		const placeholder = container.querySelector(".mw-ribbon-editor__placeholder")
		const frame = container.querySelector(".mw-ribbon-editor__frame") as HTMLDivElement
		const editable = container.querySelector('[role="textbox"]') as HTMLDivElement

		expect(placeholder?.textContent).toBe("Type or paste an address")
		expect(document.activeElement).not.toBe(editable)

		// Click the bottom padding area of the frame outside the editable text box.
		frame.dispatchEvent(new MouseEvent("mousedown", { bubbles: true, cancelable: true }))
		expect(document.activeElement).toBe(editable)
	})
})
