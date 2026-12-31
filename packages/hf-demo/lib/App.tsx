// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CopyButton } from "@mailwoman/react/common/CopyButton"
import { KindBadge } from "@mailwoman/react/common/KindBadge"
import { LoadingIndicator } from "@mailwoman/react/common/LoadingIndicator"
import { PresetChips } from "@mailwoman/react/common/PresetChips"
import { MailwomanI18nProvider, resolveBrowserMailwomanLocale } from "@mailwoman/react/i18n"
import { VersionPicker } from "@mailwoman/react/map/geocoder/VersionPicker"
import { type AddressRibbonAnnotations, AddressRibbonEditor } from "@mailwoman/react/pipeline/AddressRibbonEditor"
import { ComponentTable } from "@mailwoman/react/pipeline/ComponentTable"
import { buildParsePayload } from "@mailwoman/react/pipeline/copy"
import { TimingPanel } from "@mailwoman/react/pipeline/TimingPanel"
import { TreeView } from "@mailwoman/react/pipeline/TreeView"
import { useParsePipeline } from "@mailwoman/react/pipeline/useParsePipeline"
import { ViterbiTrellis } from "@mailwoman/react/pipeline/ViterbiTrellis"
import { type ReactNode, useEffect, useId, useMemo, useState } from "react"

import { buildModelVersions, DEMO_PRESETS, type ModelSelection } from "./hub-loader.ts"
import { DEFAULT_ADDRESS, useHFParseRuntime } from "./runtime.ts"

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
	const locale = useMemo(() => resolveBrowserMailwomanLocale(), [])

	const statusID = useId()
	const [selection, setSelection] = useState<ModelSelection>("auto")
	const { runtime, activeModel, activeTrace } = useHFParseRuntime(selection)
	const modelVersions = useMemo(() => buildModelVersions(activeModel?.version ?? null), [activeModel?.version])

	const pipeline = useParsePipeline({
		runtime,
		defaultText: DEFAULT_ADDRESS,
		modelKey: selection,
		live: true,
	})

	const { text, setText, slowBusy, result, isResultCurrent, parseError } = pipeline

	const loading = runtime.loading
	const errorMessage = parseError ?? runtime.errorMessage ?? null
	const hasTree = Boolean((result?.tree as { roots?: unknown[] } | null)?.roots?.length)
	const hasStatus = Boolean(errorMessage || (loading && !runtime.ready) || slowBusy)

	const annotations: AddressRibbonAnnotations | null =
		isResultCurrent && result ? { input: result.input, nodes: result.nodes } : null

	const activeModelLabel = activeModel
		? `${activeModel.repo.split("/").pop()}${activeModel.version ? ` ${activeModel.version}` : ""}`
		: null

	return (
		<MailwomanI18nProvider locale={locale}>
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
					<section className="hf-demo-controls" aria-label="Parser controls">
						<div className="hf-demo-presets">
							<PresetChips caption="Examples" presets={DEMO_PRESETS} onPick={(value) => setText(value)} />
						</div>

						<div className="hf-demo-model">
							<VersionPicker
								versions={modelVersions}
								selected={selection}
								onSelect={(next) => {
									setSelection(next as ModelSelection)
								}}
								label="Model"
							/>
							{runtime.ready && activeModel && activeModelLabel ? (
								<p className="hf-demo-model-info">
									<a href={`https://huggingface.co/${activeModel.repo}`} target="_blank" rel="noopener noreferrer">
										{activeModelLabel}
									</a>
									{" · "}
									{activeModel.backend}
								</p>
							) : null}
						</div>
					</section>

					<section className="hf-demo-editor-section" aria-label="Address editor">
						<AddressRibbonEditor
							id="mw-pipeline-input"
							value={text}
							onChange={setText}
							annotations={annotations}
							ariaDescribedBy={hasStatus ? statusID : undefined}
						/>

						<div id={statusID} className="hf-demo-status" aria-live="polite">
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
							) : loading && !runtime.ready ? (
								<LoadingIndicator
									mode="staged"
									steps={loading.stepLabels.length ? loading.stepLabels : undefined}
									activeStep={loading.stepIndex}
									label={loading.progress}
								/>
							) : slowBusy ? (
								<p className="hf-demo-parsing" role="status">
									Parsing…
								</p>
							) : null}
						</div>
					</section>

					<section className="hf-demo-panel hf-demo-output" aria-labelledby="hf-demo-output-heading">
						<div className="hf-demo-output-header">
							<h2 id="hf-demo-output-heading">Parsed components</h2>
							{isResultCurrent && result ? (
								<CopyButton value={() => buildParsePayload(result, null)} label="Copy JSON" copiedLabel="Copied" />
							) : null}
						</div>

						{result ? (
							<>
								{result.kindResult ? <KindBadge kindResult={result.kindResult} /> : null}
								<ComponentTable nodes={result.nodes} />
								{result.timing ? <TimingPanel timing={result.timing} /> : null}

								{activeTrace && activeTrace.text === result.input ? (
									<details className="hf-demo-details" open>
										<summary>How Mailwoman decoded this address</summary>
										<div className="hf-demo-trellis">
											<ViterbiTrellis trace={activeTrace} />
										</div>
									</details>
								) : null}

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
									href={`${EARTH_URL}?q=${encodeURIComponent(result.input.trim())}`}
									target="_blank"
									rel="noopener noreferrer"
								>
									Locate on map <span aria-hidden="true">↗</span>
								</a>
							</>
						) : runtime.ready && !errorMessage ? (
							<p className="hf-demo-empty">Type or paste an address, or choose an example to see its components.</p>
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
		</MailwomanI18nProvider>
	)
}
