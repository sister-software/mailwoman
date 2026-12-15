// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import clsx from "clsx"
import type { ReactNode } from "react"

import { ScheduleCallButton } from "../ScheduleCall/ScheduleCallButton.tsx"

import styles from "./styles.module.css"

export interface FeatureHeroAction {
	label: string
	to?: string
	kind?: "schedule"
	primary?: boolean
}

export interface FeatureHeroProps {
	eyebrow?: string
	title: string
	lead: string
	actions?: readonly FeatureHeroAction[]
}

/**
 * Framed header banner for dedicated `/features/*` pages with a clear value statement and actions.
 */
export function FeatureHero({ eyebrow, title, lead, actions }: FeatureHeroProps): ReactNode {
	return (
		<section className={styles.hero}>
			{eyebrow != null && <p className={styles.eyebrow}>{eyebrow}</p>}
			<h1 className={styles.title}>{title}</h1>
			<p className={styles.lead}>{lead}</p>
			{actions?.length ? (
				<div className={styles.actions}>
					{actions.map((action) =>
						action.kind === "schedule" ? (
							<ScheduleCallButton
								key={action.label}
								label={action.label}
								className={clsx("button", action.primary ? "button--primary" : "button--secondary")}
							/>
						) : (
							<Link
								key={(action.to ?? "") + action.label}
								to={action.to ?? "/"}
								className={clsx("button", action.primary ? "button--primary" : "button--secondary")}
							>
								{action.label}
							</Link>
						)
					)}
				</div>
			) : null}
		</section>
	)
}
