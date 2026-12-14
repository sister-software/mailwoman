// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Comparison UI and data-visualization components for `/compare` and `/compare/*`.
 *
 * Provides KPI strips, verdict cards, weighted matrices, bar charts, and address diffs.
 */

import Link from "@docusaurus/Link"
import CodeBlock from "@theme/CodeBlock"
import Heading from "@theme/Heading"
import clsx from "clsx"
import { Fragment, useState, type ReactNode } from "react"

import { COMPETITORS, type BadgeTone, type CompetitorCategory } from "./competitors.ts"

import styles from "./styles.module.css"

// ── Types ────────────────────────────────────────────────────────────────

export interface StatCard {
	value: string
	label: string
	detail?: string
}

export interface CompareAction {
	label: string
	to: string
	variant?: "primary" | "secondary"
}

export interface CompareHeroProps {
	category: CompetitorCategory
	competitorName: string
	title: string
	subtitle: string
	stats: readonly StatCard[]
	actions?: readonly CompareAction[]
}

export interface NavAnchor {
	id: string
	label: string
}

export interface CompareNavProps {
	currentSlug: string
	sections: readonly NavAnchor[]
}

export interface VerdictSplitProps {
	competitorName: string
	mailwomanPoints: readonly string[]
	competitorPoints: readonly string[]
}

export interface MatrixCell {
	value: string
	detail?: string
	tone?: BadgeTone
}

export interface MatrixRow {
	dimension: string
	mailwoman: MatrixCell
	competitor: MatrixCell
}

export interface MatrixGroup {
	title: string
	rows: readonly MatrixRow[]
}

export interface ComparisonMatrixProps {
	competitorName: string
	mailwomanLabel?: string
	caption: string
	groups: readonly MatrixGroup[]
}

export interface MetricBarItem {
	label: string
	scope: string
	mailwomanValue: number
	mailwomanDisplay: string
	competitorValue: number
	competitorDisplay: string
	delta: string
	/**
	 * Marks whether Mailwoman leads (`positive`), trails (`caution`), or ties (`neutral`).
	 */
	deltaTone?: BadgeTone
	/**
	 * Scale ceiling for proportional bar widths.
	 * Defaults to `100` for percentages.
	 */
	maxValue?: number
	/**
	 * Optional secondary Mailwoman figure (e.g., permissive mode alongside +OSM).
	 */
	secondaryNote?: string
}

export interface MetricBarsProps {
	competitorName: string
	mailwomanLabel?: string
	competitorLabel?: string
	items: readonly MetricBarItem[]
	footnote?: string
}

export interface ParsedChip {
	tag: string
	text: string
}

export interface AddressDiffProps {
	input: string
	competitorName: string
	chips: readonly ParsedChip[]
	mailwomanOutcome: string
	mailwomanMeta: string
	competitorOutcome: string
	competitorMeta: string
	competitorTone?: BadgeTone
}

export interface ReasonCard {
	title: string
	body: string
}

export interface ReasonGridProps {
	reasons: readonly ReasonCard[]
}

export interface CompareCTAProps {
	heading: string
	lead: string
	command: string
	commandLanguage?: string
	links: readonly { label: string; to: string }[]
}

// ── Components ───────────────────────────────────────────────────────────

/**
 * Full-bleed rail hero with breadcrumb, actions, and KPI cards rising across the bottom border.
 */
export function CompareHero({
	category,
	competitorName,
	title,
	subtitle,
	stats,
	actions,
}: CompareHeroProps): ReactNode {
	const resolvedActions: readonly CompareAction[] = actions ?? [
		{ label: "Try live on Earth", to: "https://earth.mailwoman.post/", variant: "primary" },
		{ label: "Install locally", to: "/docs/start", variant: "secondary" },
	]

	return (
		<header className={styles.hero}>
			<div className={styles.heroRail}>
				<div className={styles.heroInner}>
					<nav className={styles.breadcrumb} aria-label="Comparison breadcrumb">
						<Link to="/compare">All geocoder comparisons</Link>
						<span aria-hidden="true">/</span>
						<span>{competitorName}</span>
						<span className={styles.categoryPill}>
							{category === "hosted" ? "Hosted commercial API" : "Self-hosted engine"}
						</span>
					</nav>
					<Heading as="h1" className={styles.heroTitle}>
						{title}
					</Heading>
					<p className={styles.heroLead}>{subtitle}</p>
					<div className={styles.heroActions}>
						{resolvedActions.map((action) => (
							<Link
								key={action.label}
								to={action.to}
								className={clsx(
									"button",
									action.variant === "primary" ? "button--primary" : "button--secondary",
									styles.heroButton
								)}
							>
								{action.label}
							</Link>
						))}
					</div>
				</div>
			</div>
			<div className={styles.statGrid}>
				{stats.map((stat) => (
					<div key={stat.label} className={clsx(styles.statCard, "mw-glass-surface")}>
						<span className={styles.statValue}>{stat.value}</span>
						<span className={styles.statLabel}>{stat.label}</span>
						{stat.detail != null && <span className={styles.statDetail}>{stat.detail}</span>}
					</div>
				))}
			</div>
		</header>
	)
}

