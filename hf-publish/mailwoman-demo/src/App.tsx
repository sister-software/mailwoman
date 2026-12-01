// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CopyButton } from "@mailwoman/react/common/CopyButton"
import { KindBadge } from "@mailwoman/react/common/KindBadge"
import { LoadingIndicator } from "@mailwoman/react/common/LoadingIndicator"
import { PresetChips } from "@mailwoman/react/common/PresetChips"
import { VersionPicker } from "@mailwoman/react/map/geocoder/VersionPicker"
import { ComponentTable } from "@mailwoman/react/pipeline/ComponentTable"
import { buildParsePayload } from "@mailwoman/react/pipeline/copy"
import { SpanHighlight } from "@mailwoman/react/pipeline/SpanHighlight"
import { TimingPanel } from "@mailwoman/react/pipeline/TimingPanel"
import { TreeView } from "@mailwoman/react/pipeline/TreeView"
import { useParsePipeline } from "@mailwoman/react/pipeline/useParsePipeline"
import { type ReactNode, useEffect, useRef, useState } from "react"

import {
	DEFAULT_ADDRESS,
	DEMO_PRESETS,
	HF_MODEL_VERSIONS,
	type ModelSelection,
	useHFParseRuntime,
} from "./hf-runtime.ts"

function useSystemTheme(): void {
	useEffect(() => {
		const media = globalThis.matchMedia("(prefers-color-scheme: dark)")

		const apply = () => {
			document.documentElement.dataset.theme = media.matches ? "dark" : "light"
		}

		apply()
		media.addEventListener("change", apply)

		return () => media.removeEventListener("change", apply)
	}, [])
}

