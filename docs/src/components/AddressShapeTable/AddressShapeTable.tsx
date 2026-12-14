// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import rawDataset from "@site/static/data/address-shape-frequencies.json"
import { Fragment, useMemo, useState } from "react"

import { useAnimateOnceInView } from "../../hooks/in-view.ts"
import {
	cumulativeShares,
	decodeCountryShapes,
	displayGap,
	displayPercent,
	rankGlobalShapes,
	type ShapeCounts,
	type StageTotals,
	shapeShares,
} from "./counts.ts"
import CumulativeChart from "./CumulativeChart.tsx"
import ShareComparison from "./ShareComparison.tsx"

import styles from "./styles.module.css"

const PAGE_SIZE = 25

const dataset: {
	training: { consumedRows: number }
	corpus: { trainRows: number } | null
	topGlobalLimit: number
	topGlobal: readonly ShapeCounts[]
	shapes: readonly string[]
	countries: readonly (StageTotals & { code: string; name: string; shapes: readonly (readonly (number | null)[])[] })[]
} = rawDataset

type SortKey = "shape" | "trainingRows" | "corpusRows" | "gap"

type Presence = "all" | "training" | "training-only" | "corpus-only"

function formatCount(count: number | null | undefined) {
	return count == null ? "Unavailable" : count.toLocaleString("en-US")
}

function ShapeSequence({ shape }: { shape: string }) {
	const parts = shape.split(/\s*(?:->|→)\s*/).filter((part) => part.length > 0)

	return (
		<span className={styles.shapeTokens}>
			{parts.map((part, index) => (
				<Fragment key={`${part}-${index}`}>
					{index > 0 && (
						<span className={styles.shapeArrow} aria-hidden="true">
							→
						</span>
					)}
					<code className={styles.shapeChip}>{part.replaceAll("_", " ")}</code>
				</Fragment>
			))}
		</span>
	)
}

function globalCounts(): ShapeCounts[] {
	const rows: ShapeCounts[] = dataset.shapes.map((shape) => ({
		shape,
		trainingRows: 0,
		trainingCountries: 0,
		corpusRows: dataset.corpus ? 0 : null,
		corpusCountries: dataset.corpus ? 0 : null,
	}))

	const lookup = new Map(rows.map((row) => [row.shape, row]))

	for (const country of dataset.countries) {
		for (const counts of decodeCountryShapes(country.shapes, dataset.shapes)) {
			const row = lookup.get(counts.shape)!
			row.trainingRows += counts.trainingRows

			if (counts.trainingRows > 0) {
				row.trainingCountries!++
			}

			if (counts.corpusRows == null) {
				row.corpusRows = null
				row.corpusCountries = null
			} else if (row.corpusRows != null) {
				row.corpusRows += counts.corpusRows

				if (counts.corpusRows > 0) {
					row.corpusCountries!++
				}
			}
		}
	}

	return rankGlobalShapes(dataset.topGlobal, rows)
}

