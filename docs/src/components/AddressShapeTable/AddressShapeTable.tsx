// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Interactive per-country ordered address-shape frequency table.
 *
 *   Reads the generated dataset from `docs/static/data/address-shape-frequencies.json`
 *   and displays training exposure beside corpus train-split availability in separate columns.
 */

import rawDataset from "@site/static/data/address-shape-frequencies.json"
import { type ReactNode, useId, useMemo, useState } from "react"

import styles from "./styles.module.css"

const INITIAL_VISIBLE_ROWS = 100

/**
 * Smallest non-zero percentage shown at two decimal places before falling back to `<0.01%`.
 */
const MIN_DISPLAYED_PERCENT = 0.01

type SortColumn = "shape" | "trainingRows" | "trainingShare" | "corpusRows" | "corpusShare"

type SortDirection = "asc" | "desc"

type PresenceFilter = "all" | "training" | "corpus-only" | "training-only"

interface CountryEntry {
	code: string
	name: string
	trainingRows: number
	trainingGlobalShare: number
	trainingDistinctShapes: number
	corpusRows: number | null
	corpusGlobalShare: number | null
	corpusDistinctShapes: number | null
	shapes: ReadonlyArray<ReadonlyArray<number | null>>
}

interface ShapeDataset {
	training: {
		consumedRows: number
	}
	corpus: {
		trainRows: number
	} | null
	shapes: readonly string[]
	countries: readonly CountryEntry[]
}

interface CountryShapeRow {
	shape: string
	trainingRows: number
	trainingShare: number | null
	corpusRows: number | null
	corpusShare: number | null
}

const dataset: ShapeDataset = rawDataset

function formatCount(value: number | null): string {
	return value == null ? "Unavailable" : value.toLocaleString("en-US")
}

function formatShare(rows: number | null, denominator: number | null): string {
	if (rows == null || denominator == null) return "Unavailable"

	if (denominator === 0) return "—"

	if (rows === 0) return "0.00%"

	const pct = (100 * rows) / denominator

	return pct < MIN_DISPLAYED_PERCENT ? "<0.01%" : `${pct.toFixed(2)}%`
}

function compareNullableNumbers(left: number | null, right: number | null, direction: SortDirection): number {
	if (left == null && right == null) return 0

	if (left == null) return 1

	if (right == null) return -1

	return direction === "asc" ? left - right : right - left
}

function compareRows(
	left: CountryShapeRow,
	right: CountryShapeRow,
	sortColumn: SortColumn,
	sortDirection: SortDirection
): number {
	let primary: number

	if (sortColumn === "shape") {
		primary = sortDirection === "asc" ? left.shape.localeCompare(right.shape) : right.shape.localeCompare(left.shape)
	} else if (sortColumn === "trainingRows") {
		primary = compareNullableNumbers(left.trainingRows, right.trainingRows, sortDirection)
	} else if (sortColumn === "trainingShare") {
		primary = compareNullableNumbers(left.trainingShare, right.trainingShare, sortDirection)
	} else if (sortColumn === "corpusRows") {
		primary = compareNullableNumbers(left.corpusRows, right.corpusRows, sortDirection)
	} else {
		primary = compareNullableNumbers(left.corpusShare, right.corpusShare, sortDirection)
	}

	if (primary !== 0) return primary

	return right.trainingRows - left.trainingRows || left.shape.localeCompare(right.shape)
}

/**
 * Filterable and sortable per-country table showing realized training exposure and corpus availability.
 */
