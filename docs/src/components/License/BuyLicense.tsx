// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Self-service checkout cards (`Pro` and `Business`), invoice request, and tier portals.
 *
 * Every printed price comes from `ACTIVE_SHOP_PLANS` in `@mailwoman/license/product/plans`.
 */

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import {
	BILLING_PORTAL_URL_BUSINESS,
	BILLING_PORTAL_URL_PRO,
	PAYMENT_LINK_BUSINESS_MONTHLY,
	PAYMENT_LINK_BUSINESS_YEARLY,
	PAYMENT_LINK_PRO_MONTHLY,
	PAYMENT_LINK_PRO_YEARLY,
} from "@mailwoman/license-worker/client/constants"
import { TERMS_PATH } from "@mailwoman/license/product/agreement"
import {
	PRICE_BUSINESS_MONTHLY,
	PRICE_BUSINESS_YEARLY,
	PRICE_BUSINESS_YEARLY_PER_MONTH,
	PRICE_PRO_MONTHLY,
	PRICE_PRO_YEARLY,
	PRICE_PRO_YEARLY_PER_MONTH,
} from "@mailwoman/license/product/plans"
import type React from "react"

import styles from "./styles.module.css"

const INVOICE_MAILTO =
	"mailto:hello@sister.software?subject=Mailwoman%20Business%20Net-30%20Invoice%20%2F%20W-9%20%2F%20PO"

function checkoutHref(paymentLink: string, subject: string): string {
	return paymentLink || `mailto:hello@sister.software?subject=${encodeURIComponent(subject)}`
}

interface PlanProps {
	href: string
	name: string
	price: string
	/**
	 * The billing basis under the price — "per month, per legal entity".
	 *
	 * Short enough to read as a unit rather than a claim.
	 */
	basis: string
	/**
	 * The effective-rate line, when the plan has an effective rate to state.
	 */
	note?: string
	renewal: string
	cta: string
}

const Plan: React.FC<PlanProps> = ({ href, name, price, basis, note, renewal, cta }) => (
	<a className={styles.plan} href={href}>
		<strong className={styles.planName}>{name}</strong>

		<span className={styles.planPrice}>{price}</span>
		<span className={styles.planBasis}>{basis}</span>

		{note ? <span className={styles.planNote}>{note}</span> : null}

		<span className={styles.planRenewal}>{renewal}</span>

		<span aria-hidden="true" className={styles.planCTA}>
			{cta}
		</span>
	</a>
)

