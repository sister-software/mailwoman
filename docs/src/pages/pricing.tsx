// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The pricing page.
 *
 * Three tiers, an interactive calculator pulled directly below the cards so visitors can compare
 * metered API bills right away, a plan feature table, enterprise guides, and license terms.
 * Every figure comes from the shop constants or `rates.ts`.
 */

import Head from "@docusaurus/Head"
import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { TERMS_PATH } from "@mailwoman/license/product/agreement"
import {
	PRICE_MONTHLY,
	PRICE_YEARLY,
	PRICE_YEARLY_PER_MONTH,
	SHOP_PLANS,
	shopPlan,
} from "@mailwoman/license/product/plans"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import type { ReactNode } from "react"

import { COMPETITORS } from "../components/Comparison/competitors.ts"
import { BuyLicense } from "../components/License/BuyLicense.tsx"
import { PricingCalculator, PricingSources } from "../components/PricingCalculator/PricingCalculator.tsx"
import { ScheduleCallButton } from "../components/ScheduleCall/ScheduleCallButton.tsx"
import { StructuredData } from "../components/StructuredData/StructuredData.tsx"
import { buildSoftwareOffersGraph } from "../shared/seo.ts"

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

function enterpriseGuides(): readonly (TierLink & { summary: string })[] {
	return [
		{
			label: translate({ id: "pricing.guides.sovereignty.label", message: "Security & data sovereignty" }),
			to: "/features/security-and-sovereignty",
			summary: translate({
				id: "pricing.guides.sovereignty.summary",
				message: "Zero PII egress, offline Ed25519 keys, CycloneDX SBOMs, and obligation controls.",
			}),
		},
		{
			label: translate({ id: "pricing.guides.telecom.label", message: "Telecom & fiber MDU planning" }),
			to: "/features/telecom-fiber-mdu",
			summary: translate({
				id: "pricing.guides.telecom.summary",
				message: "Unit-level parsing, entrance vs rooftop placement, premise dossiers, and BDC/Ofcom data.",
			}),
		},
		{
			label: translate({ id: "pricing.guides.customModels.label", message: "Custom regional models" }),
			to: "/features/custom-models",
			summary: translate({
				id: "pricing.guides.customModels.summary",
				message: "Train private models on regional or industry address formats with signed provenance.",
			}),
		},
	]
}

const MAILWOMAN_MONTHLY_USD = shopPlan("commercial-monthly-v1").unitAmount / 100
const SINGLE_NODE_COMPUTE_LOW_USD = 5
const SINGLE_NODE_COMPUTE_HIGH_USD = 30

function selfHostedTCO(): readonly {
	stack: string
	license: string
	compute: string
	total: string
	note: string
	highlight?: boolean
}[] {
	const totalLow = MAILWOMAN_MONTHLY_USD + SINGLE_NODE_COMPUTE_LOW_USD
	const totalHigh = MAILWOMAN_MONTHLY_USD + SINGLE_NODE_COMPUTE_HIGH_USD

	return [
		{
			stack: translate({ id: "pricing.tco.mailwoman.stack", message: "Mailwoman (self-hosted)" }),
			license: `${PRICE_MONTHLY}/mo`,
			compute: translate({
				id: "pricing.tco.mailwoman.compute",
				message: "~$5–$30/mo single-node ($65–$80/mo Multi-AZ HA)",
			}),
			total: `~$${totalLow}–$${totalHigh}/mo`,
			note: translate({
				id: "pricing.tco.mailwoman.note",
				message:
					"5.2 MiB Workers WASM or 463 MiB Node parse-only; ~6.3 GB SSD for geocoder+reverse (~33 GB with +OSM), zero DB admin.",
			}),
			highlight: true,
		},
		{
			stack: translate({ id: "pricing.tco.nominatim.stack", message: "Nominatim / Pelias (self-hosted)" }),
			license: translate({ id: "pricing.tco.nominatim.license", message: "$0 (open source)" }),
			compute: translate({ id: "pricing.tco.nominatim.compute", message: "~$500–$1,000+/mo (75–128 GB RAM)" }),
			total: "~$500–$1,000+/mo",
			note: translate({
				id: "pricing.tco.nominatim.note",
				message: "1 TB+ NVMe SSD, multi-day planet imports, and ongoing PostgreSQL or Elasticsearch ops.",
			}),
		},
		{
			stack: translate({ id: "pricing.tco.hosted.stack", message: "Hosted APIs (1M stored lookups)" }),
			license: "$4,000–$12,155/mo",
			compute: "$0",
			total: "$4,000–$12,155/mo",
			note: translate({
				id: "pricing.tco.hosted.note",
				message: "Amazon Stored, Mapbox Permanent, or Google Address Validation; PII leaves your VPC.",
			}),
		},
	]
}

