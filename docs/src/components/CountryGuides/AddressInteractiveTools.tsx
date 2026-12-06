// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Interactive tools rendered on each `/addresses/<cc>` country page.
 *
 * The formatter uses `@mailwoman/codex/address/render` and links to Earth.
 * The postcode checker tests syntax and lists cross-country collisions.
 */

import Link from "@docusaurus/Link"
import type { AddressAtom, AddressLayout } from "@mailwoman/codex/address/layout"
import { type ComponentDict, joinRendering, renderAddress } from "@mailwoman/codex/address/render"
import type { ComponentTag } from "@mailwoman/codex/component"
import React, { useMemo, useState } from "react"

import type {
	CountryGuide,
	PostcodePatternEntry,
	SerializedAddressAtom,
	SerializedAddressLayout,
} from "#country-guides-plugin"

import styles from "./styles.module.css"

/**
 * Maximum number of colliding country badges shown before collapsing the remainder into a `+N more` chip.
 */
const MAX_VISIBLE_COLLISIONS = 18

const EDITABLE_FIELDS: readonly { tag: ComponentTag; label: string }[] = [
	{ tag: "house_number", label: "House number" },
	{ tag: "street", label: "Street" },
	{ tag: "unit", label: "Unit" },
	{ tag: "dependent_locality", label: "District or suburb" },
	{ tag: "locality", label: "City or locality" },
	{ tag: "region", label: "State or region" },
	{ tag: "postcode", label: "Postcode" },
]

function hydrateAtom(atom: SerializedAddressAtom): AddressAtom {
	if ("alternatives" in atom) {
		return {
			alternatives: atom.alternatives.map(hydrateLayout),
		}
	}

	if ("lines" in atom) {
		return hydrateLayout(atom)
	}

	return atom
}

function hydrateLayout(serialized: SerializedAddressLayout): AddressLayout {
	return {
		lines: serialized.lines.map((line) => line.map(hydrateAtom)),
		softBreakBefore: serialized.softBreakBefore.length ? new Set(serialized.softBreakBefore) : undefined,
	}
}

function matchesCountryPattern(input: string, entry: { pattern: string; prefix: string | null }): boolean {
	const trimmed = input.trim()

	if (!trimmed) return false

	const normalizedPrefix = entry.prefix ? entry.prefix.replaceAll(/[.*+?^${}()|[\]\\]/g, "\\$&") : null
	const body = normalizedPrefix ? `(?:${normalizedPrefix}\\s*)?(?:${entry.pattern})` : `(?:${entry.pattern})`

	try {
		return new RegExp(`^(?:${body})$`, "iu").test(trimmed)
	} catch {
		return false
	}
}

export interface AddressInteractiveToolsProps {
	country: CountryGuide
	postcodePatterns: readonly PostcodePatternEntry[]
}

