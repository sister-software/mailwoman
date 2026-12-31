// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CompareToggle } from "@mailwoman/react/map/geocoder/CompareToggle"
import { PlaceAutocomplete } from "@mailwoman/react/map/geocoder/PlaceAutocomplete"
import { ResultPanel } from "@mailwoman/react/map/geocoder/ResultPanel"
import { VersionPicker } from "@mailwoman/react/map/geocoder/VersionPicker"
import { useState } from "react"
import { expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import { FAKE_SUGGESTIONS, makeFakeParseResult } from "#map/geocoder/fake-runtime"
import { usePlaceAutocomplete } from "#map/geocoder/usePlaceAutocomplete"
import type { AutocompleteRequestOptions, Suggestion, VersionOption } from "#map/types"
import { actDelay } from "#test/act"
import { renderComponent } from "#test/render"

const VERSIONS: VersionOption[] = [
	{ version: "v7.2.0", label: "v7.2.0 (latest)" },
	{ version: "v7.1.0", label: "v7.1.0" },
]

test("VersionPicker renders options and fires onSelect", async () => {
	const onSelect = vi.fn()
	const { container } = renderComponent(<VersionPicker versions={VERSIONS} selected="v7.2.0" onSelect={onSelect} />)

	const select = container.querySelector("#mw-demo-version") as HTMLSelectElement
	expect(select).not.toBeNull()
	expect(select.querySelectorAll("option")).toHaveLength(2)

	await userEvent.selectOptions(select, "v7.1.0")
	expect(onSelect).toHaveBeenCalledWith("v7.1.0")
})

test("VersionPicker renders nothing with fewer than two versions", () => {
	const { container } = renderComponent(
		<VersionPicker versions={[VERSIONS[0]!]} selected="v7.2.0" onSelect={() => {}} />
	)

	expect(container.querySelector("#mw-demo-version")).toBeNull()
})

test("CompareToggle reveals the compare select (primary excluded) when turned on", async () => {
	function Harness() {
		const [mode, setMode] = useState(false)
		const [version, setVersion] = useState<string | null>(null)

		return (
			<CompareToggle
				versions={[...VERSIONS, { version: "v6.4.0", label: "v6.4.0" }]}
				primaryVersion="v7.2.0"
				compareMode={mode}
				onCompareModeChange={setMode}
				compareVersion={version}
				onCompareVersionChange={setVersion}
			/>
		)
	}

	const { container } = renderComponent(<Harness />)

	expect(container.querySelector("#mw-demo-compare-version")).toBeNull()

	await userEvent.click(container.querySelector('input[type="checkbox"]') as HTMLInputElement)

	const select = container.querySelector("#mw-demo-compare-version") as HTMLSelectElement
	expect(select).not.toBeNull()
	const values = Array.from(select.querySelectorAll("option")).map((o) => (o as HTMLOptionElement).value)
	expect(values).not.toContain("v7.2.0")
	expect(values).toContain("v7.1.0")
	expect(values).toContain("v6.4.0")
})

test("ResultPanel renders components + resolved place, and switches candidate", async () => {
	function Harness() {
		const [index, setIndex] = useState(0)
		const result = makeFakeParseResult()

		return (
			<div className="mw-pipeline-explorer">
				<ResultPanel
					result={result}
					selectedCandidate={result.candidates[index] ?? null}
					selectedCandidateIndex={index}
					onSelectCandidate={setIndex}
				/>
			</div>
		)
	}

	const { container } = renderComponent(<Harness />)

	expect(container.textContent).toContain("Parsed components")
	expect(container.textContent).toContain("house_number")
	expect(container.querySelector(".mw-resolved")?.textContent).toContain("locality")

	// The second fake candidate is a region.
	await userEvent.click(container.querySelectorAll(".mw-candidates__btn")[1] as HTMLElement)
	await vi.waitFor(() => expect(container.querySelector(".mw-resolved")?.textContent).toContain("region"))
})

test("ResultPanel renders the injected failure slot when nothing resolved", () => {
	const result = { ...makeFakeParseResult(), resolved: null, candidates: [] }

	const { container } = renderComponent(
		<ResultPanel
			result={result}
			selectedCandidate={null}
			selectedCandidateIndex={0}
			onSelectCandidate={() => {}}
			failure={() => <p className="mw-test-failure">no resolve</p>}
		/>
	)

	expect(container.querySelector(".mw-test-failure")?.textContent).toBe("no resolve")
	expect(container.querySelector(".mw-resolved")).toBeNull()
})

function AutocompleteHarness({
	autocomplete,
	onSelectSuggestion,
}: {
	autocomplete: (q: string, options?: AutocompleteRequestOptions) => Promise<Suggestion[]>
	onSelectSuggestion?: (suggestion: Suggestion) => void
}) {
	const [text, setText] = useState("")

	const ac = usePlaceAutocomplete({
		text,
		setText,
		autocomplete,
		onSelectSuggestion,
		debounceMs: 10,
		minChars: 1,
	})

	return (
		<div>
			<input
				data-testid="ac-input"
				value={text}
				onChange={(e) => setText(e.target.value)}
				onKeyDown={ac.onInputKeyDown}
				{...ac.inputProps}
			/>
			<PlaceAutocomplete
				suggestions={ac.suggestions}
				activeIndex={ac.activeIndex}
				onPick={ac.pick}
				onHover={ac.setActiveIndex}
				listboxID={ac.listboxID}
				optionID={ac.optionID}
			/>
		</div>
	)
}

test("usePlaceAutocomplete suggests on type, sends full input, and emits structured suggestion on pick", async () => {
	const onSelectSuggestion = vi.fn()

	const autocomplete = async (q: string): Promise<Suggestion[]> =>
		FAKE_SUGGESTIONS.filter((s) => s.value.toLowerCase().startsWith(q.toLowerCase()))

	const { container } = renderComponent(
		<AutocompleteHarness autocomplete={autocomplete} onSelectSuggestion={onSelectSuggestion} />
	)

	const input = container.querySelector('[data-testid="ac-input"]') as HTMLInputElement
	await userEvent.type(input, "New")

	// Three fake suggestions start with "New".
	await vi.waitFor(() => expect(container.querySelectorAll('[role="option"]')).toHaveLength(3))
	expect(input.getAttribute("aria-expanded")).toBe("true")

	// A click on an option fills the input and emits the full structured Suggestion object.
	await userEvent.click(container.querySelectorAll('[role="option"]')[0] as HTMLElement)
	await vi.waitFor(() => expect(input.value).toBe("New York"))
	await vi.waitFor(() => expect(container.querySelectorAll('[role="option"]')).toHaveLength(0))
	expect(onSelectSuggestion).toHaveBeenCalledWith(expect.objectContaining({ value: "New York" }))
})

test("usePlaceAutocomplete dispatches digit-leading queries and aborts superseded requests", async () => {
	const signals: AbortSignal[] = []

	const autocomplete = vi.fn(async (q: string, options?: AutocompleteRequestOptions): Promise<Suggestion[]> => {
		if (options?.signal) {
			signals.push(options.signal)
		}

		return [{ id: 1, value: q, label: `${q}, US`, kind: "postcode", placetype: "postalcode", lat: 40.86, lon: -73.12 }]
	})

	const { container } = renderComponent(<AutocompleteHarness autocomplete={autocomplete} />)

	const input = container.querySelector('[data-testid="ac-input"]') as HTMLInputElement
	await userEvent.type(input, "11755")

	await vi.waitFor(() => expect(autocomplete).toHaveBeenCalled())
	expect(autocomplete).toHaveBeenLastCalledWith("11755", expect.objectContaining({ signal: expect.any(AbortSignal) }))
	await vi.waitFor(() => expect(container.querySelectorAll('[role="option"]')).toHaveLength(1))

	// A new keystroke aborts the previous request's AbortSignal.
	const priorSignal = signals.at(-1)
	await userEvent.type(input, "0")
	await actDelay(40)
	expect(priorSignal?.aborted).toBe(true)
})
