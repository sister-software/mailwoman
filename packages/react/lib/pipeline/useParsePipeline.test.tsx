// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParseResult } from "@mailwoman/core/pipeline/client-result"
import { act, type ReactNode, useState } from "react"
import { expect, test, vi } from "vitest"
import { userEvent } from "vitest/browser"

import type { PipelineRuntime } from "#pipeline/types"
import { useParsePipeline } from "#pipeline/useParsePipeline"

import { renderComponent } from "../../test/render.tsx"

interface PendingParse {
	input: string
	onStage: (stage: number) => void
	resolve: (result: ParseResult) => void
	reject: (error: Error) => void
}

/**
 * A runtime whose parses settle only when the test settles them, in the order they were asked.
 */
function controlledRuntime(ready = true) {
	const asked: string[] = []
	const pending: PendingParse[] = []

	const runtime: PipelineRuntime = {
		ready,
		parseStageLabels: ["shape", "classify"],
		runParse: (input, { onStage }) => {
			asked.push(input)

			return new Promise<ParseResult>((resolve, reject) => {
				pending.push({ input, onStage, resolve, reject })
			})
		},
	}

	const settle = (index: number, outcome: { answer: string } | { error: string }) => {
		const entry = pending[index]

		if (!entry) throw new Error(`no parse ${index} is pending`)

		if ("error" in outcome) {
			entry.reject(new Error(outcome.error))
		} else {
			// The answer travels in `input`, which the harness renders.
			entry.resolve({
				input: outcome.answer,
				tree: null,
				nodes: [],
				kindResult: null,
				timing: null,
				resolved: null,
				candidates: [],
				fstActive: false,
				fstProvenance: null,
			})
		}
	}

	const emitStage = (index: number, stage: number) => {
		const entry = pending[index]

		if (!entry) throw new Error(`no parse ${index} is pending`)

		entry.onStage(stage)
	}

	return { runtime, asked, settle, emitStage }
}

function Harness({ runtime }: { runtime: PipelineRuntime }): ReactNode {
	const pipeline = useParsePipeline({ runtime, defaultText: "" })
	const answer = pipeline.result?.input ?? ""

	return (
		<div>
			<span className="busy">{pipeline.busy ? "yes" : "no"}</span>
			<span className="answer">{answer}</span>
			<span className="error">{pipeline.parseError ?? ""}</span>
			<button type="button" className="submit-a" onClick={() => void pipeline.submit("a")}>
				a
			</button>
			<button type="button" className="submit-b" onClick={() => void pipeline.submit("b")}>
				b
			</button>
			<button type="button" className="reset" onClick={pipeline.reset}>
				reset
			</button>
		</div>
	)
}

const text = (container: HTMLElement, selector: string) => container.querySelector(selector)?.textContent ?? ""

const click = (container: HTMLElement, selector: string) =>
	userEvent.click(container.querySelector(selector) as HTMLButtonElement)

test("a query submitted during a parse runs once that parse settles, and its result is the one shown", async () => {
	const { runtime, asked, settle } = controlledRuntime()
	const { container } = renderComponent(<Harness runtime={runtime} />)

	await click(container, ".submit-a")
	await vi.waitFor(() => expect(asked).toEqual(["a"]))

	await click(container, ".submit-b")
	settle(0, { answer: "for a" })

	await vi.waitFor(() => expect(asked).toEqual(["a", "b"]))
	settle(1, { answer: "for b" })

	await vi.waitFor(() => expect(text(container, ".answer")).toBe("for b"))
	expect(text(container, ".busy")).toBe("no")
})

test("a failed parse shows its error without the previous result, and reset clears both", async () => {
	const { runtime, asked, settle } = controlledRuntime()
	const { container } = renderComponent(<Harness runtime={runtime} />)

	await click(container, ".submit-a")
	await vi.waitFor(() => expect(asked).toHaveLength(1))
	settle(0, { answer: "for a" })
	await vi.waitFor(() => expect(text(container, ".answer")).toBe("for a"))

	await click(container, ".submit-b")
	await vi.waitFor(() => expect(asked).toHaveLength(2))
	settle(1, { error: "parse boom" })

	await vi.waitFor(() => expect(text(container, ".error")).toBe("parse boom"))
	expect(text(container, ".answer")).toBe("")

	await click(container, ".reset")
	await vi.waitFor(() => expect(text(container, ".error")).toBe(""))
})

