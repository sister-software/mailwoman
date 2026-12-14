// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The home page's coverage table: one row per supported country, read from `@mailwoman/codex/support`.
 *
 *   Edit `packages/codex/lib/support/targets.json` rather than this component.
 */

import { SUPPORT_DEPTHS, SUPPORT_TARGETS, type SupportDepth, type SupportTarget } from "@mailwoman/codex/support"
import clsx from "clsx"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

const DEPTH_LABELS: Record<SupportDepth, string> = {
	"address-point": "Rooftop",
	street: "Street",
	postcode: "Postcode",
	locality: "City or town",
	region: "Region",
	country: "Country",
}

const regions = new Intl.DisplayNames(["en"], { type: "region" })
const languages = new Intl.DisplayNames(["en"], { type: "language" })
const scripts = new Intl.DisplayNames(["en"], { type: "script" })

function describeInput(tag: string): string {
	const [language, script] = tag.split("-")

	if (!language || !script) return tag

	return `${languages.of(language) ?? language} (${scripts.of(script) ?? script})`
}

/**
 * Support targets grouped by country, ordered by deepest target then country name.
 */
function countryRows(): Array<{ country: string; name: string; targets: SupportTarget[] }> {
	const byCountry = new Map<string, SupportTarget[]>()

	for (const target of SUPPORT_TARGETS) {
		byCountry.set(target.country, [...(byCountry.get(target.country) ?? []), target])
	}

	const deepest = (targets: readonly SupportTarget[]): number =>
		Math.min(...targets.map((target) => SUPPORT_DEPTHS.indexOf(target.depth)))

	return [...byCountry.entries()]
		.map(([country, targets]) => ({ country, name: regions.of(country) ?? country, targets }))
		.toSorted((left, right) => deepest(left.targets) - deepest(right.targets) || left.name.localeCompare(right.name))
}

export interface CoverageTableProps {
	selectedCountry?: string | null
	onSelectCountry?: (iso2: string) => void
}

export const CoverageTable = ({ selectedCountry, onSelectCountry }: CoverageTableProps = {}): ReactNode => (
	<div className={styles.wrap}>
		<table className={styles.table}>
			<thead>
				<tr>
					<th scope="col">Country</th>
					<th scope="col">Typed in</th>
					<th scope="col">Tested to</th>
				</tr>
			</thead>
			<tbody>
				{countryRows().map((row) => {
					const isSelected = selectedCountry === row.country

					return row.targets.map((target, index) => (
						<tr key={`${row.country}-${target.input}`} className={clsx(isSelected && styles.rowSelected)}>
							{index === 0 ? (
								<th scope="row" rowSpan={row.targets.length}>
									{onSelectCountry ? (
										<button
											type="button"
											className={clsx(styles.countryButton, isSelected && styles.countryButtonSelected)}
											aria-pressed={isSelected}
											onClick={() => onSelectCountry(row.country)}
										>
											<span>{row.name}</span>
											<span className={styles.countryCode}>{row.country}</span>
										</button>
									) : (
										row.name
									)}
								</th>
							) : null}
							<td>{describeInput(target.input)}</td>
							<td>
								<span className={target.depth === "address-point" ? styles.tierFine : styles.tier}>
									{DEPTH_LABELS[target.depth]}
								</span>
							</td>
						</tr>
					))
				})}
			</tbody>
		</table>
		<p className={styles.fine}>
			Inside the tested depth, Mailwoman treats wrong or missing results as engineering bugs. Below it, deeper
			components may return unresolved, and other countries and scripts may still parse outside these support targets.
			This table states engineering test scope rather than a warranty or service-level agreement.
		</p>
	</div>
)
