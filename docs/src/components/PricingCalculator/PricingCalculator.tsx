// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Interactive monthly cost calculator comparing hosted geocoding list rates against Mailwoman.
 *
 * Competitors appear first and Mailwoman appears last, followed by the summary punchline banner.
 */

import Link from "@docusaurus/Link"
import { PRICE_MONTHLY, shopPlan } from "@mailwoman/license/product/plans"
import clsx from "clsx"
import { useId, useState, type ReactNode } from "react"

import { useAnimateOnceInView } from "../../hooks/in-view.ts"
import { monthlyCost, oldestReading, ProviderRates, type ProviderRate } from "./rates.ts"

import styles from "./styles.module.css"

const MIN_EXPONENT = 4
const MAX_EXPONENT = 8
const STEPS = 100

const MAILWOMAN_MONTHLY_USD = shopPlan("commercial-monthly-v1").unitAmount / 100

const VOLUME_PRESETS = [100_000, 500_000, 1_000_000, 5_000_000, 10_000_000] as const

/**
 * The logarithmic scale marks each power of ten between its endpoints.
 */
const RANGE_MARKERS = Array.from(
	{ length: MAX_EXPONENT - MIN_EXPONENT + 1 },
	(_, index) => (index / (MAX_EXPONENT - MIN_EXPONENT)) * STEPS
)

const toRequests = (step: number) => {
	const raw = 10 ** (MIN_EXPONENT + (step / STEPS) * (MAX_EXPONENT - MIN_EXPONENT))
	// The slider rounds to two digits so users can enter the values by hand.
	const magnitude = 10 ** Math.max(0, Math.floor(Math.log10(raw)) - 1)

	return Math.round(raw / magnitude) * magnitude
}

const toStep = (requests: number) =>
	Math.round(((Math.log10(Math.max(requests, 1)) - MIN_EXPONENT) / (MAX_EXPONENT - MIN_EXPONENT)) * STEPS)

const count = new Intl.NumberFormat("en-US")
const compactCount = new Intl.NumberFormat("en-US", { notation: "compact" })
const dollars = new Intl.NumberFormat("en-US", { style: "currency", currency: "USD", maximumFractionDigits: 0 })

export interface PricingCalculatorProps {
	/**
	 * Optional subset of provider IDs from `ProviderRates` to display.
	 */
	providerIDs?: readonly string[]
	/**
	 * Initial monthly lookup volume (defaults to 1,000,000).
	 */
	defaultRequests?: number
	/**
	 * Hides self-referential compare links when embedded inside a competitor comparison page.
	 */
	compact?: boolean
	/**
	 * Omits the inline pricing-sources footnote list when the host page renders `PricingSources` separately.
	 */
	hideSources?: boolean
	/**
	 * Optional anchor ID prefix so `†` links jump to a separately rendered `PricingSources` list.
	 */
	sourcesAnchorID?: string
}

/**
 * Renders the dated list-rate citations and disclaimer for `PricingCalculator`.
 */
export function PricingSources({
	rates = ProviderRates,
	anchorID = "pricing-sources",
}: {
	rates?: readonly ProviderRate[]
	anchorID?: string
}): ReactNode {
	return (
		<div className={styles.standaloneSources}>
			<ul className={styles.sources} aria-label="Pricing sources">
				{rates.map((rate) => (
					<li key={rate.id} id={`${anchorID}-${rate.id}`}>
						<span aria-hidden="true">† </span>
						<a href={rate.sourceURL} rel="noopener">
							{rate.provider} · {rate.product}
						</a>
						{` — list rate, read ${rate.retrievedOn}.`}
					</li>
				))}
			</ul>
			<p className={styles.fine}>
				Estimates use the cited list prices (oldest source: {oldestReading(rates)}). Credits, taxes, and negotiated
				rates are excluded.
			</p>
		</div>
	)
}

type CalculatorView = "geocoding" | "validation-storage" | "all"

const VIEW_TABS: readonly { id: CalculatorView; label: string }[] = [
	{ id: "geocoding", label: "Geocoding APIs" },
	{ id: "validation-storage", label: "Validation & permanent storage" },
	{ id: "all", label: "All providers" },
]