/**
 * Sticky horizontal jump bar paired with a compact switcher across all nine competitor pages.
 */
export function CompareNav({ currentSlug, sections }: CompareNavProps): ReactNode {
	const [switcherOpen, setSwitcherOpen] = useState(false)

	return (
		<div className={styles.subnavWrap}>
			<nav className={styles.subnav} aria-label="On this page">
				<ul className={styles.subnavList}>
					{sections.map((section) => (
						<li key={section.id}>
							<a href={`#${section.id}`} className={styles.subnavLink}>
								{section.label}
							</a>
						</li>
					))}
				</ul>
				<button
					type="button"
					className={styles.switcherToggle}
					aria-expanded={switcherOpen}
					onClick={() => setSwitcherOpen((open) => !open)}
				>
					Switch competitor {switcherOpen ? "▲" : "▼"}
				</button>
			</nav>
			{switcherOpen && (
				<nav className={styles.switcherDrawer} aria-label="Other geocoder comparisons">
					<Link to="/compare" className={styles.switcherPill}>
						All comparisons
					</Link>
					{COMPETITORS.map((entry) => (
						<Link
							key={entry.slug}
							to={`/compare/${entry.slug}`}
							className={clsx(styles.switcherPill, entry.slug === currentSlug && styles.switcherPillActive)}
							aria-current={entry.slug === currentSlug ? "page" : undefined}
						>
							{entry.shortName}
						</Link>
					))}
				</nav>
			)}
		</div>
	)
}

/**
 * Two-column decision summary placed near the top of the page so evaluators can self-qualify quickly.
 */
export function VerdictSplit({ competitorName, mailwomanPoints, competitorPoints }: VerdictSplitProps): ReactNode {
	return (
		<div className={styles.verdictGrid}>
			<section className={clsx(styles.verdictCard, styles.verdictCardOurs)} aria-label="When to choose Mailwoman">
				<p className={styles.verdictEyebrow}>Best fit for Mailwoman</p>
				<Heading as="h3" className={styles.verdictTitle}>
					Choose Mailwoman when…
				</Heading>
				<ul className={styles.verdictListOurs}>
					{mailwomanPoints.map((point) => (
						<li key={point}>{point}</li>
					))}
				</ul>
			</section>
			<section className={styles.verdictCard} aria-label={`When to choose ${competitorName}`}>
				<p className={styles.verdictEyebrowMuted}>Best fit for {competitorName}</p>
				<Heading as="h3" className={styles.verdictTitle}>
					Choose {competitorName} when…
				</Heading>
				<ul className={styles.verdictListTheirs}>
					{competitorPoints.map((point) => (
						<li key={point}>{point}</li>
					))}
				</ul>
			</section>
		</div>
	)
}

const toneClass = (tone: BadgeTone | undefined) => {
	if (tone === "positive") return styles.tonePositive

	if (tone === "caution") return styles.toneCaution

	return styles.toneNeutral
}

/**
 * Grouped, weighted comparison matrix with a tinted Mailwoman column and mobile card stacking.
 */
export function ComparisonMatrix({
	competitorName,
	mailwomanLabel = "Mailwoman",
	caption,
	groups,
}: ComparisonMatrixProps): ReactNode {
	return (
		<div className={styles.matrixWrap}>
			<table className={styles.matrix}>
				<caption className={styles.srOnly}>{caption}</caption>
				<colgroup>
					<col className={styles.colDimension} />
					<col className={styles.colProduct} />
					<col className={styles.colProduct} />
				</colgroup>
				<thead>
					<tr>
						<th scope="col" className={styles.matrixHeadDim}>
							Dimension
						</th>
						<th scope="col" className={styles.matrixHeadOurs}>
							<span className={styles.matrixBrand}>{mailwomanLabel}</span>
							<span className={styles.matrixSub}>Local / self-hosted</span>
						</th>
						<th scope="col" className={styles.matrixHeadTheirs}>
							<span className={styles.matrixBrand}>{competitorName}</span>
						</th>
					</tr>
				</thead>
				<tbody>
					{groups.map((group) => (
						<Fragment key={group.title}>
							<tr className={styles.matrixGroupRow}>
								<th scope="colgroup" colSpan={3}>
									{group.title}
								</th>
							</tr>
							{group.rows.map((row) => (
								<tr key={row.dimension} className={styles.matrixRow}>
									<th scope="row" className={styles.matrixDim}>
										{row.dimension}
									</th>
									<td className={styles.matrixCellOurs} data-label={mailwomanLabel}>
										<span className={clsx(styles.cellVerdict, toneClass(row.mailwoman.tone ?? "positive"))}>
											{row.mailwoman.value}
										</span>
										{row.mailwoman.detail != null && <span className={styles.cellDetail}>{row.mailwoman.detail}</span>}
									</td>
									<td className={styles.matrixCellTheirs} data-label={competitorName}>
										<span className={clsx(styles.cellVerdict, toneClass(row.competitor.tone ?? "neutral"))}>
											{row.competitor.value}
										</span>
										{row.competitor.detail != null && (
											<span className={styles.cellDetail}>{row.competitor.detail}</span>
										)}
									</td>
								</tr>
							))}
						</Fragment>
					))}
				</tbody>
			</table>
		</div>
	)
}

