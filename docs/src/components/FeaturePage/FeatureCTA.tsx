// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Translate, { translate } from "@docusaurus/Translate"
import { PRICE_PRO_MONTHLY } from "@mailwoman/license/product/plans"
import type { ReactNode } from "react"

import { ScheduleCallButton } from "../ScheduleCall/ScheduleCallButton.tsx"

import styles from "./styles.module.css"

export interface FeatureCTAProps {
	heading: string
	lead: string
	primaryAction?: "buy" | "schedule"
	links?: readonly { label: string; to: string }[]
}

/**
 * Renders the bottom conversion panel for `/features/*` pages with purchase, call, and AGPL links.
 */
export function FeatureCTA({ heading, lead, primaryAction = "buy", links }: FeatureCTAProps): ReactNode {
	const scheduleLabel = translate({ id: "featureCta.scheduleCall", message: "Schedule Call" })

	return (
		<section className={styles.cta}>
			<h2 className={styles.ctaTitle}>{heading}</h2>
			<p className={styles.ctaLead}>{lead}</p>
			<div className={styles.actions}>
				{primaryAction === "schedule" ? (
					<>
						<ScheduleCallButton className="button button--primary" label={scheduleLabel} />
						<Link className="button button--secondary" to="/pricing#purchase-a-license">
							<Translate id="featureCta.v2.buyLicense" values={{ price: PRICE_PRO_MONTHLY }}>
								{"Buy commercial license — from {price}/mo"}
							</Translate>
						</Link>
					</>
				) : (
					<>
						<Link className="button button--primary" to="/pricing#purchase-a-license">
							<Translate id="featureCta.v2.buyLicense" values={{ price: PRICE_PRO_MONTHLY }}>
								{"Buy commercial license — from {price}/mo"}
							</Translate>
						</Link>
						<ScheduleCallButton className="button button--secondary" label={scheduleLabel} />
					</>
				)}
				<Link className="button button--secondary" to="/start">
					<Translate id="featureCta.startFree">Start free under AGPL</Translate>
				</Link>
			</div>
			{links?.length ? (
				<ul className={styles.ctaLinks}>
					{links.map((link) => (
						<li key={link.to}>
							<Link to={link.to}>{link.label}</Link>
						</li>
					))}
				</ul>
			) : null}
		</section>
	)
}
