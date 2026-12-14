// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import clsx from "clsx"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

export interface FeatureHeroStat {
	label: string
	value: string
	detail: string
}

export interface FeatureHeroAction {
	label: string
	to: string
	primary?: boolean
}

export interface FeatureHeroProps {
	eyebrow: string
	title: string
	lead: string
	stats?: readonly FeatureHeroStat[]
	actions?: readonly FeatureHeroAction[]
}

/**
 * Framed header banner for dedicated `/features/*` pages with concrete metrics and actions.
 */
export function FeatureHero({ eyebrow, title, lead, stats, actions }: FeatureHeroProps): ReactNode {
	return (
		<section className={styles.hero}>
			<div className={styles.breadcrumb}>
				<Link to="/features">Features</Link>
				<span aria-hidden="true">/</span>
				<span className={styles.eyebrow}>{eyebrow}</span>
			</div>
			<h1 className={styles.title}>{title}</h1>
			<p className={styles.lead}>{lead}</p>
			{actions?.length ? (
				<div className={styles.actions}>
					{actions.map((action) => (
						<Link
							key={action.to + action.label}
							to={action.to}
							className={clsx("button", action.primary ? "button--primary" : "button--secondary", styles.actionButton)}
						>
							{action.label}
						</Link>
					))}
				</div>
			) : null}
			{stats?.length ? (
				<div className={styles.stats}>
					{stats.map((stat) => (
						<div key={stat.label} className={styles.statCard}>
							<span className={styles.statLabel}>{stat.label}</span>
							<strong className={styles.statValue}>{stat.value}</strong>
							<span className={styles.statDetail}>{stat.detail}</span>
						</div>
					))}
				</div>
			) : null}
		</section>
	)
}
