// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { decodeAsJSON, flattenTreeNodes } from "@mailwoman/core/decoder"
import { prettyJSON } from "@mailwoman/core/values/json"
import { loadNeuralClassifierFromURLs, type LoadResult } from "@mailwoman/neural/web/loader"

type ModelFamily = "en-us" | "cjk"

type ModelSelection = "auto" | ModelFamily

const HF_MODEL_BASES: Record<ModelFamily, string> = {
	"en-us": "https://huggingface.co/sister-software/mailwoman-en-us/resolve/main",
	cjk: "https://huggingface.co/sister-software/mailwoman-cjk/resolve/main",
}

const CJK_SCRIPT_PATTERN = /[\p{Script=Han}\p{Script=Hiragana}\p{Script=Katakana}\p{Script=Hangul}]/u

interface PresetAddress {
	label: string
	address: string
	family: ModelFamily
}

const PRESETS: readonly PresetAddress[] = [
	{ label: "New York (US)", address: "350 5th Ave, New York, NY 10118", family: "en-us" },
	{ label: "Messy lowercase (US)", address: "1600 pennsylvania ave nw washington dc 20500", family: "en-us" },
	{ label: "Paris (FR)", address: "181 Rue du Chevaleret, 75013 Paris, France", family: "en-us" },
	{ label: "Berlin (DE)", address: "Straußstraße 27, 12623 Berlin", family: "en-us" },
	{ label: "London (GB)", address: "55 Old Oak Common Lane, East Acton, London W3 7BA", family: "en-us" },
	{ label: "Bengaluru (IN)", address: "12 MG Road, Indiranagar, Bengaluru, Karnataka 560038", family: "en-us" },
	{ label: "Tokyo (JP)", address: "東京都千代田区丸の内1丁目9-1", family: "cjk" },
	{ label: "Seoul (KR)", address: "서울특별시 중구 세종대로 110", family: "cjk" },
	{ label: "Taipei (TW)", address: "台北市信義區市府路1號", family: "cjk" },
]

const loadedModels = new Map<ModelFamily, Promise<LoadResult>>()

const form = document.querySelector<HTMLFormElement>("#parse-form")!
const input = document.querySelector<HTMLInputElement>("#address-input")!
const modelSelect = document.querySelector<HTMLSelectElement>("#model-select")!
const parseButton = document.querySelector<HTMLButtonElement>("#parse-btn")!
const presetsContainer = document.querySelector<HTMLDivElement>("#presets")!
const statusBar = document.querySelector<HTMLDivElement>("#status-bar")!
const statusText = document.querySelector<HTMLSpanElement>("#status-text")!
const metaText = document.querySelector<HTMLSpanElement>("#meta-text")!
const progressTrack = document.querySelector<HTMLDivElement>("#progress-track")!
const progressFill = document.querySelector<HTMLDivElement>("#progress-fill")!
const spanChips = document.querySelector<HTMLDivElement>("#span-chips")!
const componentTable = document.querySelector<HTMLTableElement>("#component-table")!
const componentTbody = document.querySelector<HTMLTableSectionElement>("#component-tbody")!
const jsonOutput = document.querySelector<HTMLPreElement>("#json-output")!
const copyButton = document.querySelector<HTMLButtonElement>("#copy-btn")!

let lastJSON = ""

function setStatus(message: string, isError = false): void {
	statusText.textContent = message
	statusBar.classList.toggle("error", isError)
}

function setProgress(fraction: number | null): void {
	if (fraction == null) {
		progressTrack.hidden = true
		progressFill.style.width = "0%"

		return
	}

	progressTrack.hidden = false
	progressFill.style.width = `${Math.round(Math.max(0, Math.min(1, fraction)) * 100)}%`
}

function trackingFetch(onModelBytes: (loaded: number, total: number | null) => void): typeof fetch {
	return async (resource, init) => {
		const response = await fetch(resource, init)
		const url = typeof resource === "string" ? resource : resource instanceof URL ? resource.href : resource.url

		if (!url.endsWith(".onnx") || !response.ok || !response.body) {
			return response
		}

		const contentLength = Number(response.headers.get("content-length") ?? 0) || null
		const reader = response.body.getReader()
		const chunks: Uint8Array[] = []
		let loaded = 0

		for (;;) {
			const { done, value } = await reader.read()

			if (done) break
			chunks.push(value)
			loaded += value.byteLength
			onModelBytes(loaded, contentLength)
		}

		const merged = new Uint8Array(loaded)
		let offset = 0

		for (const chunk of chunks) {
			merged.set(chunk, offset)
			offset += chunk.byteLength
		}

		return new Response(merged, { status: response.status, statusText: response.statusText, headers: response.headers })
	}
}

function chooseFamily(text: string, selection: ModelSelection): ModelFamily {
	if (selection !== "auto") return selection

	return CJK_SCRIPT_PATTERN.test(text) ? "cjk" : "en-us"
}

