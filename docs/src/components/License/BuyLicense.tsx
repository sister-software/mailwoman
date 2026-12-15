// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The two Payment Links and the billing portal on `/license`.
 *
 *   Each card shows its price from the same `SHOP_PLANS` entry that the provisioner sends to Stripe.
 */

import Link from "@docusaurus/Link"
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
}

const Plan: React.FC<PlanProps> = ({ href, name, price, basis, note, renewal }) => (
	<a className={styles.plan} href={href}>
		<strong className={styles.planName}>{name}</strong>

		<span className={styles.planPrice}>{price}</span>
		<span className={styles.planBasis}>{basis}</span>

		{note ? <span className={styles.planNote}>{note}</span> : null}

		<span className={styles.planRenewal}>{renewal}</span>

		<span aria-hidden="true" className={styles.planCTA}>
			Purchase {name.toLowerCase()} →
		</span>
	</a>
)

export const BuyLicense: React.FC = () => {
	return (
		<div className={styles.provide}>
			<div className={styles.plans}>
				<Plan
					href={PAYMENT_LINK_MONTHLY}
					name="Monthly"
					price={PRICE_MONTHLY}
					basis="per month, per legal entity"
					renewal="Renews every month; the key follows the paid period plus 14 days."
				/>

				<Plan
					href={PAYMENT_LINK_YEARLY}
					name="Yearly"
					price={PRICE_YEARLY}
					basis="per year, per legal entity"
					note={`Works out to ${PRICE_YEARLY_PER_MONTH} a month.`}
					renewal="Renews every year; one key for the year plus 14 days."
				/>
			</div>
			<p className={styles.fine}>
				Available to companies with fewer than 250 employees and less than $10 million in annual revenue. Checkout asks
				for the licensee's legal name and your acceptance of the <Link to={TERMS_PATH}>commercial agreement</Link>.
				After payment you land on a page that shows your key and a refresh secret, and the same key arrives by email.
				{BILLING_PORTAL_URL ? (
					<>
						{" "}
						Change the card, the plan, or cancel at <a href={BILLING_PORTAL_URL}>the billing portal</a>.
					</>
				) : null}
			</p>
		</div>
	)
}
