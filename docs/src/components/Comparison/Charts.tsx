// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Recharts data visualizations for geocoder comparison pages.
 *
 * Plots accuracy, memory, setup time, and latency with competitor bars before Mailwoman.
 */

import clsx from "clsx"
import type { ReactNode } from "react"
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import styles from "./styles.module.css"

const COMPETITOR_COLOR = "var(--ifm-color-emphasis-500)"
const MAILWOMAN_COLOR = "var(--ss-color-selected)"

// ── Accuracy grouped bar chart ───────────────────────────────────────────

export interface AccuracyDatum {
	scenario: string
	competitor: number
	mailwoman: number
}

export interface AccuracyChartProps {
	title: string
	subtitle?: string
	competitorName: string
	data: readonly AccuracyDatum[]
}

/**
 * Grouped horizontal bar chart comparing competitor accuracy against Mailwoman.
 */
export function AccuracyChart({ title, subtitle, competitorName, data }: AccuracyChartProps): ReactNode {
	const chartData = data.map((row) => ({ ...row }))
	const height = Math.max(240, data.length * 64 + 44)

	return (
		<figure className={styles.chartFigure}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>{title}</strong>
				{subtitle != null && <p className={styles.chartSubtitle}>{subtitle}</p>}
			</figcaption>
			<div className={styles.chartLegend} aria-hidden="true">
				<span className={styles.legendItem}>
					<span className={styles.swatchTheirs} />
					{competitorName}
				</span>
				<span className={styles.legendItem}>
					<span className={styles.swatchOurs} />
					Mailwoman
				</span>
			</div>
			<div className={styles.chartPlot} style={{ height }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						layout="vertical"
						accessibilityLayer
						barGap={4}
						barCategoryGap="24%"
						margin={{ top: 8, right: 56, left: 8, bottom: 8 }}
					>
						<CartesianGrid horizontal={false} stroke="var(--ss-color-rule)" />
						<XAxis
							type="number"
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(value) => `${value}%`}
							stroke="currentColor"
							fontSize={12}
						/>
						<YAxis
							type="category"
							dataKey="scenario"
							width={168}
							stroke="currentColor"
							fontSize={13}
							tickLine={false}
						/>
						<Tooltip
							formatter={(value) => `${Math.round(Number(value))}%`}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar
							dataKey="competitor"
							name={competitorName}
							fill={COMPETITOR_COLOR}
							radius={[0, 2, 2, 0]}
							isAnimationActive={false}
						>
							<LabelList
								dataKey="competitor"
								position="right"
								formatter={(value) => `${Math.round(Number(value))}%`}
								fill="currentColor"
								fontSize={12}
							/>
						</Bar>
						<Bar
							dataKey="mailwoman"
							name="Mailwoman"
							fill={MAILWOMAN_COLOR}
							radius={[0, 2, 2, 0]}
							isAnimationActive={false}
						>
							<LabelList
								dataKey="mailwoman"
								position="right"
								formatter={(value) => `${Math.round(Number(value))}%`}
								fill={MAILWOMAN_COLOR}
								fontSize={12}
								fontWeight={700}
							/>
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
		</figure>
	)
}

// ── Single-series comparison bar chart (RAM, setup time, latency) ────────

export interface MetricChartDatum {
	engine: string
	value: number
	label: string
	note?: string
	isMailwoman?: boolean
}

export interface ComparisonBarChartProps {
	title: string
	subtitle?: string
	unit: string
	data: readonly MetricChartDatum[]
	domainMax?: number
}

/**
 * Single-series horizontal Recharts bar chart for memory, setup time, or latency,
 * placing competitors above Mailwoman so the smallest bar lands last as the punchline.
 */