test("rapid live edits skip intermediate revisions and drop obsolete results, errors, and stage updates", async () => {
	const { runtime, asked, settle, emitStage } = controlledRuntime()

	function LiveHarness(): ReactNode {
		const pipeline = useParsePipeline({ runtime, defaultText: "", live: true, slowParseDelayMs: 60 })

		return (
			<div>
				<span className="busy">{pipeline.busy ? "yes" : "no"}</span>
				<span className="slow">{pipeline.slowBusy ? "yes" : "no"}</span>
				<span className="stage">{pipeline.parseStage}</span>
				<span className="current">{pipeline.isResultCurrent ? "yes" : "no"}</span>
				<span className="answer">{pipeline.result?.input ?? ""}</span>
				<span className="error">{pipeline.parseError ?? ""}</span>
				<button type="button" className="edit-a" onClick={() => pipeline.setText("350 5th A")}>
					a
				</button>
				<button
					type="button"
					className="edit-burst"
					onClick={() => {
						pipeline.setText("350 5th Av")
						pipeline.setText("350 5th Ave")
					}}
				>
					burst
				</button>
			</div>
		)
	}

	const { container } = renderComponent(<LiveHarness />)

	await click(container, ".edit-a")
	await vi.waitFor(() => expect(asked).toEqual(["350 5th A"]))

	// Two more rapid edits arrive while the first parse is still running; `Av` must be skipped.
	await click(container, ".edit-burst")

	// Obsolete stage progress and failure from the first parse must not surface.
	act(() => {
		emitStage(0, 1)
	})

	expect(text(container, ".stage")).toBe("0")

	await act(async () => {
		settle(0, { error: "stale boom" })
	})

	await vi.waitFor(() => expect(asked).toEqual(["350 5th A", "350 5th Ave"]))
	expect(text(container, ".error")).toBe("")
	expect(text(container, ".answer")).toBe("")
	expect(text(container, ".current")).toBe("no")

	// Slow busy becomes true if the parse exceeds the delay.
	await vi.waitFor(() => expect(text(container, ".slow")).toBe("yes"))

	await act(async () => {
		settle(1, { answer: "350 5th Ave" })
	})

	await vi.waitFor(() => expect(text(container, ".answer")).toBe("350 5th Ave"))
	expect(text(container, ".current")).toBe("yes")
	expect(text(container, ".busy")).toBe("no")
	expect(text(container, ".slow")).toBe("no")
})

test("clearing the field invalidates an in-flight parse so neither its result nor its error can appear", async () => {
	const { runtime, asked, settle } = controlledRuntime()

	function LiveHarness(): ReactNode {
		const pipeline = useParsePipeline({ runtime, defaultText: "350 5th Ave", live: true })

		return (
			<div>
				<span className="busy">{pipeline.busy ? "yes" : "no"}</span>
				<span className="answer">{pipeline.result?.input ?? ""}</span>
				<span className="error">{pipeline.parseError ?? ""}</span>
				<button type="button" className="edit-next" onClick={() => pipeline.setText("1600 Pennsylvania Ave")}>
					next
				</button>
				<button type="button" className="clear-field" onClick={() => pipeline.setText("   ")}>
					clear
				</button>
			</div>
		)
	}

	const { container } = renderComponent(<LiveHarness />)
	await vi.waitFor(() => expect(asked).toEqual(["350 5th Ave"]))

	await act(async () => {
		settle(0, { answer: "350 5th Ave" })
	})

	await vi.waitFor(() => expect(text(container, ".answer")).toBe("350 5th Ave"))

	// Trigger a second parse, then clear the editor before it resolves.
	await click(container, ".edit-next")
	await vi.waitFor(() => expect(asked).toEqual(["350 5th Ave", "1600 Pennsylvania Ave"]))

	await click(container, ".clear-field")
	await vi.waitFor(() => expect(text(container, ".answer")).toBe(""))
	expect(text(container, ".busy")).toBe("no")

	// The obsolete parse finishes after the clear and must not restore a result.
	await act(async () => {
		settle(1, { answer: "1600 Pennsylvania Ave" })

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 20)
		})
	})

	expect(text(container, ".answer")).toBe("")
	expect(text(container, ".error")).toBe("")
})