export default function AddressShapeTable(): ReactNode {
	const defaultCode = dataset.countries[0]?.code ?? ""
	const [selectedCode, setSelectedCode] = useState(defaultCode)
	const [shapeFilter, setShapeFilter] = useState("")
	const [presence, setPresence] = useState<PresenceFilter>("all")
	const [sortColumn, setSortColumn] = useState<SortColumn>("trainingRows")
	const [sortDirection, setSortDirection] = useState<SortDirection>("desc")
	const [showAll, setShowAll] = useState(false)

	const countryID = useId()
	const filterID = useId()
	const presenceID = useId()

	const country = useMemo(
		() => dataset.countries.find((entry) => entry.code === selectedCode) ?? dataset.countries[0] ?? null,
		[selectedCode]
	)

	const rows = useMemo<CountryShapeRow[]>(() => {
		if (!country) return []

		const query = shapeFilter.trim().toLowerCase()
		const list: CountryShapeRow[] = []

		for (const tuple of country.shapes) {
			const shapeIndex = tuple[0]
			const trainingRows = tuple[1] ?? 0
			const corpusRows = tuple[2] ?? null

			if (shapeIndex == null) continue

			const shape = dataset.shapes[shapeIndex] ?? ""

			if (query && !shape.toLowerCase().includes(query)) continue

			if (presence === "training" && trainingRows === 0) continue

			if (presence === "corpus-only" && !(trainingRows === 0 && (corpusRows ?? 0) > 0)) continue

			if (presence === "training-only" && !(trainingRows > 0 && corpusRows === 0)) continue

			list.push({
				shape,
				trainingRows,
				trainingShare: country.trainingRows > 0 ? trainingRows / country.trainingRows : null,
				corpusRows,
				corpusShare:
					corpusRows != null && country.corpusRows != null && country.corpusRows > 0
						? corpusRows / country.corpusRows
						: null,
			})
		}

		return list.toSorted((left, right) => compareRows(left, right, sortColumn, sortDirection))
	}, [country, presence, shapeFilter, sortColumn, sortDirection])

	if (!country) {
		return <p>No country shape counts are available in the dataset.</p>
	}

	const visibleRows = showAll ? rows : rows.slice(0, INITIAL_VISIBLE_ROWS)

	const toggleSort = (column: SortColumn): void => {
		if (sortColumn === column) {
			setSortDirection((current) => (current === "desc" ? "asc" : "desc"))
		} else {
			setSortColumn(column)
			setSortDirection(column === "shape" ? "asc" : "desc")
		}
	}

	const ariaSortFor = (column: SortColumn): "ascending" | "descending" | "none" => {
		if (sortColumn !== column) return "none"

		return sortDirection === "asc" ? "ascending" : "descending"
	}

	const indicatorFor = (column: SortColumn): string => {
		if (sortColumn !== column) return "↕"

		return sortDirection === "asc" ? "▲" : "▼"
	}

	return (
		<div className={styles.wrapper}>
			<div className={styles.controls}>
				<div className={styles.field}>
					<label htmlFor={countryID}>Country</label>
					<select
						id={countryID}
						className={styles.select}
						value={country.code}
						onChange={(event) => {
							setSelectedCode(event.target.value)
							setShowAll(false)
						}}
					>
						{dataset.countries.map((entry) => (
							<option key={entry.code} value={entry.code}>
								{entry.code} — {entry.name} ({entry.trainingRows.toLocaleString("en-US")} train)
							</option>
						))}
					</select>
				</div>

				<div className={styles.field}>
					<label htmlFor={filterID}>Filter ordered shape</label>
					<input
						id={filterID}
						type="search"
						className={styles.search}
						value={shapeFilter}
						placeholder="e.g. postcode, venue"
						onChange={(event) => {
							setShapeFilter(event.target.value)
							setShowAll(false)
						}}
					/>
				</div>

				<div className={styles.field}>
					<label htmlFor={presenceID}>Stage presence</label>
					<select
						id={presenceID}
						className={styles.select}
						value={presence}
						onChange={(event) => {
							setPresence(event.target.value as PresenceFilter)
							setShowAll(false)
						}}
					>
						<option value="all">All recorded shapes</option>
						<option value="training">Observed in training</option>
						<option value="corpus-only">Corpus only (0 training rows)</option>
						<option value="training-only">Training only (0 corpus rows)</option>
					</select>
				</div>
			</div>

			<div className={styles.summary} aria-live="polite">
				<div className={styles.summaryItem}>
					<span className={styles.summaryLabel}>Selected country</span>
					<span>
						<strong>{country.name}</strong> (<code>{country.code}</code>)
					</span>
				</div>
				<div className={styles.summaryItem}>
					<span className={styles.summaryLabel}>Training exposure denominator</span>
					<span>
						{country.trainingRows.toLocaleString("en-US")} rows (
						{formatShare(country.trainingRows, dataset.training.consumedRows)} of run,{" "}
						{country.trainingDistinctShapes.toLocaleString("en-US")} shapes)
					</span>
				</div>
				<div className={styles.summaryItem}>
					<span className={styles.summaryLabel}>Corpus availability denominator</span>
					<span>
						{dataset.corpus != null && country.corpusRows != null
							? `${country.corpusRows.toLocaleString("en-US")} rows (${formatShare(country.corpusRows, dataset.corpus.trainRows)} of corpus, ${(country.corpusDistinctShapes ?? 0).toLocaleString("en-US")} shapes)`
							: "Unavailable"}
					</span>
				</div>
			</div>

			<div className={styles.tableScroll}>
				<table>
					<thead>
						<tr>
							<th className={styles.shapeCell} aria-sort={ariaSortFor("shape")}>
								<button type="button" className={styles.sortButton} onClick={() => toggleSort("shape")}>
									Ordered shape
									<span aria-hidden="true" className={styles.indicator}>
										{indicatorFor("shape")}
									</span>
								</button>
							</th>
							<th className={styles.numeric} aria-sort={ariaSortFor("trainingRows")}>
								<button type="button" className={styles.sortButton} onClick={() => toggleSort("trainingRows")}>
									Training rows
									<span aria-hidden="true" className={styles.indicator}>
										{indicatorFor("trainingRows")}
									</span>
								</button>
							</th>
							<th className={styles.numeric} aria-sort={ariaSortFor("trainingShare")}>
								<button type="button" className={styles.sortButton} onClick={() => toggleSort("trainingShare")}>
									Training share
									<span aria-hidden="true" className={styles.indicator}>
										{indicatorFor("trainingShare")}
									</span>
								</button>
							</th>
							<th className={styles.numeric} aria-sort={ariaSortFor("corpusRows")}>
								<button type="button" className={styles.sortButton} onClick={() => toggleSort("corpusRows")}>
									Corpus rows
									<span aria-hidden="true" className={styles.indicator}>
										{indicatorFor("corpusRows")}
									</span>
								</button>
							</th>
							<th className={styles.numeric} aria-sort={ariaSortFor("corpusShare")}>
								<button type="button" className={styles.sortButton} onClick={() => toggleSort("corpusShare")}>
									Corpus share
									<span aria-hidden="true" className={styles.indicator}>
										{indicatorFor("corpusShare")}
									</span>
								</button>
							</th>
						</tr>
					</thead>
					<tbody>
						{!visibleRows.length ? (
							<tr>
								<td colSpan={5}>No ordered shapes match the active filters for {country.code}.</td>
							</tr>
						) : (
							visibleRows.map((row) => (
								<tr key={row.shape}>
									<td className={styles.shapeCell}>
										<code>{row.shape}</code>
									</td>
									<td className={styles.numeric}>{formatCount(row.trainingRows)}</td>
									<td className={styles.numeric}>{formatShare(row.trainingRows, country.trainingRows)}</td>
									<td className={styles.numeric}>{formatCount(row.corpusRows)}</td>
									<td className={styles.numeric}>{formatShare(row.corpusRows, country.corpusRows)}</td>
								</tr>
							))
						)}
					</tbody>
				</table>
			</div>

			<div className={styles.footer}>
				<span>
					Showing {visibleRows.length.toLocaleString("en-US")} of {rows.length.toLocaleString("en-US")} matching shapes
					for {country.code} ({country.shapes.length.toLocaleString("en-US")} recorded in total).
				</span>
				{!showAll && rows.length > INITIAL_VISIBLE_ROWS ? (
					<button type="button" className={styles.moreButton} onClick={() => setShowAll(true)}>
						Show all {rows.length.toLocaleString("en-US")} shapes
					</button>
				) : null}
				<a href="/data/address-shape-frequencies.json" download>
					Download full counts JSON
				</a>
			</div>
		</div>
	)
}
