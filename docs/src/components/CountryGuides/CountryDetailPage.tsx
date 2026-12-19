// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import Layout from "@theme/Layout"
import React from "react"

import type { CountryGuide, PostcodePatternEntry } from "#country-guides-plugin"

import { renderInlineCode } from "../../shared/inline-code.tsx"
import { buildBreadcrumbListSchema, buildTechArticleSchema, schemaGraph, siteURL } from "../../shared/seo.ts"
import { StructuredData } from "../StructuredData/StructuredData.tsx"
import { AddressInteractiveTools } from "./AddressInteractiveTools.tsx"

import styles from "./styles.module.css"

function PostalFacts({ country }: { country: CountryGuide }): React.JSX.Element {
	const example = country.sampleComponents.postcode
	const beforeCity = country.postcodeBeforeLocality

	const facts = [
		["Country code", country.code],
		["Official languages", country.officialLanguages.join(", ")],
		[
			"Street address",
			country.largestFirst
				? "Largest area first"
				: country.houseNumberBeforeStreet === true
					? "Number before street name"
					: country.houseNumberBeforeStreet === false
						? "Street name before number"
						: null,
		],
		["Postcode", example ? `For example, ${example}` : country.postcode ? "Format recorded" : "No format recorded"],
		[
			"Postcode position",
			country.postcode && beforeCity != null
				? beforeCity
					? "Before the city or town"
					: "After the city or town"
				: null,
		],
		["Calling code", country.callingCode != null ? `+${country.callingCode}` : null],
		["Currency", country.currency],
	]

	return (
		<aside className={styles.infobox} aria-label="Postal reference">
			<h2>
				<span aria-hidden="true">{country.flag}</span> {country.name}
			</h2>
			<dl>
				{facts.map(([label, value]) =>
					value ? (
						<div key={label}>
							<dt>{label}</dt>
							<dd>{value}</dd>
						</div>
					) : null
				)}
			</dl>
		</aside>
	)
}

export interface CountryDetailPageProps {
	country: CountryGuide
	postcodePatterns: readonly PostcodePatternEntry[]
}

export default function CountryDetailPage({ country, postcodePatterns }: CountryDetailPageProps): React.JSX.Element {
	const {
		siteConfig: { url },
	} = useDocusaurusContext()

	const pageTitle = `${country.name} address format`
	const pagePath = `/addresses/${country.slug}`

	const structuredData = schemaGraph(
		buildBreadcrumbListSchema(
			[
				{ name: "Home", path: "" },
				{ name: "Addresses by country", path: "/addresses" },
				{ name: country.name, path: pagePath },
			],
			url
		),
		buildTechArticleSchema({
			url: siteURL(pagePath, url),
			headline: pageTitle,
			description: country.summary,
			about: { "@type": "Country", name: country.name },
		})
	)

	const sources = [country.citation]

	if (country.latinCitation && country.latinCitation.url !== country.citation.url) {
		sources.push(country.latinCitation)
	}

	return (
		<Layout title={pageTitle} description={country.summary}>
			<StructuredData data={structuredData} />
			<main className={`container ${styles.page}`}>
				<article>
					<div className={styles.guideIntro}>
						<div className={styles.editorialBlock}>
							<header className={styles.hero}>
								<h1 className={styles.heroTitle}>{pageTitle}</h1>
								<p className={styles.lead}>{country.summary}</p>
							</header>
							{country.editorialSections.map((section) => (
								<section key={section.heading}>
									<h2>{section.heading}</h2>
									{section.paragraphs.map((paragraph, index) => (
										<p key={index}>{renderInlineCode(paragraph)}</p>
									))}
								</section>
							))}
						</div>
						<PostalFacts country={country} />
					</div>
					<AddressInteractiveTools key={country.code} country={country} postcodePatterns={postcodePatterns} />
					<section className={styles.section}>
						<h2>What Mailwoman can look up</h2>
						{country.supportTargets.length ? (
							<ul>
								{country.supportTargets.map((row) => (
									<li key={row.input}>
										{row.inputLabel}: {row.depthLabel.toLowerCase()}.
									</li>
								))}
							</ul>
						) : (
							<p>Mailwoman does not declare a tested lookup depth for addresses in {country.name}.</p>
						)}
						<Link to="/reference/support">Compare supported countries and languages</Link>
					</section>
					<section className={styles.section}>
						<h2>Further reading</h2>
						<ul>
							{sources.map((source) => (
								<li key={source.url}>
									<a href={source.url}>
										{source.sourceLabel}: {country.name} address format
										{source === country.latinCitation ? " in Latin script" : ""}
									</a>{" "}
									({source.documentDate})
								</li>
							))}
							{!sources.some((source) => source.url === country.sampleSource.url) && (
								<li>
									<a href={country.sampleSource.url}>{country.sampleSource.label}: address used in the example</a>
								</li>
							)}
							{country.relatedResearch.map((post) => (
								<li key={post.to}>
									<Link to={post.to}>{post.title}</Link>
								</li>
							))}
						</ul>
					</section>
				</article>
			</main>
		</Layout>
	)
}
