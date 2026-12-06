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

type FilterKey = "all" | "editorial" | "supported" | "dual-script" | "no-postcode"

export interface CountryIndexPageProps {
	countries: readonly CountryGuideSummary[]
}

export default function CountryIndexPage({ countries }: CountryIndexPageProps): React.JSX.Element {
	const [query, setQuery] = useState("")
	const [filter, setFilter] = useState<FilterKey>("all")

	const counts = useMemo(
		() => ({
			all: countries.length,
			editorial: countries.filter((country) => country.hasEditorial).length,
			supported: countries.filter((country) => country.deepestSupport != null).length,
			dualScript: countries.filter((country) => country.hasDistinctLatin).length,
			noPostcode: countries.filter((country) => country.postcodePattern == null).length,
		}),
		[countries]
	)

	const filtered = useMemo(() => {
		const normalized = query.trim().toLowerCase()

		return countries.filter((country) => {
			if (filter === "editorial" && !country.hasEditorial) return false

			if (filter === "supported" && country.deepestSupport == null) return false

			if (filter === "dual-script" && !country.hasDistinctLatin) return false

			if (filter === "no-postcode" && country.postcodePattern != null) return false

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
			description="Primary-source postal layouts, postcode syntax, local addressing customs, and Mailwoman support status across 43 jurisdictions."
		>
			<main className={`container ${styles.page}`}>
				<article>
					<header className={styles.hero}>
						<p className={styles.eyebrow}>Address atlas · Mailwoman Codex</p>
						<div className={styles.heroTitleRow}>
							<h1 className={styles.heroTitle}>Address formats and geocoding by country.</h1>
						</div>
						<p className={styles.lead}>
							Every guide below cites a primary postal authority or UPU Postal Addressing Systems document, renders the
							country&apos;s address layout directly from <code>@mailwoman/codex</code>, and states Mailwoman&apos;s
							recorded support promise and open data status.
						</p>
						<div className={styles.badgeRow}>
							<span className={`${styles.badge} ${styles.badgeHighlight}`}>{counts.all} cited country guides</span>
							<span className={styles.badge}>{counts.supported} with support promises</span>
							<span className={styles.badge}>{counts.editorial} with local-customs essays</span>
							<Link className={styles.badge} to="/docs/reference/coverage">
								View all 259 jurisdictions in the coverage table →
							</Link>
						</div>
					</header>

					<div className={styles.controls}>
						<input
							type="search"
							aria-label="Filter countries by name, code, or convention"
							className={styles.searchInput}
							placeholder="Filter by country name or ISO code (e.g. Japan, DE, Brazil)…"
							value={query}
							onChange={(event) => setQuery(event.target.value)}
						/>
						<div className={styles.filterGroup} role="group" aria-label="Filter country guides">
							{(
								[
									["all", `All (${counts.all})`],
									["editorial", `Detailed guides (${counts.editorial})`],
									["supported", `Support promise (${counts.supported})`],
									["dual-script", `Dual script (${counts.dualScript})`],
									["no-postcode", `No postcode (${counts.noPostcode})`],
								] as const
							).map(([key, label]) => (
								<button
									key={key}
									type="button"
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

					<p className={styles.countLine}>
						Showing {filtered.length} of {countries.length} country guides.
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
								<div className={styles.cardMeta}>
									{country.deepestSupportLabel ? (
										<span className={`${styles.badge} ${styles.badgeHighlight}`}>
											Promise: {country.deepestSupportLabel}
										</span>
									) : null}
									{country.hasEditorial ? <span className={styles.badge}>Customs guide</span> : null}
									{country.hasDistinctLatin ? <span className={styles.badge}>Dual script</span> : null}
									{country.postcodePattern == null ? <span className={styles.badge}>No postcode</span> : null}
								</div>
							</Link>
						))}
					</div>

					<section className={styles.panel}>
						<h2 className={styles.panelTitle}>Looking for another jurisdiction?</h2>
						<p style={{ marginBottom: 0 }}>
							This directory covers the {countries.length} jurisdictions that hold either a Mailwoman support promise or
							a dedicated per-country module in <code>@mailwoman/codex</code>, all with primary-source layout citations.
							Inspect the full 259-jurisdiction holdings table on{" "}
							<Link to="/docs/reference/coverage">coverage by jurisdiction</Link> or check active regression guarantees
							on <Link to="/docs/reference/support">support promises</Link>.
						</p>
					</section>
				</article>
			</main>
		</Layout>
	)
}
