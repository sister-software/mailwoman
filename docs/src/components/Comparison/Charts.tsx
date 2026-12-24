// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Charts and operational comparison grids for geocoder comparison pages and the homepage.
 */

import clsx from "clsx"
import { useCallback, useEffect, useMemo, useRef, useState, type CSSProperties, type ReactNode } from "react"
import { Bar, BarChart, CartesianGrid, Cell, LabelList, ResponsiveContainer, XAxis, YAxis } from "recharts"

import { useAnimateOnceInView } from "../../hooks/in-view.ts"

import styles from "./styles.module.css"

const COMPETITOR_COLOR = "var(--mw-chart-competitor)"
const MAILWOMAN_COLOR = "var(--mw-chart-mailwoman)"
const NOMINATIM_COLOR = "var(--mw-chart-nominatim)"
const PELIAS_COLOR = "var(--mw-chart-pelias)"
const PHOTON_COLOR = "var(--mw-chart-photon)"

const BAR_ANIMATION_MS = 650
const VERTICAL_CHART_HEIGHT = 360
const SINGLE_METRIC_CHART_HEIGHT = 320
const COMPACT_METRIC_CHART_HEIGHT = 270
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
			y={Number(y) - 14}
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
			<text x={0} y={0} dy={22} textAnchor="middle" fill="currentColor" fontSize={12}>
				{lines.map((line, index) => (
					<tspan key={line} x={0} dy={index === 0 ? 0 : 16}>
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

/**
 * Shared full-planet RAM comparison dataset reused on `/compare/self-hosted` and the homepage.
 */
export const FULL_PLANET_MEMORY_DATA: readonly MetricChartDatum[] = [
	{
		engine: "Nominatim",
		value: 128,
		label: "128 GB+ RAM",
		note: "Requires 128 GB+ RAM and 1 TB+ NVMe for PostgreSQL planet imports.",
	},
	{
		engine: "Pelias",
		value: 75.3,
		label: "75 GB RAM",
		note: "Six containers and an Elasticsearch cluster (~437 GB disk).",
	},
	{
		engine: "Photon",
		value: 2.8,
		label: "2.8 GB RAM",
		note: "Single Java and OpenSearch container (~89 GB disk).",
	},
	{
		engine: "Mailwoman",
		value: 0.8,
		label: "0.8 GB RAM",
		note: "Single Node.js process over read-only SQLite files.",
		isMailwoman: true,
	},
]

/**
 * Full-planet warm RAM comparison chart shared by `/compare/self-hosted` and the homepage.
 */
export function FullPlanetMemoryChart({ compact = false }: { compact?: boolean } = {}): ReactNode {
	return (
		<ComparisonBarChart
			compact={compact}
			title="Full-planet RAM required (lower is better)"
			subtitle="Measured warm memory for Pelias, Photon, and Mailwoman; official full-planet minimum for Nominatim."
			unit="GB"
			domainMax={128}
			ticks={[0, 32, 64, 96, 128]}
			data={FULL_PLANET_MEMORY_DATA}
		/>
	)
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
						barGap={6}
						barCategoryGap="24%"
						margin={{ top: 38, right: 20, left: 10, bottom: 24 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="scenario"
							stroke="currentColor"
							axisLine={{ stroke: "var(--ss-color-rule)" }}
							tickLine={false}
							interval={0}
							height={64}
							tick={<WrappedXAxisTick />}
						/>
						<YAxis
							type="number"
							domain={[0, 100]}
							ticks={[0, 25, 50, 75, 100]}
							tickFormatter={(value) => `${value}%`}
							stroke="currentColor"
							axisLine={false}
							tickLine={false}
							tickMargin={14}
							fontSize={12}
							width={56}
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
									offset={10}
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
									offset={10}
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
	ticks?: readonly number[]
	/**
	 * Compact layout for skimming on landing pages while still showing the clean swatch tick labels.
	 */
	compact?: boolean
}

/**
 * Single-series vertical Recharts column chart for memory or latency.
 *
 * Renders swatch-labeled captions directly under the baseline without duplicating SVG X-axis ticks.
 */
export function ComparisonBarChart({
	title,
	subtitle,
	unit,
	data,
	domainMax,
	ticks,
	compact = false,
}: ComparisonBarChartProps): ReactNode {
	const { ref, hasEntered, isAnimating } = useAnimateOnceInView(BAR_ANIMATION_MS)

	const chartData = useMemo(
		() => data.map((row) => (hasEntered ? { ...row } : { ...row, value: 0 })),
		[data, hasEntered]
	)

	const maxVal = domainMax ?? Math.max(...data.map((row) => row.value))
	const showDescriptions = !compact && data.some((row) => row.note != null)

	return (
		<figure className={clsx(styles.chartFigure, compact && styles.chartFigureCompact)}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>{title}</strong>
				{subtitle != null && <p className={styles.chartSubtitle}>{subtitle}</p>}
			</figcaption>
			<div
				ref={ref}
				className={styles.chartPlot}
				style={{ height: compact ? COMPACT_METRIC_CHART_HEIGHT : SINGLE_METRIC_CHART_HEIGHT }}
			>
				<ResponsiveContainer width="100%" height="100%" minWidth={0}>
					<BarChart
						data={chartData}
						accessibilityLayer
						barCategoryGap="30%"
						margin={{ top: 38, right: 20, left: 12, bottom: 4 }}
					>
						<CartesianGrid vertical={false} stroke="var(--ss-color-rule)" />
						<XAxis
							dataKey="engine"
							stroke="currentColor"
							axisLine={{ stroke: "var(--ss-color-rule)" }}
							tickLine={false}
							tick={false}
							height={8}
						/>
						<YAxis
							type="number"
							domain={[0, maxVal]}
							ticks={ticks ? [...ticks] : undefined}
							tickFormatter={(value) => `${value} ${unit}`}
							stroke="currentColor"
							axisLine={false}
							tickLine={false}
							tickMargin={14}
							fontSize={12}
							width={82}
						/>
						<Bar
							dataKey="value"
							radius={[4, 4, 0, 0]}
							maxBarSize={MAX_COLUMN_WIDTH}
							minPointSize={3}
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
			<dl className={styles.chartNotes} style={{ "--chart-columns": data.length } as CSSProperties}>
				{data.map((row) => (
					<div key={row.engine} className={styles.chartNoteRow}>
						<dt className={row.isMailwoman ? styles.chartNoteOurs : undefined}>
							<span
								className={styles.chartNoteSwatch}
								style={{ backgroundColor: engineBarColor(row) }}
								aria-hidden="true"
							/>
							{row.engine}
						</dt>
						{showDescriptions && row.note ? <dd>{row.note}</dd> : null}
					</div>
				))}
			</dl>
		</figure>
	)
}

// ── Slow-motion horizontal setup-time chart (esbuild style) ──────────────

export interface SetupTimeDatum {
	engine: string
	/**
	 * Representative index-build duration in hours (0 for prebuilt SQLite files).
	 */
	hours: number
	/**
	 * Final human-readable duration label shown once the bar finishes.
	 */
	label: string
	note?: string
	isMailwoman?: boolean
}

export interface SetupTimeRaceChartProps {
	title: string
	subtitle?: string
	data: readonly SetupTimeDatum[]
}

const RACE_DURATION_MS = 5200

/**
 * Horizontal slow-motion benchmark chart modeled on esbuild's homepage.
 *
 * Advances all engines on one shared simulated clock so Mailwoman finishes immediately.
 * Multi-day planet imports continue crawling across the track.
 */
export function SetupTimeRaceChart({ title, subtitle, data }: SetupTimeRaceChartProps): ReactNode {
	const containerRef = useRef<HTMLElement>(null)
	const maxHours = Math.max(1, ...data.map((row) => row.hours))

	const prefersReducedMotion =
		typeof globalThis.matchMedia === "function" && globalThis.matchMedia("(prefers-reduced-motion: reduce)").matches

	const [simHours, setSimHours] = useState(() => (prefersReducedMotion ? maxHours : 0))
	const [runCount, setRunCount] = useState(0)
	const [hasStarted, setHasStarted] = useState(prefersReducedMotion)
	const [finished, setFinished] = useState(prefersReducedMotion)

	useEffect(() => {
		if (prefersReducedMotion) return

		const el = containerRef.current

		if (!el || typeof IntersectionObserver === "undefined") {
			const id = globalThis.requestAnimationFrame(() => setHasStarted(true))

			return () => globalThis.cancelAnimationFrame(id)
		}

		const observer = new IntersectionObserver(
			(entries) => {
				if (entries[0]?.isIntersecting) {
					setHasStarted(true)
					observer.disconnect()
				}
			},
			{ threshold: 0.2 }
		)

		observer.observe(el)

		return () => observer.disconnect()
	}, [prefersReducedMotion])

	useEffect(() => {
		if (!hasStarted || prefersReducedMotion) return

		let frameID = 0
		let startedAt: number | null = null

		const tick = (now: number) => {
			startedAt ??= now
			const progress = Math.min(1, (now - startedAt) / RACE_DURATION_MS)
			setSimHours(progress * maxHours)

			if (progress < 1) {
				frameID = globalThis.requestAnimationFrame(tick)
			} else {
				setFinished(true)
			}
		}

		frameID = globalThis.requestAnimationFrame(tick)

		return () => {
			if (frameID) {
				globalThis.cancelAnimationFrame(frameID)
			}
		}
	}, [hasStarted, maxHours, prefersReducedMotion, runCount])

	const handleReplay = useCallback(() => {
		if (prefersReducedMotion) return

		setHasStarted(true)
		setFinished(false)
		setSimHours(0)
		setRunCount((count) => count + 1)
	}, [prefersReducedMotion])

	const formatLiveHours = (row: SetupTimeDatum): string => {
		if (!hasStarted) return row.label

		if (row.hours <= 0 || simHours >= row.hours) return row.label

		const current = Math.min(row.hours, simHours)

		return current < 1 ? `${Math.round(current * 60)} min…` : `${current.toFixed(1)} hrs…`
	}

	return (
		<figure ref={containerRef} className={styles.chartFigure}>
			<figcaption className={styles.raceCaptionRow}>
				<div>
					<strong className={styles.chartTitle}>{title}</strong>
					{subtitle != null && <p className={styles.chartSubtitle}>{subtitle}</p>}
				</div>
				<button type="button" className={styles.raceReplayButton} onClick={handleReplay}>
					{finished ? "Replay" : "Restart"}
				</button>
			</figcaption>
			<div className={styles.raceList} role="list" aria-label={title}>
				{data.map((row) => {
					const activeHours = hasStarted ? Math.min(row.hours, simHours) : row.hours
					const pct = row.hours <= 0 ? 1.5 : Math.max(1.5, (activeHours / maxHours) * 100)
					const done = !hasStarted || row.hours <= 0 || simHours >= row.hours

					const color = engineBarColor({
						engine: row.engine,
						value: row.hours,
						label: row.label,
						isMailwoman: row.isMailwoman,
					})

					return (
						<div
							key={row.engine}
							role="listitem"
							className={clsx(styles.raceRow, row.isMailwoman && styles.raceRowOurs)}
						>
							<div className={styles.raceEngineCol}>
								<span className={styles.raceEngineName}>{row.engine}</span>
								{row.note ? <span className={styles.raceEngineNote}>{row.note}</span> : null}
							</div>
							<div className={styles.raceTrackCol}>
								<div className={styles.raceTrack} aria-hidden="true">
									<div
										className={clsx(styles.raceBar, done && styles.raceBarDone)}
										style={{ width: `${pct}%`, backgroundColor: color }}
									/>
								</div>
								<span className={clsx(styles.raceValue, done && row.isMailwoman && styles.raceValueReady)}>
									{formatLiveHours(row)}
								</span>
							</div>
						</div>
					)
				})}
			</div>
			<div className={styles.raceScale} aria-hidden="true">
				<span>0h</span>
				<span>{Math.round(maxHours * 0.25)}h</span>
				<span>{Math.round(maxHours * 0.5)}h</span>
				<span>{Math.round(maxHours * 0.75)}h</span>
				<span>{Math.round(maxHours)}h</span>
			</div>
		</figure>
	)
}

// ── Hosting & operational requirements grid ──────────────────────────────

interface HostingRequirementRow {
	requirement: string
	detail: string
	nominatim: string
	pelias: string
	photon: string
	mailwoman: string
	highlightMailwoman?: boolean
}

const HOSTING_REQUIREMENTS: readonly HostingRequirementRow[] = [
	{
		requirement: "Full-planet RAM",
		detail: "Warm memory for worldwide geocoding",
		nominatim: "128 GB+",
		pelias: "75 GB",
		photon: "2.8 GB",
		mailwoman: "< 1 GB",
		highlightMailwoman: true,
	},
	{
		requirement: "Typical cloud host",
		detail: "Monthly compute for one planet node",
		nominatim: "$500–$1,000+/mo",
		pelias: "$400–$800/mo",
		photon: "$24–$48/mo",
		mailwoman: "$6–$24/mo",
		highlightMailwoman: true,
	},
	{
		requirement: "Runtime architecture",
		detail: "Processes and storage engine to operate",
		nominatim: "PostgreSQL + 1 TB+ NVMe",
		pelias: "6 containers + Elasticsearch",
		photon: "Single JVM + OpenSearch",
		mailwoman: "1 Node.js process + read-only SQLite",
	},
	{
		requirement: "Initial planet setup",
		detail: "Index build work after downloading data",
		nominatim: "24–72+ hours import",
		pelias: "18–48+ hours import",
		photon: "Prebuilt index download",
		mailwoman: "0 min build (prebuilt SQLite)",
	},
	{
		requirement: "Browser-tab parsing",
		detail: "Client-side address parsing without a server",
		nominatim: "Not supported",
		pelias: "Not supported",
		photon: "Not supported",
		mailwoman: "Supported (22 MB WebAssembly)",
		highlightMailwoman: true,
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
 * Compares hardware, setup, and runtime requirements across self-hosted geocoders.
 */
export function HostingFitGrid({ competitor }: HostingFitGridProps = {}): ReactNode {
	if (competitor != null) {
		const competitorLabel = competitor === "nominatim" ? "Nominatim" : competitor === "pelias" ? "Pelias" : "Photon"

		return (
			<div
				className={styles.fitGrid}
				role="table"
				aria-label={`Infrastructure requirements for ${competitorLabel} and Mailwoman`}
			>
				<div className={clsx(styles.fitRow, styles.fitHead)} role="row">
					<div className={styles.fitEnvCol} role="columnheader">
						Requirement
					</div>
					<div className={styles.fitCell} role="columnheader">
						{competitorLabel}
					</div>
					<div className={clsx(styles.fitCell, styles.fitCellOursHead)} role="columnheader">
						Mailwoman
					</div>
				</div>
				{HOSTING_REQUIREMENTS.map((row) => {
					const compVal = row[competitor]

					return (
						<div key={row.requirement} className={styles.fitRow} role="row">
							<div className={styles.fitEnvCol} role="rowheader">
								<strong>{row.requirement}</strong>
								<span>{row.detail}</span>
							</div>
							<div className={styles.fitCell} role="cell" data-label={competitorLabel}>
								<span className={compVal === "Not supported" ? styles.fitNo : styles.fitYes}>{compVal}</span>
							</div>
							<div className={clsx(styles.fitCell, styles.fitCellOurs)} role="cell" data-label="Mailwoman">
								<span className={row.highlightMailwoman ? styles.fitYesOurs : styles.fitYes}>{row.mailwoman}</span>
							</div>
						</div>
					)
				})}
			</div>
		)
	}

	return (
		<div className={styles.fitGridAll} role="table" aria-label="Infrastructure requirements across self-hosted engines">
			<div className={clsx(styles.fitRowAll, styles.fitHead)} role="row">
				<div className={styles.fitEnvCol} role="columnheader">
					Requirement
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
			{HOSTING_REQUIREMENTS.map((row) => (
				<div key={row.requirement} className={styles.fitRowAll} role="row">
					<div className={styles.fitEnvCol} role="rowheader">
						<strong>{row.requirement}</strong>
						<span>{row.detail}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Nominatim">
						<span className={row.nominatim === "Not supported" ? styles.fitNo : styles.fitYes}>{row.nominatim}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Pelias">
						<span className={row.pelias === "Not supported" ? styles.fitNo : styles.fitYes}>{row.pelias}</span>
					</div>
					<div className={styles.fitCell} role="cell" data-label="Photon">
						<span className={row.photon === "Not supported" ? styles.fitNo : styles.fitYes}>{row.photon}</span>
					</div>
					<div className={clsx(styles.fitCell, styles.fitCellOurs)} role="cell" data-label="Mailwoman">
						<span className={row.highlightMailwoman ? styles.fitYesOurs : styles.fitYes}>{row.mailwoman}</span>
					</div>
				</div>
			))}
		</div>
	)
}

// ── Multi-engine accuracy small-multiples grid ───────────────────────────

interface AccuracyScenarioCard {
	title: string
	description: string
	scores: readonly { engine: string; value: number; color: string; isMailwoman?: boolean }[]
}

const ALL_ENGINES_SCENARIOS: readonly AccuracyScenarioCard[] = [
	{
		title: "Standard street addresses",
		description: "Complete postal addresses resolved against national registers and OpenStreetMap.",
		scores: [
			{ engine: "Nominatim", value: 62, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 72, color: PELIAS_COLOR },
			{ engine: "Photon", value: 69, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 97, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Business name before street",
		description: "Storefront or organization name pasted ahead of the street line.",
		scores: [
			{ engine: "Nominatim", value: 0, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 49, color: PELIAS_COLOR },
			{ engine: "Photon", value: 26, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 94, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Apartments and unit numbers",
		description: "Multi-unit and suite addresses matched without losing building precision.",
		scores: [
			{ engine: "Nominatim", value: 0, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 65, color: PELIAS_COLOR },
			{ engine: "Photon", value: 58, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 90, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
	{
		title: "Non-address input abstention",
		description: "Delivery notes and free text correctly rejected instead of returning a false coordinate.",
		scores: [
			{ engine: "Nominatim", value: 60, color: NOMINATIM_COLOR },
			{ engine: "Pelias", value: 30, color: PELIAS_COLOR },
			{ engine: "Photon", value: 42, color: PHOTON_COLOR },
			{ engine: "Mailwoman", value: 92, color: MAILWOMAN_COLOR, isMailwoman: true },
		],
	},
]

/**
 * Small-multiples horizontal bar grid comparing four self-hosted engines across real-world query categories.
 */
export function AllSelfHostedAccuracyChart(): ReactNode {
	const { ref, hasEntered } = useAnimateOnceInView(BAR_ANIMATION_MS)

	return (
		<figure ref={ref} className={styles.chartFigure}>
			<figcaption className={styles.chartCaption}>
				<strong className={styles.chartTitle}>Accuracy across four real-world query categories</strong>
				<p className={styles.chartSubtitle}>
					Share of queries handled correctly with no country hint. Higher percentages are better.
				</p>
			</figcaption>
			<div className={styles.scenarioGrid}>
				{ALL_ENGINES_SCENARIOS.map((scenario) => (
					<section key={scenario.title} className={styles.scenarioCard} aria-label={scenario.title}>
						<h3 className={styles.scenarioTitle}>{scenario.title}</h3>
						<p className={styles.scenarioDesc}>{scenario.description}</p>
						<ul className={styles.scenarioBars}>
							{scenario.scores.map((row) => (
								<li
									key={row.engine}
									className={clsx(styles.scenarioBarRow, row.isMailwoman && styles.scenarioBarRowOurs)}
								>
									<span className={styles.scenarioEngine}>{row.engine}</span>
									<span className={styles.scenarioTrack} aria-hidden="true">
										<span
											className={styles.scenarioFill}
											style={{
												width: hasEntered ? `${Math.max(row.value, row.value > 0 ? 3 : 0)}%` : "0%",
												backgroundColor: row.color,
											}}
										/>
									</span>
									<span className={styles.scenarioPct}>{row.value}%</span>
								</li>
							))}
						</ul>
					</section>
				))}
			</div>
		</figure>
	)
}
