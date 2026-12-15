// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Comparison UI components for `/compare` and `/compare/*`.
 *
 * Uses boxless CSS Grid layouts, competitor-first ordering, and before-and-after hero cards.
 */

import Link from "@docusaurus/Link"
import CodeBlock from "@theme/CodeBlock"
import Heading from "@theme/Heading"
import clsx from "clsx"
import { Fragment, useState, type ReactNode } from "react"

import { ScheduleCallButton } from "../ScheduleCall/ScheduleCallButton.tsx"
import { COMPETITORS, type BadgeTone, type CompetitorCategory } from "./competitors.ts"

import styles from "./styles.module.css"

// ── Types ────────────────────────────────────────────────────────────────

export interface StatComparison {
	label: string
	competitorLabel: string
	competitorValue: string
	mailwomanValue: string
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
	stats: readonly StatComparison[]
	actions?: readonly CompareAction[]
}

export interface NavAnchor {
	id: string
	label: string
}

export interface CompareNavProps {
	sections: readonly NavAnchor[]
}

export interface VerdictSplitProps {
	competitorName: string
	competitorPoints: readonly string[]
	mailwomanPoints: readonly string[]
}

export interface MatrixCell {
	value: string
	detail?: string
	tone?: BadgeTone
}

export interface MatrixRow {
	topic: string
	competitor: MatrixCell
	mailwoman: MatrixCell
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

export interface ParsedChip {
	tag: string
	text: string
}

export interface AddressDiffProps {
	input: string
	competitorName: string
	chips: readonly ParsedChip[]
	competitorOutcome: string
	competitorMeta: string
	competitorTone?: BadgeTone
	mailwomanOutcome: string
	mailwomanMeta: string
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
 * Full-bleed rail hero paired with explicit Competitor → Mailwoman comparison cards.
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
						<Link to="/compare">Compare</Link>
						<span aria-hidden="true">/</span>
						<span>{competitorName}</span>
						<span className={styles.categoryPill}>{category === "hosted" ? "SaaS API" : "Self-hosted"}</span>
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
						<span className={styles.statLabel}>{stat.label}</span>
						<div className={styles.statCompareRows}>
							<div className={styles.statRowTheirs}>
								<span className={styles.statRowName}>{stat.competitorLabel}</span>
								<span className={styles.statRowValTheirs}>{stat.competitorValue}</span>
							</div>
							<div className={styles.statRowOurs}>
								<span className={styles.statRowNameOurs}>Mailwoman</span>
								<span className={styles.statRowValOurs}>{stat.mailwomanValue}</span>
							</div>
						</div>
					</div>
				))}
			</div>
		</header>
	)
}

/**
 * Clean inline jump-link row placed directly under the hero without sticky mid-page floating.
 */
export function CompareNav({ sections }: CompareNavProps): ReactNode {
	return (
		<nav className={styles.jumpBar} aria-label="On this page">
			<span className={styles.jumpLabel}>Jump to:</span>
			<ul className={styles.jumpList}>
				{sections.map((section) => (
					<li key={section.id}>
						<a href={`#${section.id}`} className={styles.jumpLink}>
							{section.label}
						</a>
					</li>
				))}
			</ul>
		</nav>
	)
}

/**
 * Two-column decision summary placing the competitor first and Mailwoman second.
 */
