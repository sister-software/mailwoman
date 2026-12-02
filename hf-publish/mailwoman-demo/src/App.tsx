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

const EARTH_URL = "https://earth.mailwoman.post/"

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

	return (
		<>
			<header className="hf-demo-masthead">
				<nav className="hf-demo-container hf-demo-nav" aria-label="Mailwoman">
					<a className="hf-demo-brand" href="https://mailwoman.post">
						<span className="hf-demo-seal" aria-hidden="true" />
						Mailwoman
					</a>
					<a className="hf-demo-map-link" href={EARTH_URL} target="_blank" rel="noopener noreferrer">
						Map &amp; geocoder <span aria-hidden="true">↗</span>
					</a>
				</nav>
			</header>

			<main className="hf-demo-container">
				<header className="hf-demo-hero">
					<h1>Address parser</h1>
					<p>See how Mailwoman breaks an address into components. Parsing runs in your browser.</p>
				</header>

				<div className="hf-demo-workbench">
					<section className="hf-demo-panel hf-demo-input" aria-label="Parser controls">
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
								dir="auto"
								value={text}
								onChange={(event) => setText(event.target.value)}
								disabled={!runtime.ready}
								placeholder={DEFAULT_ADDRESS}
							/>
							<button type="submit" disabled={!runtime.ready || busy || !text.trim()}>
								{busy ? "Parsing…" : "Parse address"}
							</button>
						</form>

						<PresetChips
							caption="Examples"
							presets={DEMO_PRESETS}
							disabled={!runtime.ready || busy}
							onPick={(value) => {
								setText(value)
								void submit(value)
							}}
						/>

						<div className="hf-demo-model">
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
							{runtime.ready && activeModel ? (
								<p className="hf-demo-model-info">
									<a href={`https://huggingface.co/${activeModel.repo}`} target="_blank" rel="noopener noreferrer">
										{`${activeModel.repo.split("/").pop()} ${activeModel.version}`}
									</a>
									{" · "}
									{activeModel.backend}
								</p>
							) : null}
						</div>
					</section>

					<section className="hf-demo-panel hf-demo-output" aria-labelledby="hf-demo-output-heading">
						<div className="hf-demo-output-header">
							<h2 id="hf-demo-output-heading">Parsed components</h2>
							{result && !busy ? (
								<CopyButton value={() => buildParsePayload(result, null)} label="Copy JSON" copiedLabel="Copied" />
							) : null}
						</div>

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
								<p className="mw-error" role="alert">
									{errorMessage}
								</p>
								{!runtime.ready && runtime.retryLoad ? (
									<button type="button" className="mw-load-error__retry" onClick={runtime.retryLoad}>
										Retry
									</button>
								) : null}
							</div>
						) : null}

						{busy ? (
							<LoadingIndicator
								mode="staged"
								label="Parsing address…"
								steps={runtime.parseStageLabels}
								activeStep={parseStage}
							/>
						) : result ? (
							<>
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

								<a
									className="hf-demo-locate"
									href={`${EARTH_URL}?q=${encodeURIComponent(result.input)}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									Locate on map <span aria-hidden="true">↗</span>
								</a>
							</>
						) : runtime.ready && !errorMessage ? (
							<p className="hf-demo-empty">Enter an address or choose an example to see its components.</p>
						) : null}
					</section>
				</div>
			</main>

			<footer className="hf-demo-container hf-demo-footer">
				<nav aria-label="Project links">
					<a href="https://mailwoman.post/docs">Docs</a>
					<a href="https://github.com/sister-software/mailwoman">GitHub</a>
					<a href="https://www.npmjs.com/package/mailwoman">npm</a>
					<a href="https://huggingface.co/sister-software">Sister Software on Hugging Face</a>
				</nav>
				<p>AGPL-3.0-only OR LicenseRef-Commercial</p>
			</footer>
		</>
	)
}