export function App(): ReactNode {
	useSystemTheme()

	const [selection, setSelection] = useState<ModelSelection>("auto")
	const { runtime, activeModel } = useHFParseRuntime(selection)
	const pipeline = useParsePipeline({ runtime, defaultText: DEFAULT_ADDRESS })
	const { text, setText, busy, parseStage, result, parseError, submit } = pipeline

	// Parse the initial preset once when the default model finishes loading so visitors see a live result immediately.
	const parsedInitialRef = useRef(false)

	useEffect(() => {
		if (!runtime.ready || parsedInitialRef.current) return

		parsedInitialRef.current = true
		void submit(DEFAULT_ADDRESS)
	}, [runtime.ready, submit])

	const loading = runtime.loading
	const errorMessage = parseError ?? runtime.errorMessage ?? null
	const hasTree = Boolean((result?.tree as { roots?: unknown[] } | null)?.roots?.length)
	const activeLabel = activeModel ? `${activeModel.repo}@${activeModel.version} · ${activeModel.backend}` : null

	return (
		<main className="hf-demo-shell">
			<header className="hf-demo-hero">
				<div className="hf-demo-hero__top">
					<div>
						<p className="hf-demo-hero__eyebrow">Sister Software · Parse-only Static Space</p>
						<h1>Mailwoman Address Parser</h1>
					</div>
					<a className="hf-demo-cta" href="https://earth.mailwoman.post" target="_blank" rel="noopener noreferrer">
						Open full map &amp; geocoder &rarr;
					</a>
				</div>
				<p className="hf-demo-hero__subtitle">
					Runs locally in your browser via ONNX Runtime Web, loading{" "}
					<a href="https://huggingface.co/sister-software/mailwoman-en-us" target="_blank" rel="noopener noreferrer">
						mailwoman-en-us v12.0.0
					</a>{" "}
					(byte-stem) and{" "}
					<a href="https://huggingface.co/sister-software/mailwoman-cjk" target="_blank" rel="noopener noreferrer">
						mailwoman-cjk v0.0.3
					</a>{" "}
					directly from Hugging Face. No address leaves your tab.
				</p>
			</header>

			<section className="hf-demo-panel" aria-label="Address parser">
				<div className="mw-pipeline-explorer">
					<div className="hf-demo-controls">
						<VersionPicker
							versions={HF_MODEL_VERSIONS}
							selected={selection}
							onSelect={(next) => {
								setSelection(next as ModelSelection)
								pipeline.reset()
							}}
							disabled={busy}
							label="Model"
						/>
						{activeLabel ? <span className="hf-demo-meta">{activeLabel}</span> : null}
					</div>

					<form
						className="mw-field"
						onSubmit={(event) => {
							event.preventDefault()
							void submit()
						}}
					>
						<label htmlFor="mw-pipeline-input">Address</label>
						<input
							id="mw-pipeline-input"
							type="search"
							autoComplete="off"
							spellCheck={false}
							value={text}
							onChange={(event) => setText(event.target.value)}
							disabled={!runtime.ready}
							placeholder={DEFAULT_ADDRESS}
						/>
						<button type="submit" disabled={!runtime.ready || busy}>
							{busy ? (
								<>
									<LoadingIndicator mode="spinner" size="small" /> Parsing…
								</>
							) : (
								"Parse"
							)}
						</button>
					</form>

					<PresetChips
						presets={DEMO_PRESETS}
						disabled={!runtime.ready || busy}
						onPick={(value) => {
							setText(value)
							void submit(value)
						}}
					/>

					{loading && !runtime.ready ? (
						<LoadingIndicator
							mode="staged"
							steps={loading.stepLabels.length ? loading.stepLabels : undefined}
							activeStep={loading.stepIndex}
							label={loading.progress}
						/>
					) : null}

					{errorMessage ? (
						<div className="mw-load-error">
							<p className="mw-error">{errorMessage}</p>
							{!runtime.ready && runtime.retryLoad ? (
								<button type="button" className="mw-load-error__retry" onClick={runtime.retryLoad}>
									Retry
								</button>
							) : null}
						</div>
					) : null}

					{busy ? (
						<div className="mw-result">
							<LoadingIndicator mode="staged" steps={runtime.parseStageLabels} activeStep={parseStage} />
						</div>
					) : result ? (
						<div className="mw-result">
							<div className="mw-result__header">
								<h2>Parsed components</h2>
								<CopyButton value={() => buildParsePayload(result, null)} label="Copy JSON" copiedLabel="✓ Copied" />
							</div>

							{result.kindResult ? <KindBadge kindResult={result.kindResult} /> : null}

							<SpanHighlight input={result.input} nodes={result.nodes} />

							<ComponentTable nodes={result.nodes} />

							{result.timing ? <TimingPanel timing={result.timing} /> : null}

							{hasTree ? (
								<details className="hf-demo-details">
									<summary>Containment tree</summary>
									<TreeView tree={result.tree} />
								</details>
							) : null}

							<details className="hf-demo-details">
								<summary>JSON output</summary>
								<pre className="hf-demo-json">{buildParsePayload(result, null)}</pre>
							</details>
						</div>
					) : null}
				</div>
			</section>

			<footer className="hf-demo-footer">
				<p>
					Need coordinates, map tiles, and full administrative gazetteer resolution? Use{" "}
					<a href="https://earth.mailwoman.post" target="_blank" rel="noopener noreferrer">
						earth.mailwoman.post
					</a>
					.
				</p>
				<p className="hf-demo-footer__links">
					<a href="https://mailwoman.post/docs" target="_blank" rel="noopener noreferrer">
						Docs
					</a>
					<span>·</span>
					<a href="https://github.com/sister-software/mailwoman" target="_blank" rel="noopener noreferrer">
						GitHub
					</a>
					<span>·</span>
					<a href="https://www.npmjs.com/package/mailwoman" target="_blank" rel="noopener noreferrer">
						npm
					</a>
					<span>·</span>
					<a href="https://huggingface.co/sister-software" target="_blank" rel="noopener noreferrer">
						Sister Software on Hugging Face
					</a>
					<span>·</span>
					<span>License: AGPL-3.0-only OR LicenseRef-Commercial</span>
				</p>
			</footer>
		</main>
	)
}