export function AddressInteractiveTools({
	country,
	postcodePatterns,
}: AddressInteractiveToolsProps): React.JSX.Element {
	const [script, setScript] = useState<"local" | "latin">("local")
	const [components, setComponents] = useState<ComponentDict>(() => ({ ...country.sampleComponents }))
	const [postcodeInput, setPostcodeInput] = useState<string>(() => country.sampleComponents.postcode ?? "")

	const activeLayout = useMemo(() => {
		const target = script === "latin" && country.latinLayout ? country.latinLayout : country.localLayout

		return hydrateLayout(target)
	}, [country.latinLayout, country.localLayout, script])

	const lineJoin = script === "latin" && country.lineJoinLatin != null ? country.lineJoinLatin : country.lineJoinLocal

	const formatted = useMemo(() => {
		const rendering = renderAddress(activeLayout, components)

		return {
			multiline: joinRendering(rendering, "\n"),
			singleLine: joinRendering(rendering, lineJoin, " "),
		}
	}, [activeLayout, components, lineJoin])

	const postcodeCheck = useMemo(() => {
		const value = postcodeInput.trim()

		if (!value) {
			return { empty: true as const, matchesCurrent: false, collisions: [] as PostcodePatternEntry[] }
		}

		const matchesCurrent = country.postcode != null && matchesCountryPattern(value, country.postcode)
		const collisions = postcodePatterns.filter((entry) => matchesCountryPattern(value, entry))

		return { empty: false as const, matchesCurrent, collisions }
	}, [country.postcode, postcodeInput, postcodePatterns])

	const earthQueryURL = `https://earth.mailwoman.post/?q=${encodeURIComponent(formatted.singleLine)}`

	const updateField = (tag: ComponentTag, value: string) => {
		setComponents((previous) => ({ ...previous, [tag]: value }))
	}

	return (
		<section className={styles.section} aria-labelledby="interactive-tools-heading">
			<h2 id="interactive-tools-heading">Format and test a {country.name} address</h2>
			<div className={styles.panel}>
				<div className={styles.toolTabs}>
					{country.hasDistinctLatin ? (
						<>
							<button
								type="button"
								className={
									script === "local" ? `${styles.filterButton} ${styles.filterButtonActive}` : styles.filterButton
								}
								onClick={() => setScript("local")}
							>
								Local script layout
							</button>
							<button
								type="button"
								className={
									script === "latin" ? `${styles.filterButton} ${styles.filterButtonActive}` : styles.filterButton
								}
								onClick={() => setScript("latin")}
							>
								Latin script layout
							</button>
						</>
					) : null}
					<button
						type="button"
						className={styles.filterButton}
						onClick={() => setComponents({ ...country.sampleComponents })}
					>
						Reset sample
					</button>
				</div>

				<div className={styles.formGrid}>
					{EDITABLE_FIELDS.map(({ tag, label }) => (
						<label key={tag} className={styles.field}>
							<span className={styles.fieldLabel}>{label}</span>
							<input
								type="text"
								className={styles.textInput}
								value={components[tag] ?? ""}
								onChange={(event) => updateField(tag, event.target.value)}
							/>
						</label>
					))}
				</div>

				<div className={styles.outputGrid}>
					<div>
						<p className={styles.factLabel}>Postal envelope layout (@mailwoman/codex)</p>
						<pre className={styles.codeBlock}>{formatted.multiline || "(enter at least one component)"}</pre>
					</div>
					<div>
						<p className={styles.factLabel}>Single-line join</p>
						<pre className={styles.codeBlock}>{formatted.singleLine || "(enter at least one component)"}</pre>
					</div>
				</div>

				<div className={styles.toolActions}>
					{formatted.singleLine ? (
						<a className="button button--primary" href={earthQueryURL} target="_blank" rel="noopener noreferrer">
							Geocode this line in Earth →
						</a>
					) : null}
					<Link to="/docs/guides/parse-in-browser">Run the parser in your own browser app →</Link>
				</div>
			</div>

			{country.postcode ? (
				<div className={styles.panel} style={{ marginTop: "1rem" }}>
					<h3 className={styles.panelTitle}>Check {country.name} postcode syntax and collisions</h3>
					<label className={styles.field} style={{ maxWidth: "24rem", marginBottom: "0.75rem" }}>
						<span className={styles.fieldLabel}>Enter a postcode string</span>
						<input
							type="text"
							className={styles.textInput}
							value={postcodeInput}
							placeholder={country.postcode.prefix ? `${country.postcode.prefix}…` : "Type a postcode"}
							onChange={(event) => setPostcodeInput(event.target.value)}
						/>
					</label>

					{postcodeCheck.empty ? (
						<p className={styles.cardCopy}>
							Type a postcode to test it against <code>{country.postcode.pattern}</code> and see which other countries
							accept the same syntax.
						</p>
					) : (
						<div>
							<p style={{ marginBottom: "0.4rem" }}>
								<span className={postcodeCheck.matchesCurrent ? styles.statusMatch : styles.statusMismatch}>
									{postcodeCheck.matchesCurrent
										? `Matches ${country.name} (${country.code}) postcode syntax.`
										: `Does not match ${country.name} (${country.code}) postcode syntax.`}
								</span>{" "}
								Matching jurisdictions across the full postcode table:{" "}
								<strong>{postcodeCheck.collisions.length}</strong> of {postcodePatterns.length}.
							</p>
							{postcodeCheck.collisions.length ? (
								<div className={styles.collisionList}>
									{postcodeCheck.collisions.slice(0, MAX_VISIBLE_COLLISIONS).map((entry) => (
										<span
											key={entry.code}
											className={
												entry.code === country.code ? `${styles.badge} ${styles.badgeHighlight}` : styles.badge
											}
										>
											{entry.flag} {entry.code}
										</span>
									))}
									{postcodeCheck.collisions.length > MAX_VISIBLE_COLLISIONS ? (
										<span className={styles.badge}>
											+{postcodeCheck.collisions.length - MAX_VISIBLE_COLLISIONS} more
										</span>
									) : null}
								</div>
							) : null}
						</div>
					)}
				</div>
			) : null}
		</section>
	)
}
