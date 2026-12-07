// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import Link from "@docusaurus/Link"
import type { ReactNode } from "react"

import styles from "../../pages/marketing.module.css"

/**
 * Links the benchmark records to their scoring methods and coverage limits.
 */
export function EvidenceIntro(): ReactNode {
	return (
		<header className={styles.intro}>
			<h1>Benchmark results</h1>
			<p>
				The <Link to="#dated-artifacts">benchmark records</Link> identify each model, address sample, and data source.
				Use the <Link to="#read-the-metrics-at-their-measured-scope">metric definitions</Link> to interpret a result.
			</p>
			<ul>
				<li>
					<Link to="/evidence/comparisons">Geocoder comparisons</Link>
				</li>
				<li>
					<Link to="/product/limits-and-status">Coverage and limits</Link>
				</li>
				<li>
					<Link to="/docs/explanation/data-and-model-quality">Model evaluation methods</Link>
				</li>
			</ul>
		</header>
	)
}