export default function AddressShapeTable({ global = false }: { global?: boolean }) {
	const [code, setCode] = useState(dataset.countries[0]?.code ?? "")
	const [query, setQuery] = useState("")
	const [presence, setPresence] = useState<Presence>("all")
	const [sort, setSort] = useState<SortKey>("trainingRows")
	const [descending, setDescending] = useState(true)
	const [page, setPage] = useState(0)
	const { ref: tableRef, hasEntered } = useAnimateOnceInView(650)
	const country = dataset.countries.find((entry) => entry.code === code)
	const place = global ? "All countries" : (country?.name ?? "No country")
	const trainingRows = global ? dataset.training.consumedRows : (country?.trainingRows ?? 0)
	const corpusRows = global ? (dataset.corpus?.trainRows ?? null) : (country?.corpusRows ?? null)

	const data = useMemo(() => {
		const totals = { trainingRows, corpusRows }
		const counts = global ? globalCounts() : decodeCountryShapes(country?.shapes ?? [], dataset.shapes)

		const rows = counts.map((row, index) => ({
			...shapeShares(row, totals),
			rank: row.trainingRows ? index + 1 : null,
		}))

		let maximum = 0

		for (const row of rows) {
			maximum = Math.max(maximum, row.training ?? 0, row.corpus ?? 0)
		}

		const points = cumulativeShares(global ? dataset.topGlobal : counts, totals, global ? dataset.topGlobalLimit : 50)

		return { rows, maximum, points }
	}, [global, country, trainingRows, corpusRows])

	const filtered = useMemo(() => {
		const term = query.trim().toLowerCase()

		return data.rows
			.filter(
				(row) =>
					row.shape.toLowerCase().includes(term) &&
					(presence === "all" ||
						(presence === "training" && row.trainingRows > 0) ||
						(presence === "training-only" && row.trainingRows > 0 && row.corpusRows === 0) ||
						(presence === "corpus-only" && row.trainingRows === 0 && (row.corpusRows ?? 0) > 0))
			)
			.toSorted((a, b) => {
				const dir = descending ? -1 : 1

				if (sort === "shape") return dir * a.shape.localeCompare(b.shape)

				const left = a[sort],
					right = b[sort]

				if (left == null || right == null) return Number(left == null) - Number(right == null)

				return dir * (sort === "gap" ? Math.abs(left) - Math.abs(right) : left - right)
			})
	}, [data, query, presence, sort, descending])

	function sortHeading(key: SortKey, label: string) {
		return (
			<th scope="col" aria-sort={sort === key ? (descending ? "descending" : "ascending") : undefined}>
				<button
					type="button"
					className={styles.sortButton}
					onClick={() => {
						setDescending(sort === key ? !descending : key !== "shape")
						setSort(key)
						setPage(0)
					}}
				>
					{label} <span aria-hidden="true">{sort !== key ? "↕" : descending ? "↓" : "↑"}</span>
				</button>
			</th>
		)
	}

	const offset = page * PAGE_SIZE

	return (
		<div className={styles.wrapper}>
			{!global && (
				<label className={styles.field}>
					Country
					<select
						value={code}
						onChange={(e) => {
							setCode(e.target.value)
							setPage(0)
						}}
					>
						{dataset.countries.map((entry) => (
							<option value={entry.code} key={entry.code}>
								{entry.code} — {entry.name}
							</option>
						))}
					</select>
				</label>
			)}
			<CumulativeChart place={place} points={data.points} hasCorpus={corpusRows != null} />
			<div className={styles.controls}>
				<label className={styles.field}>
					Search ordered shapes
					<input
						type="search"
						value={query}
						placeholder="e.g. postcode"
						onChange={(e) => {
							setQuery(e.target.value)
							setPage(0)
						}}
					/>
				</label>
				<label className={styles.field}>
					Stage presence
					<select
						value={presence}
						onChange={(e) => {
							setPresence(e.target.value as Presence)
							setPage(0)
						}}
					>
						<option value="all">All shapes</option>
						<option value="training">Observed in training</option>
						<option value="training-only">Training only</option>
						<option value="corpus-only">Corpus only</option>
					</select>
				</label>
			</div>
			<div ref={tableRef} className={styles.tableScroll}>
				<table className={styles.counts}>
					<caption>
						{place}: {formatCount(trainingRows)} training presentations; {formatCount(corpusRows)} corpus rows. Bars
						share a scale from 0% to {displayPercent(data.maximum)}. Gap is training minus corpus, sorted by magnitude.
					</caption>
					<thead>
						<tr>
							{sortHeading("shape", "Ordered shape")}
							{sortHeading("trainingRows", "Training")}
							{sortHeading("corpusRows", "Corpus")}
							{sortHeading("gap", "Gap (pp)")}
						</tr>
					</thead>
					<tbody>
						{filtered.slice(offset, offset + PAGE_SIZE).map((row) => (
							<tr key={row.shape}>
								<th scope="row" className={styles.shapeCell}>
									{row.rank != null && <span className={styles.rankTag}>#{row.rank}</span>}
									<ShapeSequence shape={row.shape} />
								</th>
								{(["training", "corpus"] as const).map((stage) => (
									<td key={stage} className={styles.numeric}>
										<ShareComparison
											stage={stage}
											value={row[stage]}
											maximum={data.maximum}
											available={row[`${stage}Rows`] != null}
											revealed={hasEntered}
										/>
										<small className={styles.rowMeta}>
											{formatCount(row[`${stage}Rows`])} rows
											{global && <> · {formatCount(row[`${stage}Countries`])} countries</>}
										</small>
									</td>
								))}
								<td className={styles.numeric}>
									<span className={styles.gapValue}>{displayGap(row.gap)}</span>
								</td>
							</tr>
						))}
						{!filtered.length && (
							<tr>
								<td colSpan={4}>No shapes match these filters for {place}.</td>
							</tr>
						)}
					</tbody>
				</table>
			</div>
			<div className={styles.footer}>
				<span aria-live="polite">
					{filtered.length ? `${offset + 1}–${Math.min(offset + PAGE_SIZE, filtered.length)} of ` : ""}
					{formatCount(filtered.length)} matching shapes
				</span>
				{filtered.length > PAGE_SIZE && (
					<span>
						<button type="button" disabled={!page} onClick={() => setPage(page - 1)}>
							Previous
						</button>{" "}
						<button type="button" disabled={offset + PAGE_SIZE >= filtered.length} onClick={() => setPage(page + 1)}>
							Next
						</button>
					</span>
				)}
			</div>
		</div>
	)
}