export function VerdictSplit({ competitorName, competitorPoints, mailwomanPoints }: VerdictSplitProps): ReactNode {
	return (
		<div className={styles.verdictGrid}>
			<section className={styles.verdictCard} aria-label={`When to choose ${competitorName}`}>
				<Heading as="h2" className={styles.verdictTitle}>
					Choose {competitorName} when…
				</Heading>
				<ul className={styles.verdictListTheirs}>
					{competitorPoints.map((point) => (
						<li key={point}>{point}</li>
					))}
				</ul>
			</section>
			<section className={clsx(styles.verdictCard, styles.verdictCardOurs)} aria-label="When to choose Mailwoman">
				<Heading as="h2" className={styles.verdictTitle}>
					Choose Mailwoman when…
				</Heading>
				<ul className={styles.verdictListOurs}>
					{mailwomanPoints.map((point) => (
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
 * Boxless three-column CSS Grid comparison matrix placing the competitor before Mailwoman.
 */
export function ComparisonMatrix({
	competitorName,
	mailwomanLabel = "Mailwoman",
	caption,
	groups,
}: ComparisonMatrixProps): ReactNode {
	return (
		<div className={styles.matrixGrid} role="table" aria-label={caption}>
			<div className={clsx(styles.matrixRow, styles.matrixHeaderRow)} role="row">
				<div className={styles.matrixHeadBlank} role="columnheader" aria-label="Topic" />
				<div className={styles.matrixHeadTheirs} role="columnheader">
					<span className={styles.matrixBrand}>{competitorName}</span>
				</div>
				<div className={styles.matrixHeadOurs} role="columnheader">
					<span className={styles.matrixBrand}>{mailwomanLabel}</span>
				</div>
			</div>
			{groups.map((group) => (
				<Fragment key={group.title}>
					<div className={styles.matrixGroupHeading} role="row">
						<div role="cell">{group.title}</div>
					</div>
					{group.rows.map((row) => (
						<div key={row.topic} className={styles.matrixRow} role="row">
							<div className={styles.matrixTopic} role="rowheader">
								{row.topic}
							</div>
							<div className={styles.matrixCellTheirs} role="cell" data-label={competitorName}>
								<span className={clsx(styles.cellVerdict, toneClass(row.competitor.tone ?? "neutral"))}>
									{row.competitor.value}
								</span>
								{row.competitor.detail != null && <span className={styles.cellDetail}>{row.competitor.detail}</span>}
							</div>
							<div className={styles.matrixCellOurs} role="cell" data-label={mailwomanLabel}>
								<span className={clsx(styles.cellVerdict, toneClass(row.mailwoman.tone ?? "positive"))}>
									{row.mailwoman.value}
								</span>
								{row.mailwoman.detail != null && <span className={styles.cellDetail}>{row.mailwoman.detail}</span>}
							</div>
						</div>
					))}
				</Fragment>
			))}
		</div>
	)
}

/**
 * Concrete messy-address example placing the competitor on the left and Mailwoman on the right.
 */
export function AddressDiff({
	input,
	competitorName,
	chips,
	competitorOutcome,
	competitorMeta,
	competitorTone = "caution",
	mailwomanOutcome,
	mailwomanMeta,
}: AddressDiffProps): ReactNode {
	return (
		<div className={styles.diffCard}>
			<div className={styles.diffInputBar}>
				<span className={styles.diffInputLabel}>Example input</span>
				<code className={styles.diffInputText}>{input}</code>
			</div>
			<div className={styles.diffColumns}>
				<div className={styles.diffPane}>
					<div className={styles.diffPaneHeader}>
						<strong>{competitorName}</strong>
						<span className={clsx(styles.diffBadge, toneClass(competitorTone))}>{competitorOutcome}</span>
					</div>
					<p className={styles.diffMeta}>{competitorMeta}</p>
				</div>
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
			</div>
		</div>
	)
}

/**
 * Two-column numbered card grid for the core reasons teams switch to Mailwoman.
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
 * Bottom action panel pairing a CLI command with conversion links.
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
					<ScheduleCallButton className="button button--secondary" label="Schedule Call" />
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
			<div className={styles.hubTopBar}>
				<div className={styles.hubFilters} role="tablist" aria-label="Filter geocoder comparisons by category">
					{(
						[
							{ id: "all", label: `All (${COMPETITORS.length})` },
							{ id: "hosted", label: `SaaS APIs (${hostedCount})` },
							{ id: "self-hosted", label: `Self-hosted (${selfHostedCount})` },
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
				<Link to="/compare/self-hosted" className={styles.hubSelfHostedLink}>
					Compare all self-hosted engines side by side →
				</Link>
			</div>

			<div className={styles.hubGrid}>
				{visible.map((entry) => (
					<Link key={entry.slug} to={`/compare/${entry.slug}`} className={styles.hubCard}>
						<div className={styles.hubCardTop}>
							<span className={styles.hubCategory}>{entry.category === "hosted" ? "SaaS API" : "Self-hosted"}</span>
							<span className={clsx(styles.hubBadge, toneClass(entry.storageTone))}>{entry.storageBadge}</span>
						</div>
						<Heading as="h3" className={styles.hubCardTitle}>
							{entry.name} vs Mailwoman
						</Heading>
						<div className={styles.hubMetricPair}>
							<span className={styles.hubMetricLabel}>{entry.metricLabel}</span>
							<div className={styles.hubMetricValues}>
								<span className={styles.hubMetricTheirs}>{entry.competitorMetric}</span>
								<span aria-hidden="true">→</span>
								<strong className={styles.hubMetricOurs}>{entry.mailwomanMetric}</strong>
							</div>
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