/**
 * Paired horizontal bar chart comparing Mailwoman against one benchmarked engine.
 */
export function MetricBars({
	competitorName,
	mailwomanLabel = "Mailwoman (+OSM)",
	competitorLabel,
	items,
	footnote,
}: MetricBarsProps): ReactNode {
	const rightLabel = competitorLabel ?? competitorName

	return (
		<div className={styles.barsPanel}>
			<div className={styles.barsLegend} aria-hidden="true">
				<span className={styles.legendItem}>
					<span className={styles.swatchOurs} />
					{mailwomanLabel}
				</span>
				<span className={styles.legendItem}>
					<span className={styles.swatchTheirs} />
					{rightLabel}
				</span>
			</div>
			<div className={styles.barsList}>
				{items.map((item) => {
					const scaleMax = item.maxValue ?? Math.max(100, item.mailwomanValue, item.competitorValue)

					const mwWidth =
						item.mailwomanValue <= 0 ? 0 : Math.max(2, Math.min(100, (item.mailwomanValue / scaleMax) * 100))

					const compWidth =
						item.competitorValue <= 0 ? 0 : Math.max(2, Math.min(100, (item.competitorValue / scaleMax) * 100))

					return (
						<div key={item.label} className={styles.barItem}>
							<div className={styles.barHeader}>
								<div>
									<strong className={styles.barTitle}>{item.label}</strong>
									<span className={styles.barScope}>{item.scope}</span>
								</div>
								<span className={clsx(styles.deltaPill, toneClass(item.deltaTone ?? "positive"))}>{item.delta}</span>
							</div>
							<div className={styles.barPair}>
								<div className={styles.barRow}>
									<span className={styles.barEngineLabel}>{mailwomanLabel}</span>
									<div className={styles.barTrack} aria-hidden="true">
										<div className={styles.barFillOurs} style={{ width: `${mwWidth}%` }} />
									</div>
									<span className={styles.barNumberOurs}>{item.mailwomanDisplay}</span>
								</div>
								<div className={styles.barRow}>
									<span className={styles.barEngineLabel}>{rightLabel}</span>
									<div className={styles.barTrack} aria-hidden="true">
										<div className={styles.barFillTheirs} style={{ width: `${compWidth}%` }} />
									</div>
									<span className={styles.barNumberTheirs}>{item.competitorDisplay}</span>
								</div>
							</div>
							{item.secondaryNote != null && <p className={styles.barSecondary}>{item.secondaryNote}</p>}
						</div>
					)
				})}
			</div>
			{footnote != null && <p className={styles.barsFootnote}>{footnote}</p>}
		</div>
	)
}

/**
 * Concrete messy-address comparison showing exact parsed component chips in Mailwoman
 * beside the competitor's observed behavior on the same input pattern.
 */
export function AddressDiff({
	input,
	competitorName,
	chips,
	mailwomanOutcome,
	mailwomanMeta,
	competitorOutcome,
	competitorMeta,
	competitorTone = "caution",
}: AddressDiffProps): ReactNode {
	return (
		<div className={styles.diffCard}>
			<div className={styles.diffInputBar}>
				<span className={styles.diffInputLabel}>Raw input</span>
				<code className={styles.diffInputText}>{input}</code>
			</div>
			<div className={styles.diffColumns}>
				<div className={clsx(styles.diffPane, styles.diffPaneOurs)}>
					<div className={styles.diffPaneHeader}>
						<strong>Mailwoman</strong>
						<span className={clsx(styles.diffBadge, styles.tonePositive)}>{mailwomanOutcome}</span>
					</div>
					<div className={styles.chipRow} aria-label="Parsed address components">
						{chips.map((chip) => (
							<span key={`${chip.tag}-${chip.text}`} className={styles.chip}>
								<span className={styles.chipTag}>{chip.tag}</span>
								<span className={styles.chipText}>{chip.text}</span>
							</span>
						))}
					</div>
					<p className={styles.diffMeta}>{mailwomanMeta}</p>
				</div>
				<div className={styles.diffPane}>
					<div className={styles.diffPaneHeader}>
						<strong>{competitorName}</strong>
						<span className={clsx(styles.diffBadge, toneClass(competitorTone))}>{competitorOutcome}</span>
					</div>
					<p className={styles.diffMeta}>{competitorMeta}</p>
				</div>
			</div>
		</div>
	)
}

