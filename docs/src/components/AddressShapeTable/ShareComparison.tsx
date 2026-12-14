// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { displayPercent } from "./counts.ts"

import styles from "./styles.module.css"

export default function ShareComparison({
	value,
	maximum,
	stage,
	available,
	revealed = true,
}: {
	value: number | null
	maximum: number
	stage: "training" | "corpus"
	available: boolean
	revealed?: boolean
}) {
	const width = revealed && value != null && maximum > 0 ? `${Math.max(2, (100 * value) / maximum)}%` : "0%"

	return (
		<div className={styles.share}>
			<span className={styles.shareValue}>{displayPercent(value, available)}</span>
			<span className={styles.track} aria-hidden="true">
				{value != null && maximum > 0 && <i className={styles[stage]} style={{ width }} />}
			</span>
		</div>
	)
}
