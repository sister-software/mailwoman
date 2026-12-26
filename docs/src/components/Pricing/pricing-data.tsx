// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Content builders, TCO calculations, InfoSec brief, and FAQ entries for the pricing page.
 */

import Translate, { translate } from "@docusaurus/Translate"
import { PRICE_BUSINESS_MONTHLY, PRICE_PRO_MONTHLY, shopPlan } from "@mailwoman/license/product/plans"
import type { ReactNode } from "react"

import { SINGLE_NODE_COMPUTE_HIGH_USD, SINGLE_NODE_COMPUTE_LOW_USD } from "../DeploymentCalculator/model.ts"

export interface TierLink {
	label: string
	to: string
}

/**
 * Six-line security and procurement summary copied from `/pricing`'s InfoSec proof strip.
 */
export const INFOSEC_BRIEF = [
	"Tool: Mailwoman (self-hosted address parsing, validation & geocoding by Nirrius LLC / Sister Software)",
	"Data flow: Runs inside our VPC/container/browser with --network none; zero PII egress and no third-party subprocessor (HHS non-BA boundary).",
	"Licensing: Dual-licensed AGPL-3.0-only or commercial (Pro $25/mo under 50 FTE & $5M revenue; Business $450/mo unlimited size, card or Net-30 PO).",
	"Runtime keys: Offline Ed25519 signature verification; zero phone-home telemetry and no runtime kill-switch.",
	"Supply chain & standards: OGC API Features 1.0 CITE 165/165, Cosign OIDC, SLSA mode=max, CycloneDX 1.5 data SBOM, Lean 4 verified releases.",
	"Data policy: MAILWOMAN_DATA_POLICY=strict excludes ODbL/CC-BY-SA datasets, running on 26 permissive national registers plus our own tables.",
].join("\n")

const PRO_MONTHLY_USD = shopPlan("pro-monthly-v1").unitAmount / 100
const BUSINESS_MONTHLY_USD = shopPlan("business-monthly-v1").unitAmount / 100

