// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Exercise `useReleaseRuntime` with a fake loader for interactive selection,
 *   delayed loading and asset-failure states.
 *
 *   This Storybook file needs no network or runtime dependencies.
 */

import type { Meta, StoryObj } from "@storybook/react-vite"

import type { AssetsLoadContext, ReleaseBase, ReleaseManifest } from "#runtime/useReleaseRuntime"
import { useReleaseRuntime } from "#runtime/useReleaseRuntime"

function waitMs(ms: number): Promise<void> {
	return new Promise((resolve) => {
		setTimeout(resolve, ms)
	})
}

interface StoryRelease extends ReleaseBase {
	modelSize: string
}

interface StoryAssets {
	loadedVersion: string
}

const MANIFEST: ReleaseManifest<StoryRelease> = {
	defaultVersion: "v7.2.0",
	releases: [
		{ version: "v7.2.0", label: "v7.2.0 (latest)", modelSize: "28 MB" },
		{ version: "v7.1.0", label: "v7.1.0", modelSize: "27 MB" },
		{ version: "v6.4.0", label: "v6.4.0", modelSize: "26 MB" },
	],
}

function makeLoaders(delayMs: number, fail: boolean) {
	const loadManifest = async (): Promise<ReleaseManifest<StoryRelease>> => {
		await waitMs(delayMs)

		return MANIFEST
	}

	const loadAssets = async (release: StoryRelease, ctx: AssetsLoadContext): Promise<StoryAssets> => {
		ctx.setProgress(`Loading ${release.version} model (~${release.modelSize})…`)
		ctx.setStepLabels(["Loading classifier", "Loading FST gazetteer", "Loading WOF database"])

		await waitMs(delayMs)

		if (ctx.signal.aborted) return { loadedVersion: release.version }
		ctx.setBackend("wasm (28 MB int8)")
		ctx.setStepIndex(0)

		await waitMs(delayMs)
		ctx.setStepIndex(1)

		await waitMs(delayMs)

		if (fail) throw new Error("Failed to open WOF database (simulated)")
		ctx.setStepIndex(2)

		return { loadedVersion: release.version }
	}

	return { loadManifest, loadAssets }
}

function ReleaseRuntimeInspector({ delayMs = 0, fail = false }: { delayMs?: number; fail?: boolean }) {
	const { loadManifest, loadAssets } = makeLoaders(delayMs, fail)
	const rt = useReleaseRuntime<StoryAssets, StoryRelease>({ loadManifest, loadAssets })

	return (
		<div style={{ fontFamily: "var(--ss-font-family-monospace, monospace)", maxWidth: 520, display: "grid", gap: 8 }}>
			<div style={{ display: "flex", gap: 8, alignItems: "center", flexWrap: "wrap" }}>
				<label>
					Version{" "}
					<select
						value={rt.selectedVersion ?? ""}
						onChange={(e) => rt.selectVersion(e.target.value)}
						disabled={!rt.manifest}
					>
						{rt.manifest?.releases.map((r) => (
							<option key={r.version} value={r.version}>
								{r.label}
							</option>
						))}
					</select>
				</label>
			</div>

			<table style={{ borderCollapse: "collapse", width: "100%" }}>
				<tbody>
					{(
						[
							["ready", String(rt.ready)],
							["selectedVersion", rt.selectedVersion ?? "—"],
							["loadedVersion", rt.assets?.loadedVersion ?? "—"],
							["activeBackend", rt.activeBackend || "—"],
							["loadingProgress", rt.loadingProgress || "—"],
							["step", `${rt.loadingStepIndex} — ${rt.loadingStepLabels[rt.loadingStepIndex] ?? "—"}`],
							["errorMessage", rt.errorMessage ?? "—"],
						] as const
					).map(([k, v]) => (
						<tr key={k}>
							<td style={{ padding: "2px 8px", opacity: 0.7, borderBottom: "1px solid #8884" }}>{k}</td>
							<td style={{ padding: "2px 8px", borderBottom: "1px solid #8884" }}>{v}</td>
						</tr>
					))}
				</tbody>
			</table>
		</div>
	)
}

const meta: Meta<typeof ReleaseRuntimeInspector> = {
	title: "Runtime/useReleaseRuntime",
	component: ReleaseRuntimeInspector,
}

export default meta

type Story = StoryObj<typeof ReleaseRuntimeInspector>

/**
 * Instant fake loader — flip versions / wasm and watch the bundle reload.
 */
export const Interactive: Story = { args: { delayMs: 0 } }

/**
 * Artificial latency so the staged loading + progress state is visible.
 */
export const SlowLoad: Story = { args: { delayMs: 600 } }

/**
 * The asset-load failure branch.
 * `errorMessage` set, `ready` stays false.
 */
export const AssetError: Story = { args: { delayMs: 200, fail: true } }
