// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import { PRICE_MONTHLY } from "@mailwoman/license/product/plans"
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
	return (
		<section className={styles.cta}>
			<h2 className={styles.ctaTitle}>{heading}</h2>
			<p className={styles.ctaLead}>{lead}</p>
			<div className={styles.actions}>
				{primaryAction === "schedule" ? (
					<>
						<ScheduleCallButton className="button button--primary" label="Schedule Call" />
						<Link className="button button--secondary" to="/pricing#purchase-a-license">
							Buy commercial license — {PRICE_MONTHLY}/mo
						</Link>
					</>
				) : (
					<>
						<Link className="button button--primary" to="/pricing#purchase-a-license">
							Buy commercial license — {PRICE_MONTHLY}/mo
						</Link>
						<ScheduleCallButton className="button button--secondary" label="Schedule Call" />
					</>
				)}
				<Link className="button button--secondary" to="/docs/start">
					Start free under AGPL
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
