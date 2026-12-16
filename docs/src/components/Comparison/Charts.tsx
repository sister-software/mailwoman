// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Recharts vertical column charts for geocoder comparison pages.
 */

import clsx from "clsx"
import { useMemo, type ReactNode } from "react"
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts"

import { useAnimateOnceInView } from "../../hooks/in-view.ts"

import styles from "./styles.module.css"

const COMPETITOR_COLOR = "var(--mw-chart-competitor)"
const MAILWOMAN_COLOR = "var(--mw-chart-mailwoman)"
const NOMINATIM_COLOR = "var(--mw-chart-nominatim)"
const PELIAS_COLOR = "var(--mw-chart-pelias)"
const PHOTON_COLOR = "var(--mw-chart-photon)"

const BAR_ANIMATION_MS = 650
const VERTICAL_CHART_HEIGHT = 360
const SINGLE_METRIC_CHART_HEIGHT = 310
const MAX_COLUMN_WIDTH = 72
const MAX_GROUPED_BAR_WIDTH = 36
const MAX_TICK_LINE_LENGTH = 16

interface TickProps {
	x?: number | string
	y?: number | string
	payload?: { value?: string }
}

function wrapTickText(text: string, maxLength: number): string[] {
	const words = text.split(/\s+/)
	const lines: string[] = []
	let current = ""

	for (const word of words) {
		const candidate = current ? `${current} ${word}` : word

		if (candidate.length <= maxLength || !current) {
			current = candidate
		} else {
			lines.push(current)
			current = word
		}
	}

	if (current) {
		lines.push(current)
	}

	return lines
}

interface BarLabelProps {
	x?: number | string
	y?: number | string
	width?: number | string
	value?: string | number | boolean | null
}

function renderSingleLineBarLabel({ x = 0, y = 0, width = 0, value }: BarLabelProps) {
	if (value == null || value === "" || typeof value === "boolean") {
		return ""
	}

	return (
		<text
			x={Number(x) + Number(width) / 2}
			y={Number(y) - 10}
			textAnchor="middle"
			fill="currentColor"
			fontSize={12}
			fontWeight={600}
		>
			{String(value)}
		</text>
	)
}

function WrappedXAxisTick({ x = 0, y = 0, payload }: TickProps): ReactNode {
	const text = payload?.value ?? ""
	const lines = wrapTickText(text, MAX_TICK_LINE_LENGTH)

	return (
		<g transform={`translate(${Number(x)},${Number(y)})`}>
			<text x={0} y={0} dy={14} textAnchor="middle" fill="currentColor" fontSize={12}>
				{lines.map((line, index) => (
					<tspan key={line} x={0} dy={index === 0 ? 0 : 15}>
						{line}
					</tspan>
				))}
			</text>
		</g>
	)
}

function engineBarColor(entry: MetricChartDatum): string {
	if (entry.isMailwoman) return MAILWOMAN_COLOR

	const lower = entry.engine.toLowerCase()

	if (lower.includes("nominatim")) return NOMINATIM_COLOR

	if (lower.includes("pelias")) return PELIAS_COLOR

	if (lower.includes("photon")) return PHOTON_COLOR

	return COMPETITOR_COLOR
}

// ── Accuracy grouped vertical column chart ───────────────────────────────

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
 * Grouped vertical column chart comparing competitor accuracy against Mailwoman.
 */
