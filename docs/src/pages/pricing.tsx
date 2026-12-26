// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * The pricing page.
 *
 * Renders the commercial tier cards, Open Source band, calculator, InfoSec strip, checkout, and terms.
 */

import Head from "@docusaurus/Head"
import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import useDocusaurusContext from "@docusaurus/useDocusaurusContext"
import { TERMS_PATH } from "@mailwoman/license/product/agreement"
import {
	ACTIVE_SHOP_PLANS,
	PRICE_BUSINESS_MONTHLY,
	PRICE_BUSINESS_YEARLY,
	PRICE_BUSINESS_YEARLY_PER_MONTH,
	PRICE_PRO_MONTHLY,
	PRICE_PRO_YEARLY,
	PRICE_PRO_YEARLY_PER_MONTH,
} from "@mailwoman/license/product/plans"
import Heading from "@theme/Heading"
import Layout from "@theme/Layout"
import clsx from "clsx"
import { useState, type ReactNode } from "react"

import { COMPETITORS } from "../components/Comparison/competitors.ts"
import { BuyLicense } from "../components/License/BuyLicense.tsx"
import {
	boundaryRows,
	enterpriseGuides,
	includedRows,
	INFOSEC_BRIEF,
	infoSecProofs,
	pricingFAQ,
	selfHostedTCO,
	type TierLink,
} from "../components/Pricing/pricing-data.tsx"
import { PricingCalculator, PricingSources } from "../components/PricingCalculator/PricingCalculator.tsx"
import { ScheduleCallButton } from "../components/ScheduleCall/ScheduleCallButton.tsx"
import { StructuredData } from "../components/StructuredData/StructuredData.tsx"
import { buildSoftwareOffersGraph } from "../shared/seo.ts"

import styles from "./pricing.module.css"