function pricingFAQ(): readonly { question: string; answer: ReactNode }[] {
	return [
		{
			question: translate({
				id: "pricing.faq.eval.q",
				message: "Can our team evaluate Mailwoman internally without triggering AGPL?",
			}),
			answer: (
				<Translate
					id="pricing.faq.eval.a"
					values={{
						cmd: <code>mailwoman license evaluate</code>,
					}}
				>
					{
						"Yes. Running Mailwoman internally for evaluation or internal back-office processing does not expose a network service to external users under AGPL section 13. Run {cmd} to receive a one-time 30-day key that unlocks every licensed national address dataset."
					}
				</Translate>
			),
		},
		{
			question: translate({
				id: "pricing.faq.compute.q",
				message: "What does self-hosting actually cost in cloud compute?",
			}),
			answer: (
				<Translate id="pricing.faq.compute.a">
					Parse-only runs in 5.2 MiB WASM inside a 128 MiB Cloudflare Worker ($5/month) or 463 MiB RSS on Node.js.
					Full-planet geocoding plus reverse uses ~6.3 GB of read-only SQLite (~33 GB with optional OpenStreetMap),
					fitting on a $17–$30/month single-node container/VM or $65–$80/month Multi-AZ HA without PostgreSQL or
					Elasticsearch administration.
				</Translate>
			),
		},
		{
			question: translate({
				id: "pricing.faq.expiry.q",
				message: "What happens to production services if a commercial key expires?",
			}),
			answer: (
				<Translate id="pricing.faq.expiry.a">
					There is no runtime kill-switch or phone-home requirement, so a delayed renewal will not take production
					offline and installed bundles stay readable locally. An expired key blocks downloading newly updated licensed
					bundles; if you cancel your subscription, commercial license rights end after the 14-day grace period and
					ongoing use reverts to AGPL-3.0-only.
				</Translate>
			),
		},
		{
			question: translate({
				id: "pricing.faq.odbl.q",
				message: "Can we run without OpenStreetMap ODbL share-alike obligations?",
			}),
			answer: (
				<Translate
					id="pricing.faq.odbl.a"
					values={{
						envFlag: <code>MAILWOMAN_DATA_POLICY=&quot;no-share-alike&quot;</code>,
						strictFlag: <code>strict</code>,
					}}
				>
					{
						"Yes. Set {envFlag} (or {strictFlag}) to block ODbL and CC-BY-SA bundles automatically and operate strictly on the 26 permissive national address registers plus any private address files you bring."
					}
				</Translate>
			),
		},
	]
}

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

function includedRows(): readonly (readonly [string, string, string, string])[] {
	const included = translate({ id: "pricing.table.included", message: "Included" })
	const byAgreement = translate({ id: "pricing.table.byAgreement", message: "By agreement" })

	return [
		[
			translate({ id: "pricing.table.row.overlays", message: "Country overlays and additional atlas data" }),
			translate({ id: "pricing.table.row.overlays.oss", message: "Available after declaring eligible use" }),
			included,
			included,
		],
		[
			translate({ id: "pricing.table.row.proprietary", message: "Proprietary terms for covered code and models" }),
			"—",
			"✓",
			"✓",
		],
		[
			translate({ id: "pricing.table.row.redistribution", message: "Standalone redistribution" }),
			translate({ id: "pricing.table.row.redistribution.oss", message: "Under the AGPL" }),
			translate({ id: "pricing.table.row.redistribution.comm", message: "Not included" }),
			byAgreement,
		],
		[
			translate({ id: "pricing.table.row.support", message: "Support" }),
			translate({ id: "pricing.table.row.support.oss", message: "Public tracker" }),
			translate({ id: "pricing.table.row.support.comm", message: "Engineering support" }),
			translate({ id: "pricing.table.row.support.ent", message: "Named contacts and agreed response times" }),
		],
		[
			translate({ id: "pricing.table.row.custom", message: "Custom models and acceptance tests" }),
			"—",
			"—",
			byAgreement,
		],
	]
}