export function ComparisonBarChart({ title, subtitle, unit, data, domainMax }: ComparisonBarChartProps): ReactNode {
	const chartData = data.map((row) => ({ ...row }))
	const maxVal = domainMax ?? Math.max(...data.map((row) => row.value))
	const height = Math.max(150, data.length * 48 + 44)

	return (
		<figure className={styles.chartFigure}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>{title}</strong>
				{subtitle != null && <p className={styles.chartSubtitle}>{subtitle}</p>}
			</figcaption>
			<div className={styles.chartPlot} style={{ height }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						layout="vertical"
						accessibilityLayer
						barCategoryGap="28%"
						margin={{ top: 6, right: 112, left: 8, bottom: 6 }}
					>
						<CartesianGrid horizontal={false} stroke="var(--ss-color-rule)" />
						<XAxis
							type="number"
							domain={[0, maxVal]}
							tickFormatter={(value) => `${value} ${unit}`}
							stroke="currentColor"
							fontSize={12}
						/>
						<YAxis type="category" dataKey="engine" width={128} stroke="currentColor" fontSize={13} tickLine={false} />
						<Tooltip
							formatter={(_value, _name, item) => {
								const payload = item?.payload as MetricChartDatum | undefined

								return payload?.label ?? ""
							}}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar dataKey="value" radius={[0, 2, 2, 0]} isAnimationActive={false}>
							{chartData.map((entry) => (
								<Cell key={entry.engine} fill={entry.isMailwoman ? MAILWOMAN_COLOR : COMPETITOR_COLOR} />
							))}
							<LabelList dataKey="label" position="right" fill="currentColor" fontSize={12} fontWeight={600} />
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
			{data.some((row) => row.note != null) && (
				<dl className={styles.chartNotes}>
					{data.map((row) =>
						row.note != null ? (
							<div key={row.engine} className={styles.chartNoteRow}>
								<dt className={row.isMailwoman ? styles.chartNoteOurs : undefined}>{row.engine}</dt>
								<dd>{row.note}</dd>
							</div>
						) : null
					)}
				</dl>
			)}
		</figure>
	)
}

// ── Hosting & cloud-fit grid ─────────────────────────────────────────────

export interface HostingTierRow {
	environment: string
	specs: string
	nominatim: string
	pelias: string
	photon: string
	mailwoman: string
}

const HOSTING_TIERS: readonly HostingTierRow[] = [
	{
		environment: "Browser tab or Cloudflare Worker",
		specs: "Client-side parsing or edge compute",
		nominatim: "✕",
		pelias: "✕",
		photon: "✕",
		mailwoman: "✓ Fits",
	},
	{
		environment: "Entry VM ($6–$12/mo)",
		specs: "1–2 GB RAM (DigitalOcean Droplet, AWS t3.small)",
		nominatim: "✕",
		pelias: "✕",
		photon: "✕",
		mailwoman: "✓ Full planet",
	},
	{
		environment: "Mid-size VM ($24–$48/mo)",
		specs: "4–8 GB RAM (AWS t3.medium, standard container)",
		nominatim: "✕",
		pelias: "✕",
		photon: "✓ Full planet",
		mailwoman: "✓ Full planet",
	},
	{
		environment: "Dedicated cluster ($500+/mo)",
		specs: "128 GB RAM, 1 TB NVMe (AWS r7i.4xlarge+)",
		nominatim: "✓ Full planet",
		pelias: "✓ Full planet",
		photon: "✓ Full planet",
		mailwoman: "✓ Overkill",
	},
]

export interface HostingFitGridProps {
	/**
	 * Optional single competitor column to compare against Mailwoman.
	 * Omit to show all four engines.
	 */
	competitor?: "nominatim" | "pelias" | "photon"
}

/**
 * Boxless CSS Grid showing which hosting tiers and cloud instances can run a full-planet geocoder.
 */
export function HostingFitGrid({ competitor }: HostingFitGridProps = {}): ReactNode {
	if (competitor != null) {
		const competitorLabel = competitor === "nominatim" ? "Nominatim" : competitor === "pelias" ? "Pelias" : "Photon"

		return (
			<div className={styles.fitGrid} role="table" aria-label={`Where ${competitorLabel} and Mailwoman can run`}>
				<div className={clsx(styles.fitRow, styles.fitHead)} role="row">
					<div className={styles.fitEnvCol} role="columnheader">
						Where you want to run
					</div>
					<div className={styles.fitCell} role="columnheader">
						{competitorLabel}
					</div>
					<div className={clsx(styles.fitCell, styles.fitCellOursHead)} role="columnheader">
						Mailwoman
					</div>
				</div>
				{HOSTING_TIERS.map((tier) => {
					const compVal = tier[competitor]

					return (
						<div key={tier.environment} className={styles.fitRow} role="row">
							<div className={styles.fitEnvCol} role="rowheader">
								<strong>{tier.environment}</strong>
								<span>{tier.specs}</span>
							</div>
							<div className={styles.fitCell} role="cell" data-label={competitorLabel}>
								<span className={compVal.startsWith("✓") ? styles.fitYes : styles.fitNo}>{compVal}</span>
							</div>
							<div className={clsx(styles.fitCell, styles.fitCellOurs)} role="cell" data-label="Mailwoman">
								<span className={styles.fitYesOurs}>{tier.mailwoman}</span>
							</div>
						</div>
					)
				})}
			</div>
		)
	}

	return (
		<div className={styles.fitGridAll} role="table" aria-label="Where each self-hosted geocoder can run">
			<div className={clsx(styles.fitRowAll, styles.fitHead)} role="row">
				<div className={styles.fitEnvCol} role="columnheader">
					Where you want to run
				</div>
				<div className={styles.fitCell} role="columnheader">
					Nominatim
				</div>
				<div className={styles.fitCell} role="columnheader">
					Pelias
				</div>
				<div className={styles.fitCell} role="columnheader">
					Photon
				</div>
				<div className={clsx(styles.fitCell, styles.fitCellOursHead)} role="columnheader">
					Mailwoman
				</div>
			</div>
			{HOSTING_TIERS.map((tier) => (
				<div key={tier.environment} className={styles.fitRowAll} role="row">
					<div className={styles.fitEnvCol} role="rowheader">
						<strong>{tier.environment}</strong>
						<span>{tier.specs}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Nominatim">
						<span className={tier.nominatim.startsWith("✓") ? styles.fitYes : styles.fitNo}>{tier.nominatim}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Pelias">
						<span className={tier.pelias.startsWith("✓") ? styles.fitYes : styles.fitNo}>{tier.pelias}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Photon">
						<span className={tier.photon.startsWith("✓") ? styles.fitYes : styles.fitNo}>{tier.photon}</span>
					</div>
					<div className={clsx(styles.fitCell, styles.fitCellOurs)} role="cell" data-label="Mailwoman">
						<span className={styles.fitYesOurs}>{tier.mailwoman}</span>
					</div>
				</div>
			))}
		</div>
	)
}

// ── Multi-engine accuracy chart for /compare/self-hosted ─────────────────

export interface AllEnginesAccuracyDatum {
	scenario: string
	nominatim: number
	pelias: number
	photon: number
	mailwoman: number
}

const ALL_ENGINES_ACCURACY: readonly AllEnginesAccuracyDatum[] = [
	{ scenario: "National-register streets", nominatim: 62, pelias: 72, photon: 70, mailwoman: 97 },
	{ scenario: "Business name + address", nominatim: 0, pelias: 61, photon: 26, mailwoman: 96 },
	{ scenario: "Apartments & suites", nominatim: 0, pelias: 70, photon: 50, mailwoman: 90 },
	{ scenario: "Non-address junk", nominatim: 60, pelias: 34, photon: 37, mailwoman: 93 },
]

/**
 * Four-engine grouped accuracy chart for the `/compare/self-hosted` overview page.
 */
export function AllSelfHostedAccuracyChart(): ReactNode {
	const chartData = ALL_ENGINES_ACCURACY.map((row) => ({ ...row }))

	return (
		<figure className={styles.chartFigure}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>Real-world address accuracy across all four engines</strong>
				<p className={styles.chartSubtitle}>
					Higher is better. Each engine ran the exact same queries with no country hint.
				</p>
			</figcaption>
			<div className={styles.chartLegend} aria-hidden="true">
				<span className={styles.legendItem}>
					<span className={styles.swatchNom} />
					Nominatim
				</span>
				<span className={styles.legendItem}>
					<span className={styles.swatchPelias} />
					Pelias
				</span>
				<span className={styles.legendItem}>
					<span className={styles.swatchPhoton} />
					Photon
				</span>
				<span className={styles.legendItem}>
					<span className={styles.swatchOurs} />
					Mailwoman
				</span>
			</div>
			<div className={styles.chartPlot} style={{ height: 340 }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						layout="vertical"
						accessibilityLayer
						barGap={2}
						barCategoryGap="20%"
						margin={{ top: 8, right: 44, left: 8, bottom: 8 }}
					>
						<CartesianGrid horizontal={false} stroke="var(--ss-color-rule)" />
						<XAxis
							type="number"
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(value) => `${value}%`}
							stroke="currentColor"
							fontSize={12}
						/>
						<YAxis
							type="category"
							dataKey="scenario"
							width={168}
							stroke="currentColor"
							fontSize={13}
							tickLine={false}
						/>
						<Tooltip
							formatter={(value) => `${Math.round(Number(value))}%`}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar dataKey="nominatim" name="Nominatim" fill="var(--ifm-color-emphasis-400)" isAnimationActive={false} />
						<Bar dataKey="pelias" name="Pelias" fill="var(--ifm-color-emphasis-500)" isAnimationActive={false} />
						<Bar dataKey="photon" name="Photon" fill="var(--ifm-color-emphasis-600)" isAnimationActive={false} />
						<Bar dataKey="mailwoman" name="Mailwoman" fill={MAILWOMAN_COLOR} isAnimationActive={false}>
							<LabelList
								dataKey="mailwoman"
								position="right"
								formatter={(value) => `${Math.round(Number(value))}%`}
								fill={MAILWOMAN_COLOR}
								fontSize={12}
								fontWeight={700}
							/>
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
		</figure>
	)
}
