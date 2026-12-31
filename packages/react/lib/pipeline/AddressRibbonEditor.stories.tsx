// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import type { ParsedComponent, ParseResult } from "@mailwoman/core/pipeline/client-result"
import type { Meta, StoryObj } from "@storybook/react-vite"
import { type ReactNode, useMemo, useState } from "react"

import type { PipelineRuntime } from "#pipeline/types"
import { useParsePipeline } from "#pipeline/useParsePipeline"

import { type AddressRibbonAnnotations, AddressRibbonEditor } from "./AddressRibbonEditor.tsx"
import { ComponentTable } from "./ComponentTable.tsx"

const EMPIRE_STATE = "350 5th Ave, New York, NY 10118"

const POPULATED_NODES: ParsedComponent[] = [
	{ tag: "house_number", value: "350", confidence: 0.96, start: 0, end: 3 },
	{ tag: "street", value: "5th", confidence: 0.97, start: 4, end: 7 },
	{ tag: "street_suffix", value: "Ave", confidence: 0.96, start: 8, end: 11 },
	{ tag: "locality", value: "New York", confidence: 0.97, start: 13, end: 21 },
	{ tag: "region", value: "NY", confidence: 0.95, start: 23, end: 25 },
	{ tag: "postcode", value: "10118", confidence: 0.96, start: 26, end: 31 },
]

const MIXED_ADDRESS = "350 5th Ave, New York, NY 10118"

const MIXED_NODES: ParsedComponent[] = [
	{ tag: "house_number", value: "350", confidence: 0.96, start: 0, end: 3 },
	{ tag: "street", value: "5th", confidence: 0.66, start: 4, end: 7 },
	{ tag: "street_suffix", value: "Ave", confidence: 0.34, start: 8, end: 11 },
	{ tag: "locality", value: "New York", confidence: null, start: 13, end: 21 },
	{ tag: "region", value: "NY", confidence: 0.95, start: 23, end: 25 },
	{ tag: "postcode", value: "10118", confidence: 0.58, start: 26, end: 31 },
]

function parseFixedTokens(input: string): ParsedComponent[] {
	if (input === EMPIRE_STATE) return POPULATED_NODES

	const tags = ["house_number", "street", "street_suffix", "locality", "region", "postcode"]
	const nodes: ParsedComponent[] = []
	const matcher = /[^\s,]+/gu
	let index = 0

	for (const match of input.matchAll(matcher)) {
		const token = match[0]
		const start = match.index

		if (start == null) continue

		nodes.push({
			tag: tags[index % tags.length] ?? "locality",
			value: token,
			confidence: index % 3 === 0 ? 0.95 : index % 3 === 1 ? 0.68 : 0.41,
			start,
			end: start + token.length,
		})

		index += 1
	}

	return nodes
}

function StaticRibbonDemo({ initialValue, nodes }: { initialValue: string; nodes: ParsedComponent[] }): ReactNode {
	const [value, setValue] = useState(initialValue)
	const annotations: AddressRibbonAnnotations | null = value === initialValue ? { input: initialValue, nodes } : null

	return (
		<div style={{ maxWidth: "60rem", margin: "0 auto" }}>
			<AddressRibbonEditor value={value} onChange={setValue} annotations={annotations} />
			<ComponentTable nodes={annotations ? nodes : []} />
		</div>
	)
}

function DelayedParseDemo(): ReactNode {
	const runtime = useMemo<PipelineRuntime>(
		() => ({
			ready: true,
			parseStageLabels: ["Analyzing input shape…", "Running neural classifier…"],
			runParse: async (input, { onStage }): Promise<ParseResult> => {
				onStage(0)

				await new Promise<void>((resolve) => {
					setTimeout(resolve, 300)
				})

				onStage(1)

				await new Promise<void>((resolve) => {
					setTimeout(resolve, 350)
				})

				const nodes = parseFixedTokens(input)

				return {
					input,
					tree: null,
					nodes,
					kindResult: { kind: "structured_address", confidence: 0.9, alternatives: [] },
					timing: { shape: 1.2, classify: 648.8, resolve: null },
					resolved: null,
					candidates: [],
					fstActive: false,
					fstProvenance: null,
				}
			},
		}),
		[]
	)

	const pipeline = useParsePipeline({
		runtime,
		defaultText: EMPIRE_STATE,
		live: true,
		slowParseDelayMs: 250,
	})

	const annotations: AddressRibbonAnnotations | null =
		pipeline.isResultCurrent && pipeline.result ? { input: pipeline.result.input, nodes: pipeline.result.nodes } : null

	return (
		<div style={{ maxWidth: "60rem", margin: "0 auto" }}>
			<AddressRibbonEditor value={pipeline.text} onChange={pipeline.setText} annotations={annotations} />
			<div style={{ minHeight: "1.75rem", marginTop: "8px", color: "var(--ss-color-content-secondary)" }} role="status">
				{pipeline.slowBusy ? "Parsing…" : null}
			</div>
			{pipeline.result ? <ComponentTable nodes={pipeline.result.nodes} /> : null}
		</div>
	)
}

const meta = {
	title: "Pipeline/AddressRibbonEditor",
	component: AddressRibbonEditor,
	tags: ["autodocs"],
} satisfies Meta<typeof AddressRibbonEditor>

export default meta

type Story = StoryObj<typeof meta>

/**
 * Populated address ribbon with high-confidence spans matching the visual reference.
 */
export const Populated: Story = {
	args: {
		value: EMPIRE_STATE,
		onChange: () => {},
		annotations: { input: EMPIRE_STATE, nodes: POPULATED_NODES },
	},
	render: () => <StaticRibbonDemo initialValue={EMPIRE_STATE} nodes={POPULATED_NODES} />,
}

/**
 * Mixed confidence tiers (high, mid, low) alongside an unmeasured confidence span rendered neutrally.
 */
export const MixedAndUnmeasuredConfidence: Story = {
	args: {
		value: MIXED_ADDRESS,
		onChange: () => {},
		annotations: { input: MIXED_ADDRESS, nodes: MIXED_NODES },
	},
	render: () => <StaticRibbonDemo initialValue={MIXED_ADDRESS} nodes={MIXED_NODES} />,
}

const TOKYO = "東京都千代田区丸の内1丁目9-1"

const TOKYO_NODES: ParsedComponent[] = [
	{ tag: "prefecture", value: "東京都", confidence: 0.96, start: 0, end: 3 },
	{ tag: "municipality", value: "千代田区", confidence: 0.96, start: 3, end: 7 },
	{ tag: "district", value: "丸の内", confidence: 0.96, start: 7, end: 10 },
	{ tag: "block", value: "1丁目", confidence: 0.94, start: 10, end: 13 },
	{ tag: "house_number", value: "9-1", confidence: 0.96, start: 13, end: 16 },
]

/**
 * Contiguous Japanese address showing staggered two-row captions and leader ticks.
 */
export const ContiguousCJK: Story = {
	args: {
		value: TOKYO,
		onChange: () => {},
		annotations: { input: TOKYO, nodes: TOKYO_NODES },
	},
	render: () => <StaticRibbonDemo initialValue={TOKYO} nodes={TOKYO_NODES} />,
}

/**
 * Interactive editor backed by a delayed parser.
 *
 * Edits clear stale highlights immediately and surface a delayed Parsing status.
 */
export const DelayedParse: Story = {
	args: {
		value: EMPIRE_STATE,
		onChange: () => {},
	},
	render: () => <DelayedParseDemo />,
}