function loadClassifierFamily(family: ModelFamily): Promise<LoadResult> {
	const existing = loadedModels.get(family)

	if (existing) return existing

	const base = HF_MODEL_BASES[family]
	const label = family === "cjk" ? "mailwoman-cjk v0.0.3 (~30 MiB)" : "mailwoman-en-us v12.0.0 (~22 MiB)"

	setStatus(`Downloading ${label} from Hugging Face…`)
	setProgress(0.02)

	const fetchImpl = trackingFetch((loaded, total) => {
		if (total) {
			setProgress(loaded / total)
			setStatus(`Downloading ${label}… ${(loaded / 1_048_576).toFixed(1)} / ${(total / 1_048_576).toFixed(1)} MiB`)
		}
	})

	const wasmPathsRoot = new URL("./ort/", globalThis.location.href).href

	const promise = (
		family === "cjk"
			? loadNeuralClassifierFromURLs({
					modelURL: `${base}/model.onnx`,
					charVocabURL: `${base}/char-vocab.json`,
					modelCardURL: `${base}/model-card.json`,
					postcodeBinaryURLs: [],
					pairIndexURLs: [],
					runner: { wasmPathsRoot },
					fetchImpl,
				})
			: loadNeuralClassifierFromURLs({
					modelURL: `${base}/model.onnx`,
					modelCardURL: `${base}/model-card.json`,
					postcodeBinaryURLs: [`${base}/postcode-us.bin`],
					postcodePrefixURLs: [`${base}/postcode-prefix-us.bin`],
					pairIndexURLs: [`${base}/pair-index-us.bin`],
					runner: { wasmPathsRoot },
					fetchImpl,
				})
	).catch((error) => {
		loadedModels.delete(family)
		throw error
	})

	loadedModels.set(family, promise)

	return promise
}

async function runParse(): Promise<void> {
	const raw = input.value.trim()

	if (!raw) {
		setStatus("Enter an address to parse.", true)

		return
	}

	const family = chooseFamily(raw, modelSelect.value as ModelSelection)

	parseButton.disabled = true
	metaText.textContent = ""

	try {
		const loaded = await loadClassifierFamily(family)

		setProgress(null)
		setStatus(`Parsing with ${family === "cjk" ? "mailwoman-cjk v0.0.3" : "mailwoman-en-us v12.0.0"}…`)

		const pairPrior = loaded.selectPairIndexForText(raw)
		const t0 = performance.now()
		const tree = await loaded.classifier.parse(raw, pairPrior ? { placetypePair: pairPrior } : undefined)
		const elapsedMs = performance.now() - t0
		const components = decodeAsJSON(tree)
		const nodes = flattenTreeNodes(tree)

		spanChips.replaceChildren()
		componentTbody.replaceChildren()

		for (const node of nodes) {
			const chip = document.createElement("span")
			const tag = document.createElement("span")
			const value = document.createElement("span")

			chip.className = "span-chip"
			tag.className = "span-tag"
			tag.textContent = node.tag
			value.textContent = node.text
			chip.append(tag, value)
			spanChips.append(chip)

			const row = document.createElement("tr")
			const tagCell = document.createElement("td")
			const valueCell = document.createElement("td")

			tagCell.textContent = node.tag
			valueCell.textContent = node.text
			row.append(tagCell, valueCell)
			componentTbody.append(row)
		}

		componentTable.hidden = nodes.length === 0

		const payload = {
			model: family === "cjk" ? "sister-software/mailwoman-cjk@v0.0.3" : "sister-software/mailwoman-en-us@v12.0.0",
			backend: loaded.diagnostics?.backend ?? "wasm",
			parseMs: Number(elapsedMs.toFixed(1)),
			raw: tree.raw,
			components,
		}

		lastJSON = prettyJSON(payload).trimEnd()
		jsonOutput.textContent = lastJSON
		copyButton.disabled = false

		setStatus(`Parsed ${nodes.length} component${nodes.length === 1 ? "" : "s"} locally in browser.`)
		metaText.textContent = `${family} · ${loaded.diagnostics?.backend ?? "wasm"} · ${elapsedMs.toFixed(1)} ms`
	} catch (error) {
		setProgress(null)
		setStatus(`Parse failed: ${error instanceof Error ? error.message : String(error)}`, true)
	} finally {
		parseButton.disabled = false
	}
}

for (const preset of PRESETS) {
	const button = document.createElement("button")

	button.type = "button"
	button.className = "preset-chip"
	button.textContent = preset.label

	button.addEventListener("click", () => {
		input.value = preset.address
		void runParse()
	})

	presetsContainer.append(button)
}

form.addEventListener("submit", (event) => {
	event.preventDefault()
	void runParse()
})

copyButton.addEventListener("click", async () => {
	if (!lastJSON) return

	try {
		await navigator.clipboard.writeText(lastJSON)
		copyButton.textContent = "Copied"

		globalThis.setTimeout(() => {
			copyButton.textContent = "Copy JSON"
		}, 1200)
	} catch {
		setStatus("Clipboard copy was blocked by the browser.", true)
	}
})

// Parse the initial preset automatically on page load so visitors see a live result immediately.
void runParse()
