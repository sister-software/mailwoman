// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The pricing page.
 *
 *   Three tiers, a calculator that sets the published metered rates beside the flat license,
 *   what each tier includes, and what we do and don't commit to.
 *   Every figure comes from the shop constants or `rates.ts`.
 */

import Link from "@docusaurus/Link"
import { PRICE_MONTHLY, PRICE_YEARLY, PRICE_YEARLY_PER_MONTH } from "@mailwoman/license/product/plans"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import type { ReactNode } from "react"

import { PricingCalculator } from "../components/PricingCalculator/PricingCalculator.tsx"

import styles from "./pricing.module.css"

const SALES_MAILTO = "mailto:hello@sister.software?subject=Mailwoman%20licensing"

interface TierLink {
	label: string
	to: string
}

interface TierProps {
	name: string
	price: string
	basis: string
	audience: string
	points: readonly string[]
	guides?: readonly TierLink[]
	cta: TierLink
	featured?: boolean
}

const Tier = ({ name, price, basis, audience, points, guides, cta, featured }: TierProps): ReactNode => (
	<article className={clsx(styles.tier, "mw-glass-surface", featured && styles.tierFeatured)}>
		<Heading as="h2" className={styles.tierName}>
			{name}
		</Heading>
		<p className={styles.tierPrice}>{price}</p>
		<p className={styles.tierBasis}>{basis}</p>
		<p className={styles.tierAudience}>{audience}</p>
		<ul className={styles.tierPoints}>
			{points.map((point) => (
				<li key={point}>{point}</li>
			))}
		</ul>
		{guides?.length ? (
			<div className={styles.tierGuides}>
				<p className={styles.tierGuidesHeading}>Enterprise guides</p>
				<ul className={styles.tierGuideList}>
					{guides.map((guide) => (
						<li key={guide.to}>
							<Link to={guide.to}>{guide.label}</Link>
						</li>
					))}
				</ul>
			</div>
		) : null}
		<Link className={clsx("button", featured ? "button--primary" : "button--secondary", styles.tierCTA)} to={cta.to}>
			{cta.label}
		</Link>
	</article>
)

const INCLUDED: readonly (readonly [string, string, string, string])[] = [
	["Country overlays and additional atlas data", "Available after declaring eligible use", "Included", "Included"],
	["Proprietary terms for covered code and models", "—", "✓", "✓"],
	["Standalone redistribution", "Under the AGPL", "Not included", "By agreement"],
	["Support", "Public tracker", "Engineering support", "Named contacts and agreed response times"],
	["Custom models and acceptance tests", "—", "—", "By agreement"],
]

export default function Pricing(): ReactNode {
	return (
		<Layout
			title="Pricing"
			description={`Free under the AGPL, or ${PRICE_MONTHLY} a month for a commercial license. No per-address fees at any volume.`}
		>
			<header className={styles.hero}>
				<div className="container">
					<Heading as="h1" className={styles.heroTitle}>
						Pricing
					</Heading>
					<p className={styles.heroLead}>
						Self-host Mailwoman under the AGPL or a commercial license. Neither has a per-address fee. Hosting and data
						costs are separate.
					</p>
				</div>
			</header>

			<main>
				<section className={clsx("container", styles.tiers)}>
					<Tier
						name="Open source"
						price="Free"
						basis="AGPL-3.0-only"
						audience="For anyone using Mailwoman under the AGPL."
						points={[
							"Parser, geocoder, servers, and base model",
							"Licensed data downloads with an eligible key",
							"AGPL attribution and source obligations apply",
						]}
						cta={{ label: "Install Mailwoman", to: "/docs/start" }}
					/>
					<Tier
						featured
						name="Commercial"
						price={PRICE_MONTHLY}
						basis={`per company per month, or ${PRICE_YEARLY} per year (${PRICE_YEARLY_PER_MONTH}/month)`}
						audience="For companies with fewer than 250 employees and less than $10 million in annual revenue."
						points={[
							"Proprietary products and hosted services",
							"All developers and environments at the licensed company",
							"Every country overlay and atlas tier",
							"Inference with published pretrained models",
						]}
						cta={{ label: "Buy a license", to: "/license#purchase-a-license" }}
					/>
					<Tier
						name="Enterprise"
						price="Custom"
						basis="Annual agreement"
						audience="For larger companies or deployments that need negotiated terms."
						points={[
							"OEM redistribution by agreement",
							"Custom models and acceptance tests by agreement",
							"Named support contacts and agreed response times",
						]}
						guides={[
							{ label: "Fiber MDU planning pack", to: "/docs/guides/fiber-mdu-planning-pack" },
							{ label: "Custom regional training runbook", to: "/docs/guides/custom-regional-training-runbook" },
							{ label: "Sovereign in-country deployment", to: "/docs/guides/sovereign-in-country" },
						]}
						cta={{ label: "Contact licensing", to: SALES_MAILTO }}
					/>
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" className={styles.sectionTitle}>
						Monthly cost calculator
					</Heading>
					<p className={styles.sectionLead}>
						Compare hosted API list prices with the monthly Mailwoman license. The Mailwoman estimate excludes hosting
						and data.
					</p>
					<PricingCalculator />
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" className={styles.sectionTitle}>
						Plan features
					</Heading>
					<p>All plans include the parser, geocoder, servers, and base model weights.</p>
					<div className={styles.tableWrap}>
						<table className={styles.compare}>
							<thead>
								<tr>
									<th scope="col">Feature</th>
									<th scope="col">Open source</th>
									<th scope="col">Commercial</th>
									<th scope="col">Enterprise</th>
								</tr>
							</thead>
							<tbody>
								{INCLUDED.map(([feature, ...cells]) => (
									<tr key={feature}>
										<th scope="row">{feature}</th>
										{cells.map((cell, index) => (
											<td key={index} className={cell === "✓" || cell === "—" ? styles.mark : undefined}>
												{cell === "✓" ? <span aria-label="Included">✓</span> : null}
												{cell === "—" ? <span aria-label="Not included">—</span> : null}
												{cell !== "✓" && cell !== "—" ? cell : null}
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<p className={styles.fine}>All prices are in US dollars and exclude VAT and sales taxes.</p>
				</section>

				<section className={clsx("container", styles.section, styles.terms)}>
					<Heading as="h2" className={styles.sectionTitle}>
						License terms
					</Heading>
					<p>
						Open-source projects, non-profits, academics, and students can{" "}
						<Link to="/license#get-a-key-by-declaration-or-evaluation">declare an eligible use</Link> for licensed
						downloads under the AGPL. A one-time 30-day evaluation is also available. Key expiry stops new licensed
						downloads; installed files keep working.
					</p>
					<p>
						The subscription rate stays fixed while active. The{" "}
						<Link to="/license/terms/commercial-2026-12">commercial agreement</Link> excludes standalone resale,
						sublicensing, and commercial training. Training requires a{" "}
						<Link to="/license/terms/commercial-training-2026-12">separate written agreement</Link>.
					</p>
					<p>
						Third-party components and reference data retain their{" "}
						<Link to="/product/data-and-licensing">source licenses</Link>. There is no fixed data refresh schedule.
					</p>
				</section>
			</main>
		</Layout>
	)
}
