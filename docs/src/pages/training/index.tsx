// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The training metrics page uses a full-page layout with the TrainingCharts dashboard.
 *
 *   It mirrors the demo page pattern: a Layout header and a BrowserOnly boundary.
 *   It also has a build-commit footer.
 */

import BrowserOnly from "@docusaurus/BrowserOnly"
import Translate, { translate } from "@docusaurus/Translate"
import Layout from "@theme/Layout"
import React from "react"

import { TrainingCharts } from "../../components/TrainingCharts/TrainingCharts.tsx"
import { useSiteConfig } from "../../hooks/site.ts"

import styles from "./styles.module.css"

const TrainingPage: React.FC = () => {
	const { buildCommit, buildTimeDisplay } = useSiteConfig()

	return (
		<Layout
			title={translate({ id: "training.title", message: "Training" })}
			description={translate({
				id: "training.description",
				message: "Interactive training metrics dashboard for the Mailwoman neural address parser.",
			})}
		>
			<main className={styles.trainingRoot}>
				<header className={styles.header}>
					<h1>
						<Translate id="training.heading">Training metrics</Translate>
					</h1>
					<p>
						<Translate id="training.lead">
							Live training loss, validation F1, and per-component metrics pulled from the Trackio API. Select runs and
							metrics to compare training progress.
						</Translate>
					</p>
				</header>
				<BrowserOnly
					fallback={
						<p>
							<Translate id="training.loading">Loading training charts…</Translate>
						</p>
					}
				>
					{() => <TrainingCharts />}
				</BrowserOnly>
				<footer className={styles.buildFooter}>
					<Translate id="training.buildFooter" values={{ commit: buildCommit, time: buildTimeDisplay }}>
						{"Build {commit} · {time}"}
					</Translate>
				</footer>
			</main>
		</Layout>
	)
}

export default TrainingPage
