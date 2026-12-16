// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The pricing page.
 *
 * Three tiers, an interactive calculator pulled directly below the cards so visitors can compare
 * metered API bills right away, a plan feature table, enterprise guides, and license terms.
 * Every figure comes from the shop constants or `rates.ts`.
 */

import Link from "@docusaurus/Link"
import { TERMS_PATH } from "@mailwoman/license/product/agreement"
import { PRICE_MONTHLY, PRICE_YEARLY, PRICE_YEARLY_PER_MONTH } from "@mailwoman/license/product/plans"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import type { ReactNode } from "react"

import { COMPETITORS } from "../components/Comparison/competitors.ts"
import { BuyLicense } from "../components/License/BuyLicense.tsx"
import { PricingCalculator, PricingSources } from "../components/PricingCalculator/PricingCalculator.tsx"
import { ScheduleCallButton } from "../components/ScheduleCall/ScheduleCallButton.tsx"

import styles from "./pricing.module.css"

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
	cta: TierLink | { kind: "schedule"; label?: string }
	featured?: boolean
}

const ENTERPRISE_GUIDES: readonly (TierLink & { summary: string })[] = [
	{
		label: "Security & data sovereignty",
		to: "/features/security-and-sovereignty",
		summary: "Zero PII egress, offline Ed25519 keys, CycloneDX SBOMs, and obligation controls.",
	},
	{
		label: "Telecom & fiber MDU planning",
		to: "/features/telecom-fiber-mdu",
		summary: "Unit-level parsing, entrance vs rooftop placement, premise dossiers, and BDC/Ofcom data.",
	},
	{
		label: "Custom regional models",
		to: "/features/custom-models",
		summary: "Train private models on regional or industry address formats with signed provenance.",
	},
]

const SELF_HOSTED_TCO: readonly {
	stack: string
	license: string
	compute: string
	total: string
	note: string
	highlight?: boolean
}[] = [
	{
		stack: "Mailwoman (self-hosted)",
		license: `${PRICE_MONTHLY}/mo`,
		compute: "~$6–$24/mo (1–2 GB RAM VM)",
		total: "~$256–$274/mo",
		note: "Read-only SQLite + 22 MB neural parser; ~5 min setup, zero database administration.",
		highlight: true,
	},
	{
		stack: "Nominatim / Pelias (self-hosted)",
		license: "$0 (open source)",
		compute: "~$500–$1,000+/mo (75–128 GB RAM)",
		total: "~$500–$1,000+/mo",
		note: "1 TB+ NVMe SSD, multi-day planet imports, and ongoing PostgreSQL or Elasticsearch ops.",
	},
	{
		stack: "Hosted APIs (1M stored lookups)",
		license: "$4,000–$12,155/mo",
		compute: "$0",
		total: "$4,000–$12,155/mo",
		note: "Amazon Stored, Mapbox Permanent, or Google Address Validation; PII leaves your VPC.",
	},
]

const PRICING_FAQ: readonly { question: string; answer: ReactNode }[] = [
	{
		question: "Can our team evaluate Mailwoman internally without triggering AGPL?",
		answer: (
			<>
				Yes. Running Mailwoman internally for evaluation or internal back-office processing does not expose a network
				service to external users under AGPL section 13. Run <code>mailwoman license evaluate</code> to receive a
				one-time 30-day key that unlocks every licensed national address dataset.
			</>
		),
	},
	{
		question: "What does self-hosting actually cost in cloud compute?",
		answer: (
			<>
				Full-planet SQLite geocoding plus the 22 MB global neural parser runs in under 1 GB of RAM, fitting on a
				standard $6–$24/month container or entry VM. Because datasets are immutable read-only SQLite files, there is no
				PostgreSQL or Elasticsearch cluster to size or administer.
			</>
		),
	},
	{
		question: "What happens to production services if a commercial key expires?",
		answer: (
			<>
				There is no runtime kill-switch or phone-home requirement, so a delayed renewal will not take production offline
				and installed bundles stay readable locally. An expired key blocks downloading newly updated licensed bundles;
				if you cancel your subscription, commercial license rights end after the 14-day grace period and ongoing use
				reverts to AGPL-3.0-only.
			</>
		),
	},
	{
		question: "Can we run without OpenStreetMap ODbL share-alike obligations?",
		answer: (
			<>
				Yes. Set <code>MAILWOMAN_DATA_POLICY=&quot;no-share-alike&quot;</code> (or <code>strict</code>) to block ODbL
				and CC-BY-SA bundles automatically and operate strictly on the 26 permissive national address registers plus any
				private address files you bring.
			</>
		),
	},
]

