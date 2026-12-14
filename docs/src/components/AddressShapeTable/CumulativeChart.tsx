// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { type cumulativeShares, displayPercent } from "./counts.ts"

import styles from "./styles.module.css"

export default function CumulativeChart({
	points,
	place,
	hasCorpus,
}: {
	points: ReturnType<typeof cumulativeShares>
	place: string
	hasCorpus: boolean
}) {
	if (!points.length)
		return <p>No training shapes were recorded for {place}. Available corpus rows are listed below.</p>

	const end = points.at(-1)!
	const showCorpus = points.some((point) => point.corpus != null)

	return (
		<figure className={styles.figure}>
			<figcaption>
				<strong>Cumulative share by training rank · {place}</strong>
				<p>
					The first {end.rank} shapes account for {displayPercent(end.training)} of training presentations
					{showCorpus ? ` and ${displayPercent(end.corpus)} of corpus train rows` : ""}. Table filters and sorting do
					not change these ranks.
				</p>
			</figcaption>
			<div className={styles.legend}>
				<span>
					<i className={styles.trainingKey} />
					Training
				</span>
				{showCorpus && (
					<span>
						<i className={styles.corpusKey} />
						Corpus
					</span>
				)}
			</div>
			<div className={styles.plot}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<LineChart
						data={points}
						accessibilityLayer
						title={`Cumulative share by training rank for ${place}`}
						margin={{ top: 10, left: 0, right: 12, bottom: 18 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="rank"
							interval="preserveStartEnd"
							minTickGap={20}
							stroke="currentColor"
							label={{ value: "Training rank", position: "insideBottom", offset: -12, fill: "currentColor" }}
						/>
						<YAxis
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(n) => `${n}%`}
							width={48}
							stroke="currentColor"
						/>
						<Tooltip
							itemSorter={(entry) => (entry.dataKey === "training" ? 0 : 1)}
							formatter={(value) => displayPercent(Number(value))}
							labelFormatter={(rank) => `Rank ${rank}`}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								borderRadius: "6px",
								color: "var(--ss-color-content)",
							}}
						/>
						<Line
							type="linear"
							dataKey="training"
							name="Training"
							stroke="var(--mw-chart-training)"
							strokeWidth={3}
							dot={points.length === 1}
							isAnimationActive={false}
						/>
						{showCorpus && (
							<Line
								type="linear"
								dataKey="corpus"
								name="Corpus"
								stroke="var(--mw-chart-corpus)"
								strokeWidth={3}
								strokeDasharray="6 4"
								dot={points.length === 1}
								isAnimationActive={false}
							/>
						)}
					</LineChart>
				</ResponsiveContainer>
			</div>
			<details>
				<summary>Cumulative values by rank</summary>
				<table>
					<caption>Cumulative shares for the same training-ranked shapes in {place}</caption>
					<thead>
						<tr>
							<th scope="col">Rank</th>
							<th scope="col">Training</th>
							<th scope="col">Corpus</th>
						</tr>
					</thead>
					<tbody>
						{points.map((point) => (
							<tr key={point.rank}>
								<th scope="row">{point.rank}</th>
								<td>{displayPercent(point.training)}</td>
								<td>{displayPercent(point.corpus, hasCorpus)}</td>
							</tr>
						))}
					</tbody>
				</table>
			</details>
		</figure>
	)
}