export function enterpriseGuides(): readonly (TierLink & { summary: string })[] {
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

export function selfHostedTCO(): readonly {
	stack: string
	license: string
	compute: string
	total: string
	note: string
	highlight?: boolean
}[] {
	const proLow = PRO_MONTHLY_USD + SINGLE_NODE_COMPUTE_LOW_USD
	const proHigh = PRO_MONTHLY_USD + SINGLE_NODE_COMPUTE_HIGH_USD
	const businessLow = BUSINESS_MONTHLY_USD + SINGLE_NODE_COMPUTE_LOW_USD
	const businessHigh = BUSINESS_MONTHLY_USD + SINGLE_NODE_COMPUTE_HIGH_USD

	return [
		{
			stack: translate({ id: "pricing.tco.v2.diy.stack", message: "DIY Open Source (Nominatim / Pelias)" }),
			license: translate({ id: "pricing.tco.v2.diy.license", message: "$0 (open source + ODbL)" }),
			compute: translate({ id: "pricing.tco.v2.diy.compute", message: "~$500–$1,000+/mo (75–128 GB RAM)" }),
			total: "~$500–$1,000+/mo",
			note: translate({
				id: "pricing.tco.v2.diy.note",
				message:
					"1 TB+ NVMe, multi-day imports, 0%–26% business-name accuracy, 96.7% missing OSM US bridge clearances, and ODbL share-alike.",
			}),
		},
		{
			stack: translate({ id: "pricing.tco.v2.mailwoman.stack", message: "Mailwoman (self-hosted)" }),
			license: translate(
				{ id: "pricing.tco.v2.mailwoman.license", message: "Pro {pro}/mo · Business {business}/mo · AGPL $0" },
				{ pro: PRICE_PRO_MONTHLY, business: PRICE_BUSINESS_MONTHLY }
			),
			compute: translate({
				id: "pricing.tco.v2.mailwoman.compute",
				message: "~$5–$30/mo single-node ($65–$80/mo Multi-AZ HA)",
			}),
			total: `~$${proLow}–$${proHigh}/mo (Pro) · ~$${businessLow}–$${businessHigh}/mo (Business)`,
			note: translate({
				id: "pricing.tco.v2.mailwoman.note",
				message:
					"Under 1 GB RAM (5.2 MiB WASM or 463 MiB Node parse-only; ~6.3 GB SSD geocoder+reverse), 97% business-name accuracy, zero-ODbL default, permanent storage.",
			}),
			highlight: true,
		},
		{
			stack: translate({ id: "pricing.tco.v2.hosted.stack", message: "Hyperscaler APIs (1M stored lookups)" }),
			license: "$4,000–$12,155/mo",
			compute: "$0",
			total: "$4,000–$12,155/mo",
			note: translate({
				id: "pricing.tco.v2.hosted.note",
				message:
					"6.7×–8× storage surcharge (Amazon Stored, Mapbox Permanent), 30-day cache/delete clauses (Google, Smarty, HERE), and off-VPC PII egress.",
			}),
		},
	]
}

export function boundaryRows(): readonly (readonly [string, string, string])[] {
	return [
		[
			translate({
				id: "pricing.boundary.r1.use",
				message: "Internal evaluation, local prototypes, or internal back-office batch jobs",
			}),
			translate({ id: "pricing.boundary.r1.branch", message: "AGPL-3.0-only ($0)" }),
			translate({
				id: "pricing.boundary.r1.note",
				message:
					"Internal use does not expose a network service to external users under AGPL section 13. Use mailwoman license evaluate for a free 30-day key covering every licensed dataset.",
			}),
		],
		[
			translate({
				id: "pricing.boundary.r2.use",
				message: "Sidecar HTTP server behind an external-facing proprietary application",
			}),
			translate({ id: "pricing.boundary.r2.branch", message: "Pro or Business (or AGPL source offer)" }),
			translate({
				id: "pricing.boundary.r2.note",
				message:
					"Commercial licensing removes the AGPL section 13 network source-offer obligation for covered Mailwoman code and models without opening your application.",
			}),
		],
		[
			translate({
				id: "pricing.boundary.r3.use",
				message: "In-process npm/Rust library, browser WASM bundle, or proprietary SaaS",
			}),
			translate({ id: "pricing.boundary.r3.branch", message: "Pro or Business (Enterprise for OEM / mwt1)" }),
			translate({
				id: "pricing.boundary.r3.note",
				message:
					"Covers proprietary embedding across one legal entity; Enterprise adds standalone OEM/ISV redistribution and the mwt1 commercial training stack.",
			}),
		],
	]
}

export function infoSecProofs(): readonly { title: string; body: string }[] {
	return [
		{
			title: translate({ id: "pricing.infosec.p1.title", message: "Zero PII egress (--network none)" }),
			body: translate({
				id: "pricing.infosec.p1.body",
				message:
					"Runs inside your VPC, container, or browser tab with no outbound lookup traffic, establishing a clear HHS non-Business-Associate boundary for HIPAA workloads.",
			}),
		},
		{
			title: translate({ id: "pricing.infosec.p2.title", message: "Offline Ed25519 keys, zero kill-switch" }),
			body: translate({
				id: "pricing.infosec.p2.body",
				message:
					"Keys verify locally against bundled public keys with no runtime phone-home telemetry and no remote shutoff that could interrupt production.",
			}),
		},
		{
			title: translate({ id: "pricing.infosec.p3.title", message: "OGC API Features 1.0 CITE (165/165)" }),
			body: translate({
				id: "pricing.infosec.p3.body",
				message:
					"Verified against all 165 OGC CITE conformance tests alongside drop-in Nominatim, Photon, and libpostal HTTP adapters.",
			}),
		},
		{
			title: translate({ id: "pricing.infosec.p4.title", message: "Signed supply chain & CycloneDX 1.5 SBOM" }),
			body: translate({
				id: "pricing.infosec.p4.body",
				message:
					"Every release ships Cosign OIDC signatures, SLSA mode=max provenance, and a machine-readable CycloneDX 1.5 data SBOM via mailwoman data bom.",
			}),
		},
		{
			title: translate({ id: "pricing.infosec.p5.title", message: "Lean 4 release verification" }),
			body: translate({
				id: "pricing.infosec.p5.body",
				message:
					"Model promotions pass formally verified release requirements over 20,574 unseen evaluation rows with signed provenance records.",
			}),
		},
		{
			title: translate({ id: "pricing.infosec.p6.title", message: "No security tax" }),
			body: translate({
				id: "pricing.infosec.p6.body",
				message:
					"VPC-local execution, air-gapped bundles, offline keys, and MAILWOMAN_DATA_POLICY=strict zero-ODbL enforcement are included on Pro, Business, and AGPL—never restricted to Enterprise.",
			}),
		},
	]
}

export function pricingFAQ(): readonly { question: string; answer: ReactNode }[] {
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
				id: "pricing.faq.receipt.q",
				message: "Do Pro and Business checkouts issue expense-ready PDF receipts?",
			}),
			answer: (
				<Translate id="pricing.faq.receipt.a">
					Yes. Stripe checkout collects your company's legal name, an optional VAT or tax ID, and an optional PO or
					cost-center reference, then emails an itemized PDF receipt immediately after payment for Brex, Ramp,
					Expensify, or Deel reimbursement.
				</Translate>
			),
		},
		{
			question: translate({
				id: "pricing.faq.graduate.q",
				message: "Can we start on Pro with a corporate card and move to Business or a PO without downtime?",
			}),
			answer: (
				<Translate id="pricing.faq.graduate.a">
					Yes. Keys verify offline with no runtime kill-switch, so moving from Pro to Business—or switching from a card
					subscription to a Net-30 Invoice / PO—requires only updating the MAILWOMAN_LICENSE_KEY value with zero service
					interruption. Pro also includes a 90-day transition window if your organization crosses 50 FTE employees or $5
					million in annual revenue.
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

export function includedRows(): readonly (readonly [string, string, string, string, string])[] {
	const included = translate({ id: "pricing.table.included", message: "Included" })
	const byAgreement = translate({ id: "pricing.table.byAgreement", message: "By agreement" })

	return [
		[
			translate({ id: "pricing.table.v2.row.eligibility", message: "Organization eligibility" }),
			translate({ id: "pricing.table.v2.row.eligibility.oss", message: "Any (AGPL terms)" }),
			translate({ id: "pricing.table.v2.row.eligibility.pro", message: "Fewer than 50 FTE and under $5M revenue" }),
			translate({ id: "pricing.table.v2.row.eligibility.biz", message: "Unlimited employees and revenue" }),
			translate({ id: "pricing.table.v2.row.eligibility.ent", message: "Unlimited (custom legal terms)" }),
		],
		[
			translate({ id: "pricing.table.row.overlays", message: "Country overlays and additional atlas data" }),
			translate({ id: "pricing.table.row.overlays.oss", message: "Available after declaring eligible use" }),
			included,
			included,
			included,
		],
		[
			translate({ id: "pricing.table.row.proprietary", message: "Proprietary terms for covered code and models" }),
			"—",
			"✓",
			"✓",
			"✓",
		],
		[
			translate({ id: "pricing.table.v2.row.payment", message: "Billing & procurement" }),
			"—",
			translate({ id: "pricing.table.v2.row.payment.pro", message: "Stripe card (expense-ready PDF)" }),
			translate({ id: "pricing.table.v2.row.payment.biz", message: "Stripe card or Net-30 Invoice / W-9 / PO" }),
			translate({ id: "pricing.table.v2.row.payment.ent", message: "Annual order form & invoice" }),
		],
		[
			translate({ id: "pricing.table.row.support", message: "Support" }),
			translate({ id: "pricing.table.row.support.oss", message: "Public tracker" }),
			translate({ id: "pricing.table.v2.row.support.pro", message: "Public tracker (best-effort)" }),
			translate({ id: "pricing.table.v2.row.support.biz", message: "Named contacts · 1-business-day email" }),
			translate({ id: "pricing.table.row.support.ent", message: "Named contacts and agreed response times" }),
		],
		[
			translate({ id: "pricing.table.row.redistribution", message: "Standalone OEM / ISV redistribution" }),
			translate({ id: "pricing.table.row.redistribution.oss", message: "Under the AGPL" }),
			translate({ id: "pricing.table.row.redistribution.comm", message: "Not included" }),
			translate({ id: "pricing.table.row.redistribution.comm", message: "Not included" }),
			byAgreement,
		],
		[
			translate({ id: "pricing.table.row.custom", message: "Commercial custom training (mwt1) & acceptance floors" }),
			"—",
			"—",
			"—",
			byAgreement,
		],
	]
}
