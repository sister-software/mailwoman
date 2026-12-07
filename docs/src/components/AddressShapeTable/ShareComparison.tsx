// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { displayPercent } from "./counts.ts"

import styles from "./styles.module.css"

export default function ShareComparison({
	value,
	maximum,
	stage,
	available,
}: {
	value: number | null
	maximum: number
	stage: "training" | "corpus"
	available: boolean
}) {
	return (
		<div className={styles.share}>
			{displayPercent(value, available)}
			<span className={styles.track} aria-hidden="true">
				{value != null && maximum > 0 && (
					<i className={styles[stage]} style={{ width: `${(100 * value) / maximum}%` }} />
				)}
			</span>
		</div>
	)
}