export const BuyLicense: React.FC = () => {
	const hasDistinctPortals =
		Boolean(BILLING_PORTAL_URL_PRO) &&
		Boolean(BILLING_PORTAL_URL_BUSINESS) &&
		BILLING_PORTAL_URL_PRO !== BILLING_PORTAL_URL_BUSINESS

	return (
		<div className={styles.provide}>
			<div className={styles.tierGroup}>
				<div className={styles.tierHeader}>
					<h3 className={styles.tierHeading}>
						<Translate id="buyLicense.v2.pro.heading">Pro</Translate>
					</h3>
					<p className={styles.tierSubtitle}>
						<Translate id="buyLicense.v2.pro.subtitle">
							Fewer than 50 FTE employees and less than $5 million in annual revenue. Best-effort public issue tracker
							support.
						</Translate>
					</p>
				</div>
				<div className={styles.plans}>
					<Plan
						href={checkoutHref(PAYMENT_LINK_PRO_MONTHLY, "Mailwoman Pro monthly checkout")}
						name={translate({ id: "buyLicense.v2.proMonthly.name", message: "Pro Monthly" })}
						price={PRICE_PRO_MONTHLY}
						basis={translate({ id: "buyLicense.monthly.basis", message: "per month, per legal entity" })}
						renewal={translate({
							id: "buyLicense.monthly.renewal",
							message: "Renews every month; the key follows the paid period plus 14 days.",
						})}
						cta={translate({ id: "buyLicense.v2.proMonthly.cta", message: "Purchase Pro monthly →" })}
					/>

					<Plan
						href={checkoutHref(PAYMENT_LINK_PRO_YEARLY, "Mailwoman Pro yearly checkout")}
						name={translate({ id: "buyLicense.v2.proYearly.name", message: "Pro Yearly" })}
						price={PRICE_PRO_YEARLY}
						basis={translate({ id: "buyLicense.yearly.basis", message: "per year, per legal entity" })}
						note={translate(
							{ id: "buyLicense.yearly.note", message: "Works out to {rate} a month." },
							{ rate: PRICE_PRO_YEARLY_PER_MONTH }
						)}
						renewal={translate({
							id: "buyLicense.yearly.renewal",
							message: "Renews every year; one key for the year plus 14 days.",
						})}
						cta={translate({ id: "buyLicense.v2.proYearly.cta", message: "Purchase Pro yearly →" })}
					/>
				</div>
			</div>

			<div className={styles.tierGroup}>
				<div className={styles.tierHeader}>
					<h3 className={styles.tierHeading}>
						<Translate id="buyLicense.v2.business.heading">Business</Translate>
					</h3>
					<p className={styles.tierSubtitle}>
						<Translate id="buyLicense.v2.business.subtitle">
							Unlimited employees and annual revenue for one legal entity. Named engineering contacts with a
							1-business-day email response target.
						</Translate>
					</p>
				</div>
				<div className={styles.plans}>
					<Plan
						href={checkoutHref(PAYMENT_LINK_BUSINESS_MONTHLY, "Mailwoman Business monthly checkout")}
						name={translate({ id: "buyLicense.v2.businessMonthly.name", message: "Business Monthly" })}
						price={PRICE_BUSINESS_MONTHLY}
						basis={translate({ id: "buyLicense.monthly.basis", message: "per month, per legal entity" })}
						renewal={translate({
							id: "buyLicense.monthly.renewal",
							message: "Renews every month; the key follows the paid period plus 14 days.",
						})}
						cta={translate({ id: "buyLicense.v2.businessMonthly.cta", message: "Purchase Business monthly →" })}
					/>

					<Plan
						href={checkoutHref(PAYMENT_LINK_BUSINESS_YEARLY, "Mailwoman Business yearly checkout")}
						name={translate({ id: "buyLicense.v2.businessYearly.name", message: "Business Yearly" })}
						price={PRICE_BUSINESS_YEARLY}
						basis={translate({ id: "buyLicense.yearly.basis", message: "per year, per legal entity" })}
						note={translate(
							{ id: "buyLicense.yearly.note", message: "Works out to {rate} a month." },
							{ rate: PRICE_BUSINESS_YEARLY_PER_MONTH }
						)}
						renewal={translate({
							id: "buyLicense.yearly.renewal",
							message: "Renews every year; one key for the year plus 14 days.",
						})}
						cta={translate({ id: "buyLicense.v2.businessYearly.cta", message: "Purchase Business yearly →" })}
					/>

					<a className={styles.plan} href={INVOICE_MAILTO}>
						<strong className={styles.planName}>
							<Translate id="buyLicense.v2.invoice.name">Invoice / W-9 / PO</Translate>
						</strong>
						<span className={styles.planPrice}>{PRICE_BUSINESS_YEARLY}</span>
						<span className={styles.planBasis}>
							<Translate id="buyLicense.v2.invoice.basis">Net-30 invoice or purchase order</Translate>
						</span>
						<span className={styles.planRenewal}>
							<Translate id="buyLicense.v2.invoice.renewal">
								Pay by ACH or wire on an annual invoice with our signed W-9 and Nirrius LLC vendor details.
							</Translate>
						</span>
						<span aria-hidden="true" className={styles.planCTA}>
							<Translate id="buyLicense.v2.invoice.cta">Request Net-30 Invoice / W-9 / PO →</Translate>
						</span>
					</a>
				</div>
			</div>

			<p className={styles.fine}>
				<Translate
					id="buyLicense.v2.fine"
					values={{
						agreementLink: (
							<Link to={TERMS_PATH}>
								<Translate id="buyLicense.agreementLink">commercial agreement</Translate>
							</Link>
						),
					}}
				>
					{
						"Checkout collects the licensee's legal name, optional VAT/tax ID, an optional PO or cost-center reference for expense reports, and your acceptance of the {agreementLink}. After payment you land on a page with your key and refresh secret, and the same key arrives by email with a Stripe PDF receipt."
					}
				</Translate>
				{hasDistinctPortals ? (
					<>
						{" "}
						<Translate
							id="buyLicense.v2.portals"
							values={{
								proPortalLink: (
									<a href={BILLING_PORTAL_URL_PRO}>
										<Translate id="buyLicense.v2.proPortalLink">Pro billing portal</Translate>
									</a>
								),
								businessPortalLink: (
									<a href={BILLING_PORTAL_URL_BUSINESS}>
										<Translate id="buyLicense.v2.businessPortalLink">Business billing portal</Translate>
									</a>
								),
							}}
						>
							{"Manage your card, billing interval, or cancellation in the {proPortalLink} or {businessPortalLink}."}
						</Translate>
					</>
				) : BILLING_PORTAL_URL_PRO ? (
					<>
						{" "}
						<Translate
							id="buyLicense.billingPortal"
							values={{
								portalLink: (
									<a href={BILLING_PORTAL_URL_PRO}>
										<Translate id="buyLicense.portalLink">the billing portal</Translate>
									</a>
								),
							}}
						>
							{"Change the card, the plan, or cancel at {portalLink}."}
						</Translate>
					</>
				) : null}
			</p>
		</div>
	)
}