interface TierProps {
	name: string
	price: string
	basis: string
	audience: string
	points: readonly string[]
	cta: TierLink | { kind: "schedule"; label?: string }
	featured?: boolean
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

export default function Pricing(): ReactNode {
	const {
		siteConfig: { url },
	} = useDocusaurusContext()

	const [briefCopied, setBriefCopied] = useState(false)

	const copyInfoSecBrief = async () => {
		try {
			await navigator.clipboard.writeText(INFOSEC_BRIEF)
			setBriefCopied(true)
			globalThis.setTimeout(() => setBriefCopied(false), 2500)
		} catch {
			setBriefCopied(false)
		}
	}

	const structuredData = buildSoftwareOffersGraph(
		"/pricing",
		[
			{ fragment: "agpl", name: "AGPL-licensed software", price: 0, currency: "USD" },
			...ACTIVE_SHOP_PLANS.map((plan) => ({
				fragment: plan.code,
				name: plan.displayName,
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
					id: "pricing.meta.v2.description",
					message:
						"Dual-licensed commercial address intelligence: Pro at {pro}/month, Business at {business}/month, or free under AGPL-3.0-only. Unlimited lookups on your own infrastructure.",
				},
				{ pro: PRICE_PRO_MONTHLY, business: PRICE_BUSINESS_MONTHLY }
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
							<Translate id="pricing.hero.v2.title">
								Planet-scale address intelligence. Single-node footprint.
							</Translate>
						</Heading>
						<p className={styles.heroLead}>
							<Translate id="pricing.hero.v2.lead">
								Dual-licensed commercial software with a free OSI Open Source edition. No discovery calls, no per-lookup
								meters, and no third-party subprocessor holding your customer addresses.
							</Translate>
						</p>
					</div>
					<div className={styles.heroActions}>
						<a className={clsx("button button--primary", styles.heroButton)} href="#monthly-cost-calculator">
							<Translate id="pricing.hero.compareBill">Compare your API bill ↓</Translate>
						</a>
						<a className={clsx("button button--secondary", styles.heroButton)} href="#purchase-a-license">
							<Translate id="pricing.hero.v2.buyLicense">Buy a license →</Translate>
						</a>
					</div>
				</div>
			</header>

			<main>
				<section className={clsx("container", styles.tiers)}>
					<Tier
						featured
						name={translate({ id: "pricing.tier.pro.name", message: "Pro" })}
						price={PRICE_PRO_MONTHLY}
						basis={translate(
							{
								id: "pricing.tier.pro.basis",
								message: "per company per month, or {yearly} per year ({yearlyPerMonth}/month)",
							},
							{ yearly: PRICE_PRO_YEARLY, yearlyPerMonth: PRICE_PRO_YEARLY_PER_MONTH }
						)}
						audience={translate({
							id: "pricing.tier.pro.audience",
							message: "For organizations with fewer than 50 FTE employees and less than $5 million in annual revenue.",
						})}
						points={[
							translate({ id: "pricing.tier.pro.p1", message: "Proprietary products, SaaS, and browser WASM" }),
							translate({
								id: "pricing.tier.pro.p2",
								message: "Unlimited lookups, developers, and environments for one legal entity",
							}),
							translate({
								id: "pricing.tier.pro.p3",
								message: "Every licensed national address overlay and atlas tier",
							}),
							translate({
								id: "pricing.tier.pro.p4",
								message: "Expense-ready Stripe PDF receipt with optional tax ID and PO/cost-center",
							}),
							translate({
								id: "pricing.tier.pro.p5",
								message: "Public issue tracker support and 90-day transition window on growth",
							}),
						]}
						cta={{
							label: translate({ id: "pricing.tier.pro.cta", message: "Get Pro license" }),
							to: "#purchase-a-license",
						}}
					/>
					<Tier
						name={translate({ id: "pricing.tier.business.name", message: "Business" })}
						price={PRICE_BUSINESS_MONTHLY}
						basis={translate(
							{
								id: "pricing.tier.business.basis",
								message: "per company per month, or {yearly} per year ({yearlyPerMonth}/month)",
							},
							{ yearly: PRICE_BUSINESS_YEARLY, yearlyPerMonth: PRICE_BUSINESS_YEARLY_PER_MONTH }
						)}
						audience={translate({
							id: "pricing.tier.business.audience",
							message: "Unlimited employees and annual revenue for one legal entity.",
						})}
						points={[
							translate({ id: "pricing.tier.business.p1", message: "Everything in Pro with no size or revenue cap" }),
							translate({
								id: "pricing.tier.business.p2",
								message: "Named engineering contacts with a 1-business-day email response target",
							}),
							translate({
								id: "pricing.tier.business.p3",
								message: "Instant Stripe card checkout or Net-30 Invoice, W-9, and purchase order",
							}),
							translate({
								id: "pricing.tier.business.p4",
								message: "Zero-downtime graduation from Pro with offline Ed25519 keys",
							}),
						]}
						cta={{
							label: translate({ id: "pricing.tier.business.cta", message: "Get Business license" }),
							to: "#purchase-a-license",
						}}
					/>
					<Tier
						name={translate({ id: "pricing.tier.ent.name", message: "Enterprise" })}
						price={translate({ id: "pricing.tier.ent.price", message: "Custom" })}
						basis={translate({ id: "pricing.tier.ent.basis", message: "Annual agreement" })}
						audience={translate({
							id: "pricing.tier.ent.v2.audience",
							message: "For OEM/ISV redistribution, custom model training, or negotiated legal terms.",
						})}
						points={[
							translate({ id: "pricing.tier.ent.p1", message: "OEM redistribution by agreement" }),
							translate({
								id: "pricing.tier.ent.v2.p2",
								message: "Commercial custom training (mwt1) and custom acceptance floors",
							}),
							translate({
								id: "pricing.tier.ent.v2.p3",
								message: "Multi-year air-gapped signing keys and negotiated indemnity",
							}),
							translate({ id: "pricing.tier.ent.p3", message: "Named support contacts and agreed response times" }),
						]}
						cta={{ kind: "schedule", label: translate({ id: "pricing.tier.ent.cta", message: "Schedule Call" }) }}
					/>
				</section>

				<section className={clsx("container", styles.ossBandSection)} aria-labelledby="open-source-band-heading">
					<div className={styles.ossBand}>
						<div className={styles.ossBandHeader}>
							<div>
								<span className={styles.ossBadge}>
									<Translate id="pricing.ossBand.badge">$0 · AGPL-3.0-only (OSI Open Source)</Translate>
								</span>
								<Heading as="h2" id="open-source-band-heading" className={styles.ossBandTitle}>
									<Translate id="pricing.ossBand.heading">
										Open Source, Internal Evaluation &amp; Public Interest
									</Translate>
								</Heading>
								<p className={styles.ossBandLead}>
									<Translate
										id="pricing.ossBand.lead"
										values={{
											evalCmd: <code>mailwoman license evaluate</code>,
										}}
									>
										{
											"Internal evaluation, local prototypes, and internal back-office batch jobs do not expose a network service to external users under AGPL section 13. Run {evalCmd} for a free 30-day key unlocking every licensed national dataset. Open-source projects, academics, non-profits, and public-interest agencies (listed in the European Commission's Interoperable Europe Catalogue and Germany's openCode.de) qualify for free declared keys."
										}
									</Translate>
								</p>
							</div>
							<div className={styles.ossBandActions}>
								<Link className="button button--primary" to="/start">
									<Translate id="pricing.tier.oss.cta">Install Mailwoman</Translate>
								</Link>
								<Link className="button button--secondary" to="/license#get-a-key-by-declaration-or-evaluation">
									<Translate id="pricing.ossBand.evalCta">30-day eval or declare use →</Translate>
								</Link>
							</div>
						</div>

						<div className={styles.tableWrap}>
							<table className={styles.boundaryTable}>
								<thead>
									<tr>
										<th scope="col">
											<Translate id="pricing.boundary.col.use">Deployment scenario</Translate>
										</th>
										<th scope="col">
											<Translate id="pricing.boundary.col.branch">License branch</Translate>
										</th>
										<th scope="col">
											<Translate id="pricing.boundary.col.note">Boundary</Translate>
										</th>
									</tr>
								</thead>
								<tbody>
									{boundaryRows().map(([scenario, branch, note]) => (
										<tr key={scenario}>
											<th scope="row">{scenario}</th>
											<td className={styles.boundaryBranch}>{branch}</td>
											<td>{note}</td>
										</tr>
									))}
								</tbody>
							</table>
						</div>
					</div>
				</section>

				<section className={clsx("container", styles.calculatorSection)}>
					<div className={styles.sectionHeader}>
						<div>
							<Heading as="h2" id="monthly-cost-calculator" className={styles.sectionTitle}>
								<Translate id="pricing.calculator.heading">Monthly API cost comparison</Translate>
							</Heading>
							<p className={styles.sectionLead}>
								<Translate
									id="pricing.calculator.v2.lead"
									values={{ proPrice: PRICE_PRO_MONTHLY, businessPrice: PRICE_BUSINESS_MONTHLY }}
								>
									{
										"Pick a monthly lookup volume to compare published hosted geocoding list prices against Mailwoman Pro ({proPrice}/month) or Business ({businessPrice}/month). Hosting is separate (typically $5/month on Workers or $17–$30/month for a single-node SSD container/VM)."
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
							<Translate id="pricing.tco.v2.lead">
								Compare DIY open-source geocoders, self-hosted Mailwoman, and metered hyperscaler APIs on compute,
								accuracy, and licensing obligations:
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

				<section className={clsx("container", styles.section)} aria-labelledby="infosec-proof-heading">
					<div className={styles.infosecBox}>
						<div className={styles.sectionHeader}>
							<div>
								<Heading as="h2" id="infosec-proof-heading" className={styles.sectionTitle}>
									<Translate id="pricing.infosec.heading">Built so InfoSec has less to review</Translate>
								</Heading>
								<p className={styles.sectionLead}>
									<Translate id="pricing.infosec.lead">
										Because Mailwoman runs inside your network with offline keys and zero outbound customer records,
										security review focuses on a signed container or npm package instead of a new third-party
										subprocessor.
									</Translate>
								</p>
							</div>
							<div className={styles.infosecActions}>
								<button
									type="button"
									className="button button--primary"
									onClick={() => {
										void copyInfoSecBrief()
									}}
								>
									{briefCopied
										? translate({ id: "pricing.infosec.copied", message: "Copied 6-line InfoSec brief ✓" })
										: translate({ id: "pricing.infosec.copyBrief", message: "Copy 6-line InfoSec / Jira brief" })}
								</button>
								<Link className="button button--secondary" to="/guides/security-and-hipaa-procurement">
									<Translate id="pricing.infosec.guideLink">Security &amp; HIPAA procurement guide →</Translate>
								</Link>
							</div>
						</div>
						<div className={styles.infosecGrid}>
							{infoSecProofs().map((proof) => (
								<div key={proof.title} className={styles.infosecCard}>
									<strong>{proof.title}</strong>
									<p>{proof.body}</p>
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
						<Translate id="pricing.checkout.v2.lead">
							Self-service Stripe checkout for Pro and Business with instant offline key delivery, or request a Net-30
							Invoice, W-9, and purchase order for Business.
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
										<Translate id="pricing.table.v2.col.pro">Pro</Translate>
									</th>
									<th scope="col">
										<Translate id="pricing.table.v2.col.business">Business</Translate>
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
							id="pricing.terms.v2.p2"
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
								"The subscription rate stays fixed while active. Under the {commercialAgreementLink}, Pro applies to organizations with fewer than 50 FTE employees and less than $5 million in annual gross revenue (with a 90-day transition window), Business covers organizations of any size for one legal entity with a 1-business-day email response target and no uptime SLA on self-hosted software, and both exclude standalone resale, sublicensing, and commercial training. Training requires a {trainingAgreementLink}."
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