test("picking a preset during loading parses the chosen preset once the model becomes ready", async () => {
	const ctrl = controlledRuntime(false)

	function LoadingHarness(): ReactNode {
		const [ready, setReady] = useState(false)
		const runtime: PipelineRuntime = { ...ctrl.runtime, ready }
		const pipeline = useParsePipeline({ runtime, defaultText: "350 5th Ave, New York, NY 10118", live: true })

		return (
			<div>
				<span className="text">{pipeline.text}</span>
				<span className="answer">{pipeline.result?.input ?? ""}</span>
				<button
					type="button"
					className="pick-preset"
					onClick={() => pipeline.setText("181 Rue du Chevaleret, 75013 Paris, France")}
				>
					preset
				</button>
				<button type="button" className="mark-ready" onClick={() => setReady(true)}>
					ready
				</button>
			</div>
		)
	}

	const { container } = renderComponent(<LoadingHarness />)
	expect(ctrl.asked).toEqual([])

	// User picks a preset while the model is still loading.
	await click(container, ".pick-preset")
	await vi.waitFor(() => expect(text(container, ".text")).toBe("181 Rue du Chevaleret, 75013 Paris, France"))
	expect(ctrl.asked).toEqual([])

	// Model becomes ready -> parses the chosen preset, never the replaced default text.
	await click(container, ".mark-ready")
	await vi.waitFor(() => expect(ctrl.asked).toEqual(["181 Rue du Chevaleret, 75013 Paris, France"]))

	await act(async () => {
		ctrl.settle(0, { answer: "181 Rue du Chevaleret, 75013 Paris, France" })
	})

	await vi.waitFor(() => expect(text(container, ".answer")).toBe("181 Rue du Chevaleret, 75013 Paris, France"))
})

test("switching models invalidates an in-flight parse from the previous model and parses with the new model", async () => {
	const modelA = controlledRuntime(true)
	const modelB = controlledRuntime(false)

	function ModelSwitchHarness(): ReactNode {
		const [modelKey, setModelKey] = useState<"en-us" | "cjk">("en-us")
		const [bReady, setBReady] = useState(false)
		const runtime: PipelineRuntime = modelKey === "en-us" ? modelA.runtime : { ...modelB.runtime, ready: bReady }

		const pipeline = useParsePipeline({
			runtime,
			defaultText: "東京都千代田区丸の内1丁目9-1",
			modelKey,
			live: true,
		})

		return (
			<div>
				<span className="answer">{pipeline.result?.input ?? ""}</span>
				<span className="error">{pipeline.parseError ?? ""}</span>
				<span className="current">{pipeline.isResultCurrent ? "yes" : "no"}</span>
				<button type="button" className="switch-b" onClick={() => setModelKey("cjk")}>
					switch
				</button>
				<button type="button" className="ready-b" onClick={() => setBReady(true)}>
					ready-b
				</button>
			</div>
		)
	}

	const { container } = renderComponent(<ModelSwitchHarness />)
	await vi.waitFor(() => expect(modelA.asked).toEqual(["東京都千代田区丸の内1丁目9-1"]))

	// Switch to model B while model A's parse is still pending.
	await click(container, ".switch-b")

	// Model A finishes late with a result, and the hook drops it.
	await act(async () => {
		modelA.settle(0, { answer: "from-model-a" })

		await new Promise<void>((resolve) => {
			setTimeout(resolve, 20)
		})
	})

	expect(text(container, ".answer")).toBe("")
	expect(text(container, ".current")).toBe("no")

	// Model B finishes loading and parses the current address.
	await click(container, ".ready-b")
	await vi.waitFor(() => expect(modelB.asked).toEqual(["東京都千代田区丸の内1丁目9-1"]))

	await act(async () => {
		modelB.settle(0, { answer: "from-model-b" })
	})

	await vi.waitFor(() => expect(text(container, ".answer")).toBe("from-model-b"))
	expect(text(container, ".current")).toBe("yes")
})