export const PricingCalculator = ({
	providerIDs,
	defaultRequests = 1_000_000,
	compact = false,
	hideSources = false,
	sourcesAnchorID,
}: PricingCalculatorProps = {}): ReactNode => {
	const [requests, setRequests] = useState(defaultRequests)
	const [view, setView] = useState<CalculatorView>("geocoding")
	// The handle retains its raw position because distinct positions can round to the same request count.
	const [rangeStep, setRangeStep] = useState(() => Math.min(STEPS, Math.max(0, toStep(defaultRequests))))
	const [pulseCount, setPulseCount] = useState(0)
	const { ref: tableRef, hasEntered } = useAnimateOnceInView(650)
	const inputID = useId()
	const rangeID = useId()
	const generatedSourcesID = useId()
	const sourcesID = sourcesAnchorID ?? generatedSourcesID

	const visibleRates =
		providerIDs != null
			? ProviderRates.filter((rate) => providerIDs.includes(rate.id))
			: view === "all"
				? ProviderRates
				: view === "validation-storage"
					? ProviderRates.filter((rate) => rate.category === "validation" || rate.allowsPermanentStorage === true)
					: ProviderRates.filter((rate) => rate.category === "geocoding")

	const rows = visibleRates.map((rate) => {
		const cost = monthlyCost(rate, requests)

		return {
			rate,
			cost,
			monthlySavings: typeof cost === "number" ? cost - MAILWOMAN_MONTHLY_USD : null,
		}
	})

	const numericCosts = rows.map((row) => row.cost).filter((cost): cost is number => typeof cost === "number")
	const maxCost = Math.max(MAILWOMAN_MONTHLY_USD, ...numericCosts)

	const headlineRow =
		rows.length === 1
			? rows[0]
			: (rows.find((row) => row.rate.id === "google-geocoding-api") ??
				rows.find((row) => row.rate.id === "google-address-validation") ??
				rows.find((row) => typeof row.monthlySavings === "number" && row.monthlySavings > 0))

	const updateVolume = (nextRequests: number, nextStep: number) => {
		if (nextRequests > requests && RANGE_MARKERS.some((marker) => rangeStep < marker && nextStep >= marker)) {
			setPulseCount((current) => current + 1)
		}

		setRequests(nextRequests)
		setRangeStep(nextStep)
	}

	const selectPreset = (preset: number) => {
		updateVolume(preset, Math.min(STEPS, Math.max(0, toStep(preset))))
	}

	const barWidth = (cost: number) => {
		if (!hasEntered || maxCost <= 0 || cost <= 0) return "0%"

		return `${Math.max(4, Math.round((cost / maxCost) * 100))}%`
	}

	return (
		<div ref={tableRef} className={clsx(styles.calculator, compact && styles.calculatorCompact)}>
			<div className={styles.controls}>
				<div className={styles.controlsHeader}>
					<label htmlFor={inputID} className={styles.label}>
						Monthly address lookups
					</label>
					<div className={styles.presets} role="group" aria-label="Common monthly lookup volumes">
						{VOLUME_PRESETS.map((preset) => (
							<button
								key={preset}
								type="button"
								className={clsx(styles.presetButton, requests === preset && styles.presetButtonActive)}
								aria-pressed={requests === preset}
								onClick={() => selectPreset(preset)}
							>
								{compactCount.format(preset)}
							</button>
						))}
					</div>
				</div>
				<input
					id={inputID}
					className={styles.number}
					type="number"
					min={0}
					step={100}
					value={requests}
					onChange={(event) => {
						const nextRequests = Math.max(0, Number(event.target.value) || 0)

						updateVolume(nextRequests, Math.min(STEPS, Math.max(0, toStep(nextRequests))))
					}}
				/>
				<input
					id={rangeID}
					aria-label="Monthly address lookups, logarithmic scale"
					aria-valuetext={`${count.format(requests)} addresses per month`}
					className={styles.range}
					type="range"
					list={`${rangeID}-markers`}
					min={0}
					max={STEPS}
					step={1}
					value={rangeStep}
					onChange={(event) => {
						const nextStep = Number(event.target.value)

						updateVolume(toRequests(nextStep), nextStep)
					}}
				/>
				<datalist id={`${rangeID}-markers`}>
					{RANGE_MARKERS.map((marker) => (
						<option key={marker} value={marker} />
					))}
				</datalist>
				<div className={styles.scale} aria-hidden="true">
					{RANGE_MARKERS.map((marker) => (
						<span key={marker} style={{ left: `${(marker / STEPS) * 100}%` }}>
							{compactCount.format(toRequests(marker))}
						</span>
					))}
				</div>
				{providerIDs == null && (
					<div className={styles.viewTabs} role="tablist" aria-label="Filter provider category">
						{VIEW_TABS.map((tab) => (
							<button
								key={tab.id}
								type="button"
								role="tab"
								aria-selected={view === tab.id}
								className={clsx(styles.viewTab, view === tab.id && styles.viewTabActive)}
								onClick={() => setView(tab.id)}
							>
								{tab.label}
							</button>
						))}
					</div>
				)}
			</div>

			<table className={styles.table}>
				<thead>
					<tr>
						<th scope="col">Provider</th>
						<th scope="col" className={styles.barCol}>
							Relative monthly bill
						</th>
						<th scope="col" className={styles.amount}>
							Monthly cost (USD)
						</th>
					</tr>
				</thead>
				<tbody aria-live="polite">
					{rows.map(({ rate, cost }) => (
						<tr key={rate.id}>
							<th scope="row">
								<span className={styles.providerRow}>
									<span className={styles.provider}>{rate.provider}</span>
									<span className={styles.attrPill}>{rate.storageBadge}</span>
									{!compact && rate.comparePath != null && (
										<Link to={rate.comparePath} className={styles.compareLink}>
											Compare →
										</Link>
									)}
								</span>
								<span className={styles.product}>
									{rate.product} · {rate.note}
									<sup>
										<a
											href={`#${sourcesID}-${rate.id}`}
											className={styles.sourceMarker}
											aria-label={`Pricing source for ${rate.provider}, ${rate.product}`}
											title={`List rate, read ${rate.retrievedOn}`}
										>
											†
										</a>
									</sup>
								</span>
							</th>
							<td className={styles.barCol}>
								{typeof cost === "number" ? (
									<div className={styles.barTrack} aria-hidden="true">
										<div className={styles.barFill} style={{ width: barWidth(cost) }} />
									</div>
								) : (
									<span className={styles.quoteDash}>Custom tier</span>
								)}
							</td>
							<td className={styles.amount}>
								{typeof cost === "number" ? (
									<span key={pulseCount} className={clsx(styles.price, pulseCount > 0 && styles.pricePulse)}>
										{dollars.format(cost)}
									</span>
								) : (
									<span className={styles.quoteText}>Quote on request</span>
								)}
							</td>
						</tr>
					))}
				</tbody>
				<tfoot className={styles.stickyFooter} aria-live="polite">
					<tr className={styles.ours}>
						<th scope="row">
							<span className={styles.providerRow}>
								<span className={styles.provider}>Mailwoman</span>
								<span className={styles.attrPillOurs}>Permanent storage · Local PII · Neural parser</span>
							</span>
							<span className={styles.product}>
								Commercial license, unlimited lookups (&lt; 250 employees &amp; &lt; $10M revenue; excludes hosting
								&amp; data)
							</span>
						</th>
						<td className={styles.barCol}>
							<div className={styles.barTrack} aria-hidden="true">
								<div className={styles.barFillOurs} style={{ width: barWidth(MAILWOMAN_MONTHLY_USD) }} />
							</div>
						</td>
						<td className={styles.amount}>
							<span key={pulseCount} className={clsx(styles.price, pulseCount > 0 && styles.pricePulse)}>
								{PRICE_MONTHLY}
							</span>
						</td>
					</tr>
				</tfoot>
			</table>

			{headlineRow != null && (
				<div className={styles.summaryBanner} aria-live="polite">
					{typeof headlineRow.monthlySavings === "number" && headlineRow.monthlySavings > 0 ? (
						<>
							<span className={styles.summaryLabel}>
								At {count.format(requests)} lookups/month vs. {headlineRow.rate.provider}
							</span>
							<strong className={styles.summaryFigure}>
								Save {dollars.format(headlineRow.monthlySavings)}/mo ({dollars.format(headlineRow.monthlySavings * 12)}
								/yr)
							</strong>
						</>
					) : headlineRow.cost == null ? (
						<>
							<span className={styles.summaryLabel}>
								At {count.format(requests)} lookups/month, {headlineRow.rate.provider} requires a custom sales quote
							</span>
							<strong className={styles.summaryFigure}>Mailwoman stays {PRICE_MONTHLY}/mo</strong>
						</>
					) : (
						<>
							<span className={styles.summaryLabel}>
								At {count.format(requests)} lookups/month, {headlineRow.rate.provider} lists at{" "}
								{dollars.format(headlineRow.cost)}/mo (with {headlineRow.rate.storageBadge.toLowerCase()})
							</span>
							<strong className={styles.summaryFigure}>
								Mailwoman is Free (AGPL) or {PRICE_MONTHLY}/mo · permanent storage &amp; local VPC/browser runtime
							</strong>
						</>
					)}
				</div>
			)}

			{!hideSources && (
				<>
					<ul className={styles.sources} aria-label="Pricing sources">
						{visibleRates.map((rate) => (
							<li key={rate.id} id={`${sourcesID}-${rate.id}`}>
								<span aria-hidden="true">† </span>
								<a href={rate.sourceURL} rel="noopener">
									{rate.provider} · {rate.product}
								</a>
								{` — list rate, read ${rate.retrievedOn}.`}
							</li>
						))}
					</ul>

					<p className={styles.fine}>
						Estimates use the cited list prices (oldest source: {oldestReading(visibleRates)}). Credits, taxes, and
						negotiated rates are excluded.
					</p>
				</>
			)}
		</div>
	)
}
