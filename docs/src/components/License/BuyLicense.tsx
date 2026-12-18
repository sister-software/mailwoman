// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The two Payment Links and the billing portal on `/license`.
 *
 *   Each card shows its price from the same `SHOP_PLANS` entry that the provisioner sends to Stripe.
 */

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import {
	BILLING_PORTAL_URL,
	PAYMENT_LINK_MONTHLY,
	PAYMENT_LINK_YEARLY,
} from "@mailwoman/license-worker/client/constants"
import { TERMS_PATH } from "@mailwoman/license/product/agreement"
import { PRICE_MONTHLY, PRICE_YEARLY, PRICE_YEARLY_PER_MONTH } from "@mailwoman/license/product/plans"
import type React from "react"

import styles from "./styles.module.css"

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
	return (
		<div className={styles.provide}>
			<div className={styles.plans}>
				<Plan
					href={PAYMENT_LINK_MONTHLY}
					name={translate({ id: "buyLicense.monthly.name", message: "Monthly" })}
					price={PRICE_MONTHLY}
					basis={translate({ id: "buyLicense.monthly.basis", message: "per month, per legal entity" })}
					renewal={translate({
						id: "buyLicense.monthly.renewal",
						message: "Renews every month; the key follows the paid period plus 14 days.",
					})}
					cta={translate({ id: "buyLicense.monthly.cta", message: "Purchase monthly →" })}
				/>

				<Plan
					href={PAYMENT_LINK_YEARLY}
					name={translate({ id: "buyLicense.yearly.name", message: "Yearly" })}
					price={PRICE_YEARLY}
					basis={translate({ id: "buyLicense.yearly.basis", message: "per year, per legal entity" })}
					note={translate(
						{ id: "buyLicense.yearly.note", message: "Works out to {rate} a month." },
						{ rate: PRICE_YEARLY_PER_MONTH }
					)}
					renewal={translate({
						id: "buyLicense.yearly.renewal",
						message: "Renews every year; one key for the year plus 14 days.",
					})}
					cta={translate({ id: "buyLicense.yearly.cta", message: "Purchase yearly →" })}
				/>
			</div>
			<p className={styles.fine}>
				<Translate
					id="buyLicense.fine"
					values={{
						agreementLink: (
							<Link to={TERMS_PATH}>
								<Translate id="buyLicense.agreementLink">commercial agreement</Translate>
							</Link>
						),
					}}
				>
					{
						"Available to companies with fewer than 250 employees and less than $10 million in annual revenue. Checkout asks for the licensee's legal name and your acceptance of the {agreementLink}. After payment you land on a page that shows your key and a refresh secret, and the same key arrives by email."
					}
				</Translate>
				{BILLING_PORTAL_URL ? (
					<>
						{" "}
						<Translate
							id="buyLicense.billingPortal"
							values={{
								portalLink: (
									<a href={BILLING_PORTAL_URL}>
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
