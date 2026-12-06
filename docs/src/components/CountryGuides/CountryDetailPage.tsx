// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The `/addresses/<cc>` detail route registered by `plugins/country-guides/plugin.ts`.
 */

import Head from "@docusaurus/Head"
import Link from "@docusaurus/Link"
import { stringifyJSON } from "@mailwoman/core/values/json"
import Layout from "@theme/Layout"
import React from "react"

import type { CountryGuide, PostcodePatternEntry } from "#country-guides-plugin"

import { AddressInteractiveTools } from "./AddressInteractiveTools.tsx"

import styles from "./styles.module.css"

function renderInlineCode(text: string): React.ReactNode {
	const parts = text.split(/(`[^`]+`)/g)

	return parts.map((part, index) => {
		if (part.startsWith("`") && part.endsWith("`") && part.length > 2) {
			return <code key={index}>{part.slice(1, -1)}</code>
		}

		return <React.Fragment key={index}>{part}</React.Fragment>
	})
}

function describeStreetOrder(value: boolean | null, largestFirst: boolean | null): string {
	if (largestFirst === true) return "Area / block hierarchy (largest unit first)"

	if (value === true) return "House number before street"

	if (value === false) return "Street before house number"

	return "Varies or depends on premise form"
}

function describePostcodePlacement(
	placement: "before_locality" | "after_locality" | null,
	postcodeBeforeLocality: boolean | null,
	hasPostcode: boolean
): string {
	if (!hasPostcode) return "No national postcode system"

	if (placement === "before_locality" || postcodeBeforeLocality === true) return "Before locality"

	if (placement === "after_locality" || postcodeBeforeLocality === false) return "After locality"

	return "Separate line or position"
}

export interface CountryDetailPageProps {
	country: CountryGuide
	postcodePatterns: readonly PostcodePatternEntry[]
}

export default function CountryDetailPage({ country, postcodePatterns }: CountryDetailPageProps): React.JSX.Element {
	const pageTitle = `${country.name} (${country.code}) address format and geocoding guide`
	const canonicalURL = `https://mailwoman.post/addresses/${country.slug}`

	const structuredData = stringifyJSON({
		"@context": "https://schema.org",
		"@graph": [
			{
				"@type": "BreadcrumbList",
				itemListElement: [
					{ "@type": "ListItem", position: 1, name: "Home", item: "https://mailwoman.post" },
					{ "@type": "ListItem", position: 2, name: "Addresses by country", item: "https://mailwoman.post/addresses" },
					{ "@type": "ListItem", position: 3, name: country.name, item: canonicalURL },
				],
			},
			{
				"@type": "TechArticle",
				headline: pageTitle,
				description: country.summary,
				url: canonicalURL,
				publisher: { "@id": "https://sister.software/#organization" },
				about: { "@type": "Country", name: country.name },
			},
		],
	})

	return (
		<Layout title={pageTitle} description={country.summary}>
			<Head>
				<script type="application/ld+json">{structuredData}</script>
			</Head>

			<main className={`container ${styles.page}`}>
				<article>
					<nav aria-label="Breadcrumb">
						<ol className={styles.breadcrumbs}>
							<li>
								<Link to="/addresses">Addresses by country</Link>
							</li>
							<li aria-hidden="true">/</li>
							<li aria-current="page">
								{country.name} ({country.code})
							</li>
						</ol>
					</nav>

					<header className={styles.hero}>
						<p className={styles.eyebrow}>Country address guide · ISO 3166-1 {country.code}</p>
						<div className={styles.heroTitleRow}>
							<h1 className={styles.heroTitle}>
								<span className={styles.flag} aria-hidden="true">
									{country.flag}
								</span>
								{country.name} address format
							</h1>
						</div>
						<p className={styles.lead}>{country.summary}</p>
						<div className={styles.badgeRow}>
							{country.deepestSupportLabel ? (
								<span className={`${styles.badge} ${styles.badgeHighlight}`}>
									Support promise: {country.deepestSupportLabel}
								</span>
							) : (
								<span className={styles.badge}>Codex reference jurisdiction</span>
							)}
							{country.rooftopBundle ? (
								<span className={`${styles.badge} ${styles.badgeHighlight}`}>Published rooftop bundle</span>
							) : null}
							{country.osmRecipeEligible ? <span className={styles.badge}>OSM address-points recipe</span> : null}
							{country.s42Cohort ? <span className={styles.badge}>UPU S42 ({country.s42Cohort})</span> : null}
							{country.hasDistinctLatin ? <span className={styles.badge}>Distinct local &amp; Latin order</span> : null}
						</div>
					</header>

					<section className={styles.factsGrid} aria-label="Quick postal reference">
						<div className={styles.factCard}>
							<p className={styles.factLabel}>Postcode syntax</p>
							<p className={styles.factValue}>
								{country.postcode ? (
									<>
										{country.postcode.prefix ? <code>{country.postcode.prefix}</code> : null}
										<code>{country.postcode.pattern}</code>
									</>
								) : (
									"None"
								)}
							</p>
						</div>
						<div className={styles.factCard}>
							<p className={styles.factLabel}>Street / component order</p>
							<p className={styles.factValue}>
								{describeStreetOrder(country.houseNumberBeforeStreet, country.largestFirst)}
							</p>
						</div>
						<div className={styles.factCard}>
							<p className={styles.factLabel}>Postcode placement</p>
							<p className={styles.factValue}>
								{describePostcodePlacement(
									country.postcode?.placement ?? null,
									country.postcodeBeforeLocality,
									country.postcode != null
								)}
							</p>
						</div>
						<div className={styles.factCard}>
							<p className={styles.factLabel}>Official languages</p>
							<p className={styles.factValue}>
								{country.officialLanguages.length ? country.officialLanguages.join(", ") : "Not recorded"}
							</p>
						</div>
						<div className={styles.factCard}>
							<p className={styles.factLabel}>Calling code &amp; currency</p>
							<p className={styles.factValue}>
								{country.callingCode != null ? `+${country.callingCode}` : "—"}
								{country.currency ? ` · ${country.currency.isoCode}` : ""}
							</p>
						</div>
						<div className={styles.factCard}>
							<p className={styles.factLabel}>UPU S42 template</p>
							<p className={styles.factValue}>
								{country.s42Cohort ? `Published (${country.s42Cohort} cohort)` : "No S42 template recorded"}
							</p>
						</div>
					</section>

					<AddressInteractiveTools country={country} postcodePatterns={postcodePatterns} />

					{country.editorialSections.length ? (
						<section className={`${styles.section} ${styles.editorialBlock}`}>
							{country.editorialSections.map((section) => (
								<div key={section.heading} style={{ marginBottom: "1.75rem" }}>
									<h2>{section.heading}</h2>
									{section.paragraphs.map((paragraph, index) => (
										<p key={index}>{renderInlineCode(paragraph)}</p>
									))}
								</div>
							))}
						</section>
					) : null}

					<section className={styles.section} aria-labelledby="layout-heading">
						<h2 id="layout-heading">Postal layout and primary-source examples</h2>
						<div className={styles.twoCol}>
							<div className={styles.panel}>
								<h3 className={styles.panelTitle}>
									{country.hasDistinctLatin ? "Local script line order" : "Rendered line order"}
								</h3>
								<pre className={styles.codeBlock}>{country.localSkeleton.join("\n")}</pre>
								<p className={styles.cardCopy} style={{ marginTop: "0.75rem", marginBottom: 0 }}>
									Single-line join separator: <code>{stringifyJSON(country.lineJoinLocal)}</code>
								</p>
							</div>

							{country.latinSkeleton ? (
								<div className={styles.panel}>
									<h3 className={styles.panelTitle}>Latin script line order</h3>
									<pre className={styles.codeBlock}>{country.latinSkeleton.join("\n")}</pre>
									<p className={styles.cardCopy} style={{ marginTop: "0.75rem", marginBottom: 0 }}>
										Single-line join separator:{" "}
										<code>{stringifyJSON(country.lineJoinLatin ?? country.lineJoinLocal)}</code>
									</p>
								</div>
							) : null}
						</div>

						{country.citation.examples.length ? (
							<div style={{ marginTop: "1.25rem" }}>
								<h3>Verbatim examples from the cited postal document</h3>
								<div className={styles.twoCol}>
									{country.citation.examples.map((lines, index) => {
										const singleLine = lines.join(country.lineJoinLocal || " ")

										return (
											<div key={index} className={styles.exampleCard}>
												<pre className={styles.codeBlock}>{lines.join("\n")}</pre>
												<a
													href={`https://earth.mailwoman.post/?q=${encodeURIComponent(singleLine)}`}
													target="_blank"
													rel="noopener noreferrer"
												>
													Try this example in Earth →
												</a>
											</div>
										)
									})}
								</div>
							</div>
						) : null}
					</section>

					<section className={styles.section} aria-labelledby="citation-heading">
						<h2 id="citation-heading">Primary postal citation</h2>
						<div className={styles.panel}>
							<p style={{ marginBottom: "0.5rem" }}>
								<strong>Source:</strong> {country.citation.sourceLabel} (
								<a href={country.citation.url} target="_blank" rel="noopener noreferrer">
									open cited document
								</a>
								)
							</p>
							<p style={{ marginBottom: "0.5rem" }}>
								<strong>Document date:</strong> {country.citation.documentDate} · <strong>Retrieved:</strong>{" "}
								{country.citation.retrieved}
							</p>
							<p style={{ marginBottom: 0 }}>
								<strong>SHA-256:</strong> <span className={styles.citationHash}>{country.citation.sha256}</span>
							</p>
							{country.citation.notModeled.length ? (
								<div style={{ marginTop: "1rem" }}>
									<strong>Documented details not modeled by this layout:</strong>
									<ul className={styles.metaList}>
										{country.citation.notModeled.map((note, index) => (
											<li key={index}>{renderInlineCode(note)}</li>
										))}
									</ul>
								</div>
							) : null}
						</div>
					</section>

					{country.conventions.length ? (
						<section className={styles.section} aria-labelledby="conventions-heading">
							<h2 id="conventions-heading">Multi-source convention observations</h2>
							<p>
								Mailwoman records each source&apos;s statement separately rather than hiding disagreements between
								national postal rules, UPU templates, and compiled formatting datasets.
							</p>
							<div className={styles.tableWrap}>
								<table>
									<thead>
										<tr>
											<th>Convention claim</th>
											<th>Source</th>
											<th>Kind</th>
											<th>Stance</th>
											<th>Read from</th>
										</tr>
									</thead>
									<tbody>
										{country.conventions.flatMap((claim) =>
											claim.observations.map((observation, index) => (
												<tr key={`${claim.id}-${observation.source}-${index}`}>
													<td>{claim.label}</td>
													<td>{observation.sourceLabel}</td>
													<td>
														<code>{observation.kind}</code>
													</td>
													<td>
														<code>{observation.stance}</code>
													</td>
													<td>{renderInlineCode(observation.readFrom)}</td>
												</tr>
											))
										)}
									</tbody>
								</table>
							</div>
						</section>
					) : null}

					<section className={styles.section} aria-labelledby="support-heading">
						<h2 id="support-heading">Mailwoman support and local data</h2>
						<div className={styles.panel}>
							{country.supportPromises.length ? (
								<>
									<p>
										Mailwoman registers active support promises for {country.name} in{" "}
										<Link to="/docs/reference/support">support promises</Link>:
									</p>
									<div className={styles.tableWrap}>
										<table>
											<thead>
												<tr>
													<th>Input language and script</th>
													<th>BCP 47 tag</th>
													<th>Guaranteed depth</th>
												</tr>
											</thead>
											<tbody>
												{country.supportPromises.map((promise) => (
													<tr key={promise.input}>
														<td>{promise.inputLabel}</td>
														<td>
															<code>{promise.input}</code>
														</td>
														<td>{promise.depthLabel}</td>
													</tr>
												))}
											</tbody>
										</table>
									</div>
								</>
							) : (
								<p>
									{country.name} currently has a cited codex module and layout without a registered regression support
									promise. Check corpus holdings and admission status on{" "}
									<Link to="/docs/reference/coverage">coverage by jurisdiction</Link>.
								</p>
							)}

							<p style={{ marginTop: "0.85rem", marginBottom: 0 }}>
								Next steps: <Link to="/docs/guides/prefer-one-country">prefer one country during parsing</Link>,{" "}
								<Link to="/docs/guides/validate-records">check parsed records against an intake policy</Link>, or
								inspect <Link to="/product/data-and-licensing">data and licensing</Link>.
							</p>
						</div>
					</section>

					{country.relatedResearch.length ? (
						<section className={styles.section} aria-labelledby="research-heading">
							<h2 id="research-heading">Related Field notes</h2>
							<ul>
								{country.relatedResearch.map((post) => (
									<li key={post.to}>
										<Link to={post.to}>{post.title}</Link>
									</li>
								))}
							</ul>
						</section>
					) : null}

					<section className={styles.section} aria-labelledby="related-heading">
						<h2 id="related-heading">Related country address guides</h2>
						<div className={styles.grid}>
							{country.relatedCountries.map((other) => (
								<Link key={other.code} className={styles.cardLink} to={`/addresses/${other.slug}`}>
									<div className={styles.cardHeader}>
										<strong className={styles.cardTitle}>
											<span className={styles.flag} aria-hidden="true">
												{other.flag}
											</span>
											{other.name}
										</strong>
										<span className={styles.isoCode}>{other.code}</span>
									</div>
									<p className={styles.cardCopy}>{other.summary}</p>
								</Link>
							))}
						</div>
					</section>
				</article>
			</main>
		</Layout>
	)
}
