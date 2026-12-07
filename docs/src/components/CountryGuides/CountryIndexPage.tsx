// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `/addresses` directory route registered by `plugins/country-guides/plugin.ts`.
 */

import Link from "@docusaurus/Link"
import Layout from "@theme/Layout"
import React, { useMemo, useState } from "react"

import type { CountryGuideSummary } from "#country-guides-plugin"

import styles from "./styles.module.css"

type FilterKey = "all" | "editorial" | "supported" | "dual-script" | "no-postcode-format"

export interface CountryIndexPageProps {
	countries: readonly CountryGuideSummary[]
}

export default function CountryIndexPage({ countries }: CountryIndexPageProps): React.JSX.Element {
	const [query, setQuery] = useState("")
	const [filter, setFilter] = useState<FilterKey>("all")

	const filtered = useMemo(() => {
		const normalized = query.trim().toLowerCase()

		return countries.filter((country) => {
			if (filter === "editorial" && !country.hasEditorial) return false

			if (filter === "supported" && !country.hasSupport) return false

			if (filter === "dual-script" && !country.hasDistinctLatin) return false

			if (filter === "no-postcode-format" && country.hasPostcodeFormat) return false

			if (!normalized) return true

			return (
				country.name.toLowerCase().includes(normalized) ||
				country.code.toLowerCase().includes(normalized) ||
				country.summary.toLowerCase().includes(normalized)
			)
		})
	}, [countries, filter, query])

	return (
		<Layout
			title="Address formats and geocoding guides by country"
			description="Find out how to write a local address, where the postcode goes, and what Mailwoman can look up."
		>
			<main className={`container ${styles.page}`}>
				<article>
					<header className={styles.hero}>
						<h1 className={styles.heroTitle}>Address formats by country</h1>
						<p className={styles.lead}>
							Find out how to write a local address, where the postcode goes, and what Mailwoman can look up.
						</p>
					</header>

					<div className={styles.controls}>
						<input
							type="search"
							aria-label="Filter countries by name, code, or convention"
							className={styles.searchInput}
							placeholder="Search by country name or code"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className={styles.filterGroup} role="group" aria-label="Filter country guides">
							{(
								[
									["all", "All"],
									["editorial", "Detailed guides"],
									["supported", "Supported inputs"],
									["dual-script", "Different Latin layout"],
									["no-postcode-format", "No postcode format recorded"],
								] as const
							).map(([key, label]) => (
								<button
									key={key}
									type="button"
									aria-pressed={filter === key}
									className={
										filter === key ? `${styles.filterButton} ${styles.filterButtonActive}` : styles.filterButton
									}
									onClick={() => setFilter(key)}
								>
									{label}
								</button>
							))}
						</div>
					</div>

					<p className={styles.countLine} role="status">
						{filtered.length
							? `${filtered.length} ${filtered.length === 1 ? "guide" : "guides"}`
							: "No guides match. Try another search or filter."}
					</p>

					<div className={styles.grid}>
						{filtered.map((country) => (
							<Link key={country.code} className={styles.cardLink} to={`/addresses/${country.slug}`}>
								<div className={styles.cardHeader}>
									<strong className={styles.cardTitle}>
										<span className={styles.flag} aria-hidden="true">
											{country.flag}
										</span>
										{country.name}
									</strong>
									<span className={styles.isoCode}>{country.code}</span>
								</div>
								<p className={styles.cardCopy}>{country.summary}</p>
							</Link>
						))}
					</div>
				</article>
			</main>
		</Layout>
	)
}
