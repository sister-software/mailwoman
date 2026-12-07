// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Interactive tools rendered on each `/addresses/<cc>` country page.
 *
 * The formatter uses `@mailwoman/codex/address/render` and links to Earth.
 * The postcode checker tests syntax and lists cross-country collisions.
 */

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

const EDITABLE_FIELDS: readonly { tag: ComponentTag; label: string }[] = [
	{ tag: "venue", label: "Building" },
	{ tag: "po_box", label: "PO box" },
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
	const [script, setScript] = useState<"local" | "latin">(() =>
		country.hasDistinctLatin && /\p{Script=Latin}/u.test(country.sampleComponents.street ?? "") ? "latin" : "local"
	)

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

	const earthQueryURL = `https://earth.mailwoman.post/?q=${encodeURIComponent(`${formatted.singleLine}, ${country.name}`)}`

	const fields = useMemo(
		() => EDITABLE_FIELDS.filter(({ tag }) => renderAddress(activeLayout, { [tag]: "x" }).placed.includes(tag)),
		[activeLayout]
	)

	const updateField = (tag: ComponentTag, value: string) => {
		setComponents((previous) => ({ ...previous, [tag]: value }))
	}

	return (
		<section className={styles.section} aria-labelledby="interactive-tools-heading">
			<h2 id="interactive-tools-heading">Try the address format</h2>
			<p>
				Edit the example from <a href={country.sampleSource.url}>{country.sampleSource.label}</a> to see how the address
				lines change.
			</p>
			<div className={styles.panel}>
				<div className={styles.toolTabs}>
					{country.hasDistinctLatin ? (
						<>
							<button
								type="button"
								aria-pressed={script === "local"}
								className={
									script === "local" ? `${styles.filterButton} ${styles.filterButtonActive}` : styles.filterButton
								}
								onClick={() => setScript("local")}
							>
								Local script layout
							</button>
							<button
								type="button"
								aria-pressed={script === "latin"}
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
						Restore example
					</button>
				</div>

				<div className={styles.formGrid}>
					{fields.map(({ tag, label }) => (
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

				<h3 className={styles.panelTitle}>Mailwoman’s formatted address</h3>
				<pre className={styles.codeBlock}>{formatted.multiline || "Enter an address above."}</pre>

				<div>
					{formatted.singleLine ? (
						<a className="button button--primary" href={earthQueryURL} target="_blank" rel="noopener noreferrer">
							Look up this address in Earth
						</a>
					) : null}
				</div>
			</div>

			{country.postcode ? (
				<div className={styles.panel} style={{ marginTop: "1rem" }}>
					<h3 className={styles.panelTitle}>Check a postcode</h3>
					<p>Check the format, not whether the postcode exists or receives mail.</p>
					<label className={styles.field} style={{ maxWidth: "24rem", marginBottom: "0.75rem" }}>
						<span className={styles.fieldLabel}>Postcode</span>
						<input
							type="text"
							className={styles.textInput}
							value={postcodeInput}
							placeholder={country.postcode.prefix ? `${country.postcode.prefix}…` : "Type a postcode"}
							onChange={(event) => setPostcodeInput(event.target.value)}
						/>
					</label>

					{postcodeCheck.empty ? (
						<p className={styles.cardCopy}>Enter a postcode to check its format.</p>
					) : (
						<div>
							<p style={{ marginBottom: "0.4rem" }}>
								<span className={postcodeCheck.matchesCurrent ? styles.statusMatch : styles.statusMismatch}>
									{postcodeCheck.matchesCurrent
										? `Matches the format Mailwoman checks for ${country.name}.`
										: `Does not match the format Mailwoman checks for ${country.name}.`}
								</span>{" "}
								{!postcodeCheck.matchesCurrent && postcodeInput.trim() === country.sampleComponents.postcode
									? "The postal source uses this postcode, but the checker does not recognize its format."
									: null}
							</p>
							{postcodeCheck.collisions.length ? (
								<details>
									<summary>Places with a matching format ({postcodeCheck.collisions.length})</summary>
									<p>{postcodeCheck.collisions.map((entry) => entry.name).join(", ")}</p>
								</details>
							) : null}
						</div>
					)}
				</div>
			) : null}
		</section>
	)
}