export default function Pricing(): ReactNode {
	const {
		siteConfig: { url },
	} = useDocusaurusContext()

	const structuredData = buildSoftwareOffersGraph(
		"/pricing",
		[
			{ fragment: "agpl", name: "AGPL-licensed software", price: 0, currency: "USD" },
			...SHOP_PLANS.map((plan) => ({
				fragment: plan.code,
				name: `Commercial license per ${plan.interval}`,
				price: plan.unitAmount / 100,
				currency: plan.currency,
				unitText: plan.interval,
			})),
		],
		url
	)

	return (
		<Layout
			title={translate({ id: "pricing.meta.title", message: "Pricing" })}
			description={translate(
				{
					id: "pricing.meta.description",
					message:
						"Free under the AGPL, or {price} a month for a commercial license. No per-address fees at any volume.",
				},
				{ price: PRICE_MONTHLY }
			)}
		>
			<Head>
				<meta
					name="keywords"
					content={translate({
						id: "pricing.meta.keywords",
						message: "pricing, cost, free, commercial license, enterprise, sla, support",
					})}
				/>
			</Head>
			<StructuredData data={structuredData} />
			<header className={styles.hero}>
				<div className={clsx("container", styles.heroInner)}>
					<div>
						<Heading as="h1" className={styles.heroTitle}>
							<Translate id="pricing.hero.title">Flat-rate licensing for any address volume</Translate>
						</Heading>
						<p className={styles.heroLead}>
							<Translate id="pricing.hero.lead" values={{ price: PRICE_MONTHLY }}>
								{
									"Run Mailwoman under the AGPL or a flat {price}/month commercial license. Process ten thousand or ten million lookups on your own infrastructure with predictable costs."
								}
							</Translate>
						</p>
					</div>
					<div className={styles.heroActions}>
						<a className={clsx("button button--primary", styles.heroButton)} href="#monthly-cost-calculator">
							<Translate id="pricing.hero.compareBill">Compare your API bill ↓</Translate>
						</a>
						<Link className={clsx("button button--secondary", styles.heroButton)} to="/compare">
							<Translate id="pricing.hero.compareGeocoders">Compare geocoders →</Translate>
						</Link>
					</div>
				</div>
			</header>

			<main>
				<section className={clsx("container", styles.tiers)}>
					<Tier
						name={translate({ id: "pricing.tier.oss.name", message: "Open source" })}
						price={translate({ id: "pricing.tier.oss.price", message: "Free" })}
						basis="AGPL-3.0-only"
						audience={translate({
							id: "pricing.tier.oss.audience",
							message: "For anyone using Mailwoman under the AGPL.",
						})}
						points={[
							translate({ id: "pricing.tier.oss.p1", message: "Parser, geocoder, servers, and base model" }),
							translate({
								id: "pricing.tier.oss.p2",
								message: "Free 30-day evaluation key for every licensed dataset",
							}),
							translate({
								id: "pricing.tier.oss.p3",
								message: "Licensed data downloads with an eligible key",
							}),
							translate({
								id: "pricing.tier.oss.p4",
								message: "AGPL attribution and source obligations apply",
							}),
						]}
						cta={{ label: translate({ id: "pricing.tier.oss.cta", message: "Install Mailwoman" }), to: "/start" }}
					/>
					<Tier
						featured
						name={translate({ id: "pricing.tier.comm.name", message: "Commercial" })}
						price={PRICE_MONTHLY}
						basis={translate(
							{
								id: "pricing.tier.comm.basis",
								message: "per company per month, or {yearly} per year ({yearlyPerMonth}/month)",
							},
							{ yearly: PRICE_YEARLY, yearlyPerMonth: PRICE_YEARLY_PER_MONTH }
						)}
						audience={translate({
							id: "pricing.tier.comm.audience",
							message: "For companies with fewer than 250 employees and less than $10 million in annual revenue.",
						})}
						points={[
							translate({ id: "pricing.tier.comm.p1", message: "Proprietary products and hosted services" }),
							translate({
								id: "pricing.tier.comm.p2",
								message: "All developers and environments at the licensed company",
							}),
							translate({
								id: "pricing.tier.comm.p3",
								message: "Every country overlay, atlas tier, and 30-day eval path",
							}),
							translate({
								id: "pricing.tier.comm.p4",
								message: "Inference with published pretrained models",
							}),
						]}
						cta={{
							label: translate({ id: "pricing.tier.comm.cta", message: "Buy a license" }),
							to: "#purchase-a-license",
						}}
					/>
					<Tier
						name={translate({ id: "pricing.tier.ent.name", message: "Enterprise" })}
						price={translate({ id: "pricing.tier.ent.price", message: "Custom" })}
						basis={translate({ id: "pricing.tier.ent.basis", message: "Annual agreement" })}
						audience={translate({
							id: "pricing.tier.ent.audience",
							message: "For larger companies or deployments that need negotiated terms.",
						})}
						points={[
							translate({ id: "pricing.tier.ent.p1", message: "OEM redistribution by agreement" }),
							translate({ id: "pricing.tier.ent.p2", message: "Custom models and acceptance tests by agreement" }),
							translate({ id: "pricing.tier.ent.p3", message: "Named support contacts and agreed response times" }),
						]}
						cta={{ kind: "schedule", label: translate({ id: "pricing.tier.ent.cta", message: "Schedule Call" }) }}
					/>
				</section>

				<section className={clsx("container", styles.calculatorSection)}>
					<div className={styles.sectionHeader}>
						<div>
							<Heading as="h2" id="monthly-cost-calculator" className={styles.sectionTitle}>
								<Translate id="pricing.calculator.heading">Monthly API cost comparison</Translate>
							</Heading>
							<p className={styles.sectionLead}>
								<Translate id="pricing.calculator.lead" values={{ price: PRICE_MONTHLY }}>
									{
										"Pick a monthly lookup volume to compare published hosted geocoding list prices against Mailwoman's flat {price}/month commercial license. Hosting is separate (typically $5/month on Workers or $17–$30/month for a single-node SSD container/VM)."
									}
								</Translate>
							</p>
						</div>
						<Link className={styles.sectionLink} to="/compare">
							<Translate id="pricing.calculator.allComparisons" values={{ count: COMPETITORS.length }}>
								{"Read all {count} geocoder comparisons →"}
							</Translate>
						</Link>
					</div>
					<PricingCalculator hideSources sourcesAnchorID="pricing-sources" />

					<div className={styles.tcoBox} aria-labelledby="self-hosted-tco-heading">
						<Heading as="h3" id="self-hosted-tco-heading" className={styles.tcoHeading}>
							<Translate id="pricing.tco.heading">Total cost of ownership: license + infrastructure</Translate>
						</Heading>
						<p className={styles.tcoLead}>
							<Translate id="pricing.tco.lead">
								"Free" self-hosted geocoders still carry a heavy monthly cloud bill. Compare full-planet license plus
								typical VM compute side by side:
							</Translate>
						</p>
						<div className={styles.tcoGrid}>
							{selfHostedTCO().map((item) => (
								<div key={item.stack} className={clsx(styles.tcoCard, item.highlight && styles.tcoCardOurs)}>
									<strong>{item.stack}</strong>
									<div className={styles.tcoTotal}>{item.total}</div>
									<div className={styles.tcoBreakdown}>
										<span>
											<Translate id="pricing.tco.licenseLabel" values={{ value: item.license }}>
												{"License: {value}"}
											</Translate>
										</span>
										<span>
											<Translate id="pricing.tco.computeLabel" values={{ value: item.compute }}>
												{"Compute: {value}"}
											</Translate>
										</span>
									</div>
									<p className={styles.tcoNote}>{item.note}</p>
								</div>
							))}
						</div>
					</div>
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" id="purchase-a-license" className={styles.sectionTitle}>
						<Translate id="pricing.checkout.heading">Purchase a commercial license</Translate>
					</Heading>
					<p className={styles.sectionLead}>
						<Translate id="pricing.checkout.lead">
							Self-service checkout for eligible companies (fewer than 250 employees and less than $10 million in annual
							revenue). Instant key delivery with zero sales wait.
						</Translate>
					</p>
					<BuyLicense />
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" className={styles.sectionTitle}>
						<Translate id="pricing.features.heading">Plan features</Translate>
					</Heading>
					<p>
						<Translate id="pricing.features.lead">
							All plans include the parser, geocoder, servers, and base model weights.
						</Translate>
					</p>
					<div className={styles.tableWrap}>
						<table className={styles.compare}>
							<thead>
								<tr>
									<th scope="col">
										<Translate id="pricing.table.col.feature">Feature</Translate>
									</th>
									<th scope="col">
										<Translate id="pricing.table.col.oss">Open source</Translate>
									</th>
									<th scope="col">
										<Translate id="pricing.table.col.comm">Commercial</Translate>
									</th>
									<th scope="col">
										<Translate id="pricing.table.col.ent">Enterprise</Translate>
									</th>
								</tr>
							</thead>
							<tbody>
								{includedRows().map(([feature, ...cells]) => (
									<tr key={feature}>
										<th scope="row">{feature}</th>
										{cells.map((cell, index) => (
											<td key={index} className={cell === "✓" || cell === "—" ? styles.mark : undefined}>
												{cell === "✓" ? (
													<span aria-label={translate({ id: "pricing.table.included", message: "Included" })}>✓</span>
												) : null}
												{cell === "—" ? (
													<span aria-label={translate({ id: "pricing.table.notIncluded", message: "Not included" })}>
														—
													</span>
												) : null}
												{cell !== "✓" && cell !== "—" ? cell : null}
											</td>
										))}
									</tr>
								))}
							</tbody>
						</table>
					</div>
					<p className={styles.fine}>
						<Translate id="pricing.features.currencyNote">
							All prices are in US dollars and exclude VAT and sales taxes.
						</Translate>
					</p>
				</section>

				<section className={clsx("container", styles.section)} data-search-ignore="true">
					<Heading as="h2" className={styles.sectionTitle}>
						<Translate id="pricing.guides.heading">Enterprise deployment guides</Translate>
					</Heading>
					<div className={styles.guideGrid}>
						{enterpriseGuides().map((guide) => (
							<Link key={guide.to} to={guide.to} className={styles.guideCard}>
								<strong>{guide.label}</strong>
								<span>{guide.summary}</span>
							</Link>
						))}
					</div>
				</section>

				<section className={clsx("container", styles.section)}>
					<Heading as="h2" id="licensing-faq" className={styles.sectionTitle}>
						<Translate id="pricing.faq.heading">Licensing and self-hosting FAQ</Translate>
					</Heading>
					<div className={styles.faqList}>
						{pricingFAQ().map((item) => (
							<details key={item.question} className={styles.faqDetails}>
								<summary className={styles.faqSummary}>{item.question}</summary>
								<div className={styles.faqAnswer}>{item.answer}</div>
							</details>
						))}
					</div>
				</section>

				<section className={clsx("container", styles.section, styles.terms)}>
					<Heading as="h2" className={styles.sectionTitle}>
						<Translate id="pricing.terms.heading">License terms</Translate>
					</Heading>
					<p>
						<Translate
							id="pricing.terms.p1"
							values={{
								declareLink: (
									<Link to="/license#get-a-key-by-declaration-or-evaluation">
										<Translate id="pricing.terms.declareLink">declare an eligible use</Translate>
									</Link>
								),
							}}
						>
							{
								"Open-source projects, non-profits, academics, and students can {declareLink} for licensed downloads under the AGPL. A one-time 30-day evaluation is also available. Expired keys have no runtime kill-switch and stop new licensed downloads; cancelling a commercial subscription reverts ongoing use to AGPL-3.0-only after the 14-day grace period."
							}
						</Translate>
					</p>
					<p>
						<Translate
							id="pricing.terms.p2"
							values={{
								commercialAgreementLink: (
									<Link to={TERMS_PATH}>
										<Translate id="pricing.terms.commercialAgreementLink">commercial agreement</Translate>
									</Link>
								),
								trainingAgreementLink: (
									<Link to="/license/terms/commercial-training-2026-12">
										<Translate id="pricing.terms.trainingAgreementLink">separate written agreement</Translate>
									</Link>
								),
							}}
						>
							{
								"The subscription rate stays fixed while active. The {commercialAgreementLink} caps self-service eligibility at fewer than 250 employees and less than $10 million in annual revenue and excludes standalone resale, sublicensing, and commercial training. Training requires a {trainingAgreementLink}."
							}
						</Translate>
					</p>
					<p>
						<Translate
							id="pricing.terms.p3"
							values={{
								sourceLicensesLink: (
									<Link to="/product/data-and-licensing">
										<Translate id="pricing.terms.sourceLicensesLink">source licenses</Translate>
									</Link>
								),
							}}
						>
							{
								"Third-party components and reference data retain their {sourceLicensesLink}. There is no fixed data refresh schedule."
							}
						</Translate>
					</p>
				</section>

				<section className={clsx("container", styles.section, styles.sourcesSection)}>
					<Heading as="h2" id="pricing-sources" className={styles.sectionTitle}>
						<Translate id="pricing.sources.heading">Pricing sources</Translate>
					</Heading>
					<p>
						<Link to="/deployment-calculator">
							<Translate id="pricing.deploymentCalculatorLink">
								Compare AWS, GCP, Cloudflare, and local-SSD deployment topologies in the Deployment Cost Calculator
							</Translate>
						</Link>
					</p>
					<PricingSources anchorID="pricing-sources" />
				</section>
			</main>
		</Layout>
	)
}