const Tier = ({ name, price, basis, audience, points, cta, featured }: TierProps): ReactNode => (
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
		{"kind" in cta ? (
			<ScheduleCallButton
				label={cta.label}
				className={clsx("button", featured ? "button--primary" : "button--secondary", styles.tierCTA)}
			/>
		) : (
			<Link className={clsx("button", featured ? "button--primary" : "button--secondary", styles.tierCTA)} to={cta.to}>
				{cta.label}
			</Link>
		)}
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
				<div className={clsx("container", styles.heroInner)}>
					<div>
						<Heading as="h1" className={styles.heroTitle}>
							Flat licensing. Zero per-address fees.
						</Heading>
						<p className={styles.heroLead}>
							Self-host Mailwoman under the AGPL or a flat {PRICE_MONTHLY}/month commercial license. Run ten thousand or
							ten million lookups on your own infrastructure without API meter creep.
						</p>
					</div>
					<div className={styles.heroActions}>
						<a className={clsx("button button--primary", styles.heroButton)} href="#monthly-cost-calculator">
							Compare your API bill ↓
						</a>
						<Link className={clsx("button button--secondary", styles.heroButton)} to="/compare">
							Compare geocoders →
						</Link>
					</div>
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
							"Free 30-day evaluation key for every licensed dataset",
							"Licensed data downloads with an eligible key",
							"AGPL attribution and source obligations apply",
						]}
						cta={{ label: "Install Mailwoman", to: "/start" }}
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
							"Every country overlay, atlas tier, and 30-day eval path",
							"Inference with published pretrained models",
						]}
						cta={{ label: "Buy a license", to: "#purchase-a-license" }}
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
						cta={{ kind: "schedule", label: "Schedule Call" }}
					/>
				</section>

				<section className={clsx("container", styles.calculatorSection)}>
					<div className={styles.sectionHeader}>
						<div>
							<Heading as="h2" id="monthly-cost-calculator" className={styles.sectionTitle}>
								Monthly API cost comparison
							</Heading>
							<p className={styles.sectionLead}>
								Pick a monthly lookup volume to compare published hosted geocoding list prices against Mailwoman&apos;s
								flat {PRICE_MONTHLY}/month commercial license. Hosting is separate (typically a $6–$24/month container
								or VM).
							</p>
						</div>
						<Link className={styles.sectionLink} to="/compare">
							Read all {COMPETITORS.length} geocoder comparisons →
						</Link>
					</div>
					<PricingCalculator hideSources sourcesAnchorID="pricing-sources" />

					<div className={styles.tcoBox} aria-labelledby="self-hosted-tco-heading">
						<Heading as="h3" id="self-hosted-tco-heading" className={styles.tcoHeading}>
							Total cost of ownership: license + infrastructure
						</Heading>
						<p className={styles.tcoLead}>
							&ldquo;Free&rdquo; self-hosted geocoders still carry a heavy monthly cloud bill. Compare full-planet
							license plus typical VM compute side by side:
						</p>
						<div className={styles.tcoGrid}>
							{SELF_HOSTED_TCO.map((item) => (
								<div key={item.stack} className={clsx(styles.tcoCard, item.highlight && styles.tcoCardOurs)}>
									<strong>{item.stack}</strong>
									<div className={styles.tcoTotal}>{item.total}</div>
									<div className={styles.tcoBreakdown}>
										<span>License: {item.license}</span>
										<span>Compute: {item.compute}</span>
									</div>
									<p className={styles.tcoNote}>{item.note}</p>
								</div>
							))}
						</div>
					</div>
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" id="purchase-a-license" className={styles.sectionTitle}>
						Purchase a commercial license
					</Heading>
					<p className={styles.sectionLead}>
						Self-service checkout for eligible companies (fewer than 250 employees and less than $10 million in annual
						revenue). Instant key delivery with zero sales wait.
					</p>
					<BuyLicense />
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

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" className={styles.sectionTitle}>
						Enterprise deployment guides
					</Heading>
					<div className={styles.guideGrid}>
						{ENTERPRISE_GUIDES.map((guide) => (
							<Link key={guide.to} to={guide.to} className={styles.guideCard}>
								<strong>{guide.label}</strong>
								<span>{guide.summary}</span>
							</Link>
						))}
					</div>
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" id="licensing-faq" className={styles.sectionTitle}>
						Licensing and self-hosting FAQ
					</Heading>
					<div className={styles.faqList}>
						{PRICING_FAQ.map((item) => (
							<details key={item.question} className={styles.faqDetails}>
								<summary className={styles.faqSummary}>{item.question}</summary>
								<div className={styles.faqAnswer}>{item.answer}</div>
							</details>
						))}
					</div>
				</section>

				<section className={clsx("container", styles.section, styles.terms)}>
					<Heading as="h2" className={styles.sectionTitle}>
						License terms
					</Heading>
					<p>
						Open-source projects, non-profits, academics, and students can{" "}
						<Link to="/license#get-a-key-by-declaration-or-evaluation">declare an eligible use</Link> for licensed
						downloads under the AGPL. A one-time 30-day evaluation is also available. Expired keys have no runtime
						kill-switch and stop new licensed downloads; cancelling a commercial subscription reverts ongoing use to
						AGPL-3.0-only after the 14-day grace period.
					</p>
					<p>
						The subscription rate stays fixed while active. The <Link to={TERMS_PATH}>commercial agreement</Link> caps
						self-service eligibility at fewer than 250 employees and less than $10 million in annual revenue and
						excludes standalone resale, sublicensing, and commercial training. Training requires a{" "}
						<Link to="/license/terms/commercial-training-2026-12">separate written agreement</Link>.
					</p>
					<p>
						Third-party components and reference data retain their{" "}
						<Link to="/product/data-and-licensing">source licenses</Link>. There is no fixed data refresh schedule.
					</p>
				</section>

				<section className={clsx("container", styles.section, styles.sourcesSection)}>
					<Heading as="h2" id="pricing-sources" className={styles.sectionTitle}>
						Pricing sources
					</Heading>
					<PricingSources anchorID="pricing-sources" />
				</section>
			</main>
		</Layout>
	)
}
