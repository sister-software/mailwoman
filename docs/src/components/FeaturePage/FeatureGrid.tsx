// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import Heading from "@theme/Heading"
import type { ReactNode } from "react"

import styles from "./styles.module.css"

export interface FeatureCatalogItem {
	title: string
	body: string
	to: string
	guideTo?: string
	guideLabel?: string
}

export interface FeatureCatalogGroupProps {
	id?: string
	heading: string
	lead: string
	items: readonly FeatureCatalogItem[]
}

/**
 * Outcome-grouped feature card grid for `/features`.
 *
 * Pairs each workflow overview with its matching implementation guide.
 */
export function FeatureCatalogGroup({ id, heading, lead, items }: FeatureCatalogGroupProps): ReactNode {
	return (
		<section id={id} className={styles.catalogGroup}>
			<Heading as="h2" className={styles.catalogHeading}>
				{heading}
			</Heading>
			<p className={styles.catalogLead}>{lead}</p>
			<div className={styles.catalogGrid}>
				{items.map((item) => (
					<article key={item.to + item.title} className={styles.catalogCard}>
						<div>
							<Link to={item.to} className={styles.catalogCardTitle}>
								{item.title}
							</Link>
							<p className={styles.catalogCardBody}>{item.body}</p>
						</div>
						<div className={styles.catalogCardFooter}>
							<Link to={item.to}>Overview →</Link>
							{item.guideTo != null && <Link to={item.guideTo}>{item.guideLabel ?? "Implementation guide"} →</Link>}
						</div>
					</article>
				))}
			</div>
		</section>
	)
}