export function AccuracyChart({ title, subtitle, competitorName, data }: AccuracyChartProps): ReactNode {
	const { ref, hasEntered, isAnimating } = useAnimateOnceInView(BAR_ANIMATION_MS)

	const chartData = useMemo(
		() => data.map((row) => (hasEntered ? { ...row } : { scenario: row.scenario, competitor: 0, mailwoman: 0 })),
		[data, hasEntered]
	)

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
			<div ref={ref} className={styles.chartPlot} style={{ height: VERTICAL_CHART_HEIGHT }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						accessibilityLayer
						barGap={4}
						barCategoryGap="22%"
						margin={{ top: 26, right: 16, left: 4, bottom: 28 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="scenario"
							stroke="currentColor"
							tickLine={false}
							interval={0}
							height={54}
							tick={<WrappedXAxisTick />}
						/>
						<YAxis
							type="number"
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(value) => `${value}%`}
							stroke="currentColor"
							fontSize={12}
							width={44}
						/>
						<Tooltip
							formatter={(value) => `${Math.round(Number(value))}%`}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								borderRadius: "6px",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar
							dataKey="competitor"
							name={competitorName}
							fill={COMPETITOR_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						>
							{hasEntered && (
								<LabelList
									dataKey="competitor"
									position="top"
									formatter={(value) => `${Math.round(Number(value))}%`}
									fill="currentColor"
									fontSize={12}
								/>
							)}
						</Bar>
						<Bar
							dataKey="mailwoman"
							name="Mailwoman"
							fill={MAILWOMAN_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						>
							{hasEntered && (
								<LabelList
									dataKey="mailwoman"
									position="top"
									formatter={(value) => `${Math.round(Number(value))}%`}
									fill={MAILWOMAN_COLOR}
									fontSize={12}
									fontWeight={600}
								/>
							)}
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
		</figure>
	)
}

// ── Single-series vertical column chart (RAM, setup time, latency) ───────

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
 * Single-series vertical Recharts column chart for memory, setup time, or latency,
 * placing competitors before Mailwoman so the smallest column lands last.
 */
export function ComparisonBarChart({ title, subtitle, unit, data, domainMax }: ComparisonBarChartProps): ReactNode {
	const { ref, hasEntered, isAnimating } = useAnimateOnceInView(BAR_ANIMATION_MS)

	const chartData = useMemo(
		() => data.map((row) => (hasEntered ? { ...row } : { ...row, value: 0 })),
		[data, hasEntered]
	)

	const maxVal = domainMax ?? Math.max(...data.map((row) => row.value))

	return (
		<figure className={styles.chartFigure}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>{title}</strong>
				{subtitle != null && <p className={styles.chartSubtitle}>{subtitle}</p>}
			</figcaption>
			<div ref={ref} className={styles.chartPlot} style={{ height: SINGLE_METRIC_CHART_HEIGHT }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						accessibilityLayer
						barCategoryGap="32%"
						margin={{ top: 34, right: 16, left: 8, bottom: 12 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="engine"
							stroke="currentColor"
							tickLine={false}
							interval={0}
							height={46}
							tick={<WrappedXAxisTick />}
						/>
						<YAxis
							type="number"
							domain={[0, maxVal]}
							tickFormatter={(value) => `${value} ${unit}`}
							stroke="currentColor"
							fontSize={12}
							width={64}
						/>
						<Tooltip
							formatter={(_value, _name, item) => {
								const payload = item?.payload as MetricChartDatum | undefined

								return payload?.label ?? ""
							}}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								borderRadius: "6px",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar
							dataKey="value"
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_COLUMN_WIDTH}
							minPointSize={6}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						>
							{chartData.map((entry) => (
								<Cell key={entry.engine} fill={engineBarColor(entry)} />
							))}
							{hasEntered && <LabelList dataKey="label" content={renderSingleLineBarLabel} />}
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
		mailwoman: "✓ Fits (< 1 GB RAM)",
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

// ── Multi-engine vertical accuracy chart for /compare/self-hosted ────────

export interface AllEnginesAccuracyDatum {
	scenario: string
	nominatim: number
	pelias: number
	photon: number
	mailwoman: number
}

const ALL_ENGINES_ACCURACY: readonly AllEnginesAccuracyDatum[] = [
	{ scenario: "National-register streets", nominatim: 62, pelias: 72, photon: 69, mailwoman: 97 },
	{ scenario: "Business name + address", nominatim: 0, pelias: 49, photon: 26, mailwoman: 94 },
	{ scenario: "Apartments & suites", nominatim: 0, pelias: 65, photon: 58, mailwoman: 90 },
	{ scenario: "Non-address junk", nominatim: 60, pelias: 30, photon: 42, mailwoman: 92 },
]

/**
 * Four-engine grouped vertical accuracy chart for the `/compare/self-hosted` overview page.
 */
export function AllSelfHostedAccuracyChart(): ReactNode {
	const { ref, hasEntered, isAnimating } = useAnimateOnceInView(BAR_ANIMATION_MS)

	const chartData = useMemo(
		() =>
			ALL_ENGINES_ACCURACY.map((row) =>
				hasEntered ? { ...row } : { scenario: row.scenario, nominatim: 0, pelias: 0, photon: 0, mailwoman: 0 }
			),
		[hasEntered]
	)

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
			<div ref={ref} className={styles.chartPlot} style={{ height: VERTICAL_CHART_HEIGHT }}>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						accessibilityLayer
						barGap={4}
						barCategoryGap="20%"
						margin={{ top: 26, right: 16, left: 4, bottom: 20 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="scenario"
							stroke="currentColor"
							tickLine={false}
							interval={0}
							height={54}
							tick={<WrappedXAxisTick />}
						/>
						<YAxis
							type="number"
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(value) => `${value}%`}
							stroke="currentColor"
							fontSize={12}
							width={44}
						/>
						<Tooltip
							formatter={(value) => `${Math.round(Number(value))}%`}
							contentStyle={{
								background: "var(--ss-color-background-raised)",
								border: "1px solid var(--ss-color-edge)",
								borderRadius: "6px",
								color: "var(--ss-color-content)",
							}}
						/>
						<Bar
							dataKey="nominatim"
							name="Nominatim"
							fill={NOMINATIM_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						/>
						<Bar
							dataKey="pelias"
							name="Pelias"
							fill={PELIAS_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						/>
						<Bar
							dataKey="photon"
							name="Photon"
							fill={PHOTON_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						/>
						<Bar
							dataKey="mailwoman"
							name="Mailwoman"
							fill={MAILWOMAN_COLOR}
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_GROUPED_BAR_WIDTH}
							isAnimationActive={isAnimating}
							animationDuration={BAR_ANIMATION_MS}
							animationEasing="ease-out"
						>
							{hasEntered && (
								<LabelList
									dataKey="mailwoman"
									position="top"
									formatter={(value) => `${Math.round(Number(value))}%`}
									fill={MAILWOMAN_COLOR}
									fontSize={12}
									fontWeight={600}
								/>
							)}
						</Bar>
					</BarChart>
				</ResponsiveContainer>
			</div>
		</figure>
	)
}