/**
 * Two-column numbered card grid for the four core reasons teams switch to Mailwoman.
 */
export function ReasonGrid({ reasons }: ReasonGridProps): ReactNode {
	return (
		<ol className={styles.reasonGrid}>
			{reasons.map((reason, index) => (
				<li key={reason.title} className={styles.reasonCard}>
					<span className={styles.reasonNumber} aria-hidden="true">
						{String(index + 1).padStart(2, "0")}
					</span>
					<Heading as="h3" className={styles.reasonTitle}>
						{reason.title}
					</Heading>
					<p className={styles.reasonBody}>{reason.body}</p>
				</li>
			))}
		</ol>
	)
}

/**
 * Bottom action panel pairing a copy-ready CLI command with primary conversion links.
 */
export function CompareCTA({ heading, lead, command, commandLanguage = "bash", links }: CompareCTAProps): ReactNode {
	return (
		<section className={styles.ctaBox}>
			<div className={styles.ctaHeader}>
				<div>
					<Heading as="h2" className={styles.ctaTitle}>
						{heading}
					</Heading>
					<p className={styles.ctaLead}>{lead}</p>
				</div>
				<div className={styles.ctaButtons}>
					<Link className="button button--primary" to="https://earth.mailwoman.post/">
						Try live on Earth
					</Link>
					<Link className="button button--secondary" to="/pricing#monthly-cost-calculator">
						Calculate savings
					</Link>
				</div>
			</div>
			<CodeBlock language={commandLanguage}>{command}</CodeBlock>
			<ul className={styles.ctaLinks}>
				{links.map((link) => (
					<li key={link.to}>
						<Link to={link.to}>{link.label}</Link>
					</li>
				))}
			</ul>
		</section>
	)
}

type HubFilter = "all" | CompetitorCategory

/**
 * Filterable competitor card grid for `/compare/index.mdx`.
 */
export function CompareHub(): ReactNode {
	const [filter, setFilter] = useState<HubFilter>("all")

	const hostedCount = COMPETITORS.filter((entry) => entry.category === "hosted").length
	const selfHostedCount = COMPETITORS.filter((entry) => entry.category === "self-hosted").length
	const visible = filter === "all" ? COMPETITORS : COMPETITORS.filter((entry) => entry.category === filter)

	return (
		<div className={styles.hub}>
			<div className={styles.hubFilters} role="tablist" aria-label="Filter geocoder comparisons by deployment type">
				{(
					[
						{ id: "all", label: `All comparisons (${COMPETITORS.length})` },
						{ id: "hosted", label: `Hosted commercial APIs (${hostedCount})` },
						{ id: "self-hosted", label: `Self-hosted engines (${selfHostedCount})` },
					] as const
				).map((tab) => (
					<button
						key={tab.id}
						type="button"
						role="tab"
						aria-selected={filter === tab.id}
						className={clsx(styles.hubFilterBtn, filter === tab.id && styles.hubFilterBtnActive)}
						onClick={() => setFilter(tab.id)}
					>
						{tab.label}
					</button>
				))}
			</div>

			<div className={styles.hubGrid}>
				{visible.map((entry) => (
					<Link key={entry.slug} to={`/compare/${entry.slug}`} className={styles.hubCard}>
						<div className={styles.hubCardTop}>
							<span className={styles.hubCategory}>{entry.category === "hosted" ? "Hosted API" : "Self-hosted"}</span>
							<span className={clsx(styles.hubBadge, toneClass(entry.storageTone))}>{entry.storageBadge}</span>
						</div>
						<Heading as="h3" className={styles.hubCardTitle}>
							Mailwoman vs {entry.name}
						</Heading>
						<div className={styles.hubMetric}>
							<strong>{entry.headlineMetric}</strong>
							<span>{entry.headlineLabel}</span>
						</div>
						<p className={styles.hubCardSummary}>{entry.summary}</p>
						<div className={styles.hubCardFoot}>
							<span className={styles.hubMeta}>{entry.priceOrFootprint}</span>
							<span className={styles.hubArrow}>Compare →</span>
						</div>
					</Link>
				))}
			</div>
		</div>
	)
}
