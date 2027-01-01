// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Interactive multi-select bundle picker shown when `mailwoman data pull`
 *   runs on a TTY with no bundle arguments.
 */

import { MultiSelect } from "@inkjs/ui"
import { ByteFormatter } from "@mailwoman/platform-node/fs/formatters"
import { Box, Text, useInput } from "ink"
import { createElement, type ReactElement } from "react"

import { type DataBundle, summarizeBundleRights } from "#data/published/bundles"

/**
 * Format one catalog bundle as a single interactive picker row with size, coverage,
 * concise license tag, and installed status.
 *
 * @public
 */
export function formatBundleOptionLabel(bundle: DataBundle, installed: boolean): string {
	const totalBytes = bundle.artifacts.reduce((sum, artifact) => sum + artifact.approxBytes, 0)
	const size = `~${ByteFormatter.formatSI(totalBytes)}`
	const coverage = bundle.countries?.length ? bundle.countries.join(", ") : "worldwide"
	const summary = summarizeBundleRights(bundle)

	const licenseTag = summary.license.includes("share_alike")
		? "attribution + share-alike"
		: summary.license.includes("attribution")
			? "attribution"
			: "permissive"

	const status = installed ? " [installed]" : ""

	return `${bundle.name.padEnd(10)} ${size.padStart(8)}  ${coverage.padEnd(14)}  ${licenseTag}${status}`
}

/**
 * Props for {@link BundlePicker}.
 */
export interface BundlePickerProps {
	bundles: readonly DataBundle[]
	installed: ReadonlySet<string>
	catalogLabel: string
	onSubmit: (selected: string[]) => void
	onCancel: () => void
}

/**
 * Interactive bundle selector rendered by `mailwoman data pull` when no bundle is supplied on a TTY.
 */
export function BundlePicker({
	bundles,
	installed,
	catalogLabel,
	onSubmit,
	onCancel,
}: BundlePickerProps): ReactElement {
	useInput((_input, key) => {
		if (key.escape) {
			onCancel()
		}
	})

	const options = bundles.map((bundle) => ({
		label: formatBundleOptionLabel(bundle, installed.has(bundle.name)),
		value: bundle.name,
	}))

	const visibleOptionCount = Math.min(10, Math.max(4, options.length))

	return createElement(
		Box,
		{ flexDirection: "column" },
		createElement(Text, { bold: true }, "Select data bundles to install"),
		createElement(Text, { color: "gray" }, `Space to toggle, Enter to install, Esc to cancel (${catalogLabel})`),
		createElement(
			Box,
			{ marginTop: 1 },
			createElement(MultiSelect, {
				options,
				visibleOptionCount,
				onSubmit: (values: string[]) => {
					if (!values.length) {
						onCancel()

						return
					}

					onSubmit(values)
				},
			})
		)
	)
}
