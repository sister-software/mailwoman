// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Coordinate-free text-only Korean corpus builder for `도로명주소 한글 주소DB`
 * (`ALLMTCHG`, product ID `8`, `data.go.kr` `15050417`) and optional `영문도로명주소DB`
 * (`RN_ENG`, product ID `2`, `data.go.kr` `15050414`).
 *
 * Neither input contains spatial coordinates (`no lat/lon/x/y`).
 * This recipe performs no coordinate projection, omits `lon`/`lat` fields on board rows,
 * and incurs zero `DataResidency` exposure under `도로명주소법 제25조 제10항`.
 *
 * It retires the 2017 OpenAddresses `korea-feb2017.zip` (`entrc_*.txt`) text lineage.
 */

import { pySum } from "@mailwoman/core/math/numeric"
import { SeededRandom } from "@mailwoman/core/math/random"
import { countInto, mostCommon } from "@mailwoman/core/math/stats"
import { compareByScalarValue } from "@mailwoman/core/strings/compare"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { directoryHasEntries } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { orderedJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilderLike, resolvePath } from "path-ts"

import {
	type CJKRecord,
	type CJKSplitReport,
	CJKStatsSample,
	type CoverageStats,
	coverageStats,
	muniBucket,
	nextSelection,
	readLabelSetTags,
	sealCharVocab,
	selectExact,
	verifyCJKRecord,
	waterFillQuotas,
	writeCJKSplit,
} from "#sdk/cjk/builder"
import { type JusoEnglishRow, readJusoEnglishRows } from "#sdk/kr/adapters/juso/english-rows"
import { type JusoLabelRow, parenthetical, readJusoLabelRows } from "#sdk/kr/adapters/juso/label-rows"
import {
	availableKRRegisters,
	chooseKREnglishRegister,
	chooseKRRegister,
	chooseShortRegion,
	KR_CORPUS_SOURCE,
	KR_ENGLISH_REGISTER_WEIGHTS,
	KR_LABEL_SET_NAME,
	KR_REGISTER_WEIGHTS,
	krEnglishIneligibility,
	krHoldoutKey,
	krIneligibility,
	renderKREnglishRow,
	renderKRRow,
} from "#tools/kr/corpus/rows"

const MAX_DROP_RATE = 0.02

/**
 * Options for {@linkcode buildKRTextCorpus}.
 */
export interface KRTextCorpusOptions {
	jusoZip: PathBuilderLike
	englishZip?: PathBuilderLike
	outDir: PathBuilderLike
	trainRows: number
	valRows: number
	boardRows: number
	englishTrainRows?: number
	englishValRows?: number
	boardBucketMin: number
	rowsPerPart: number
	statsSamplePerPart: number
	countryFraction: number
	maxFieldChars: number
	maxRowsPerRegion?: number
	seed: number
	force: boolean
}

/**
 * Build report serialized to `build-report.json` by {@linkcode buildKRTextCorpus}.
 */
export interface KRTextCorpusReport {
	coordinate_free: true
	seed: number
	juso_zip: string
	juso_zip_sha256: string
	english_zip: string | null
	english_zip_sha256: string | null
	label_set: string
	source: string
	eligible_rows_scanned: number
	english_eligible_rows_scanned: number
	dropped_at_source: ReadonlyMap<string, number>
	english_dropped_at_source: ReadonlyMap<string, number>
	per_region_cap: number
	regions_train: number
	board_bucket_min: number
	board_sigungu: number
	board_rows: number
	registers: ReadonlyMap<string, number>
	char_vocab_size: number
	fractions: { country: number }
	register_weights: ReadonlyMap<string, number>
	splits: ReadonlyMap<string, CJKSplitReport>
	board_coverage: CoverageStats
}

async function surveyKoreanRegister(options: KRTextCorpusOptions, labelRows: () => AsyncIterable<JusoLabelRow>) {
	const poolCounts = new Map<string, number>()
	const dropped = new Map<string, number>()
	let boardCount = 0
	let scanned = 0

	for await (const row of labelRows()) {
		const reason = krIneligibility(row, options.maxFieldChars)

		if (reason) {
			countInto(dropped, reason)

			continue
		}

		scanned += 1

		if (muniBucket(krHoldoutKey(row.region, row.sigungu)) >= options.boardBucketMin) {
			boardCount += 1
		} else {
			countInto(poolCounts, row.region)
		}
	}

	const droppedTotal = pySum(dropped.values())
	const dropRate = droppedTotal / Math.max(scanned + droppedTotal, 1)

	if (dropRate > MAX_DROP_RATE) {
		throw new Error(
			`register drop rate ${dropRate.toFixed(4)} exceeds 2% — the eligibility filter no longer fits the data`
		)
	}

	return { poolCounts, dropped, boardCount, scanned }
}

async function selectEnglishRecords(
	options: KRTextCorpusOptions,
	rng: SeededRandom,
	tagSet: ReadonlySet<string>,
	registerCounts: Map<string, number>
): Promise<{
	train: CJKRecord[]
	val: CJKRecord[]
	scanned: number
	dropped: Map<string, number>
}> {
	const dropped = new Map<string, number>()

	if (!options.englishZip) {
		return { train: [], val: [], scanned: 0, dropped }
	}

	const englishTrainTarget = options.englishTrainRows ?? 0
	const englishValTarget = options.englishValRows ?? 0
	const englishRows = () => readJusoEnglishRows(options.englishZip!, { maxRowsPerRegion: options.maxRowsPerRegion })
	const poolCounts = new Map<string, number>()
	let scanned = 0

	for await (const row of englishRows()) {
		const reason = krEnglishIneligibility(row, options.maxFieldChars)

		if (reason) {
			countInto(dropped, reason)

			continue
		}

		scanned += 1

		if (muniBucket(krHoldoutKey(row.region, row.sigungu)) < options.boardBucketMin) {
			countInto(poolCounts, row.region)
		}
	}

	if (englishTrainTarget + englishValTarget <= 0 || !poolCounts.size) {
		return { train: [], val: [], scanned, dropped }
	}

	const { quotas } = waterFillQuotas(poolCounts, englishTrainTarget + englishValTarget)

	const selectors = new Map(
		[...poolCounts].map(([region, count]) => [region, selectExact(count, quotas.get(region)!, rng)])
	)

	const selected: JusoEnglishRow[] = []

	for await (const row of englishRows()) {
		if (krEnglishIneligibility(row, options.maxFieldChars)) continue

		if (muniBucket(krHoldoutKey(row.region, row.sigungu)) >= options.boardBucketMin) continue

		if (nextSelection(selectors.get(row.region)!)) {
			selected.push(row)
		}
	}

	rng.shuffle(selected)

	const encode = (row: JusoEnglishRow): CJKRecord => {
		const register = chooseKREnglishRegister(rng)

		countInto(registerCounts, register)

		const record = renderKREnglishRow(row, { register })

		verifyCJKRecord(record, tagSet)

		return record
	}

	const train = selected.slice(0, englishTrainTarget).map(encode)
	const val = selected.slice(englishTrainTarget, englishTrainTarget + englishValTarget).map(encode)

	return { train, val, scanned, dropped }
}

/**
 * Builds a coordinate-free text-only Korean corpus from the unrestricted `주소DB` archive
 * and optional `영문도로명주소DB` archive.
 *
 * Writes parquet splits, `kr-board.jsonl` without `lon`/`lat`, `char-vocab-kr.json`,
 * and `build-report.json`.
 */
export async function buildKRTextCorpus(options: KRTextCorpusOptions): Promise<KRTextCorpusReport> {
	const rng = new SeededRandom(options.seed)
	const tagSet = await readLabelSetTags(KR_LABEL_SET_NAME)
	const outDir = resolvePath(options.outDir)

	if ((await directoryHasEntries(outDir)) && !options.force) {
		throw new Error(
			`${outDir.toString()} exists and is non-empty — pass --force to overwrite (a built corpus is a read-only artifact)`
		)
	}

	if (!(await pathExists(options.jusoZip))) {
		throw new Error(`No 주소DB zip at ${options.jusoZip.toString()}`)
	}

	if (options.englishZip && !(await pathExists(options.englishZip))) {
		throw new Error(`No 영문도로명주소DB zip at ${options.englishZip.toString()}`)
	}

	const jusoZipSha256 = await sha256File(options.jusoZip)
	const englishZipSha256 = options.englishZip ? await sha256File(options.englishZip) : null
	const labelRows = () => readJusoLabelRows(options.jusoZip, { maxRowsPerRegion: options.maxRowsPerRegion })
	const { poolCounts, dropped, boardCount, scanned } = await surveyKoreanRegister(options, labelRows)
	const { cap, quotas } = waterFillQuotas(poolCounts, options.trainRows + options.valRows)

	const selectors = new Map(
		[...poolCounts].map(([region, count]) => [region, selectExact(count, quotas.get(region)!, rng)])
	)

	const boardSelector = selectExact(boardCount, options.boardRows, rng)
	const selected: JusoLabelRow[] = []
	const board: JusoLabelRow[] = []

	for await (const row of labelRows()) {
		if (krIneligibility(row, options.maxFieldChars)) continue

		if (muniBucket(krHoldoutKey(row.region, row.sigungu)) >= options.boardBucketMin) {
			if (nextSelection(boardSelector)) {
				board.push(row)
			}
		} else if (nextSelection(selectors.get(row.region)!)) {
			selected.push(row)
		}
	}

	rng.shuffle(selected)

	const train = selected.slice(0, options.trainRows)
	const val = selected.slice(options.trainRows, options.trainRows + options.valRows)
	const registerCounts = new Map<string, number>()

	const encodeKorean = (row: JusoLabelRow): CJKRecord => {
		const register = chooseKRRegister(rng, availableKRRegisters(row))

		countInto(registerCounts, register)

		const country = rng.random() < options.countryFraction
		const shortRegion = chooseShortRegion(rng, row.region)
		const record = renderKRRow(row, { register, country, shortRegion })

		verifyCJKRecord(record, tagSet)

		return record
	}

	const english = await selectEnglishRecords(options, rng, tagSet, registerCounts)
	const trainRecords = [...train.map(encodeKorean), ...english.train]
	const valRecords = [...val.map(encodeKorean), ...english.val]

	if (english.train.length) {
		rng.shuffle(trainRecords)
	}

	if (english.val.length) {
		rng.shuffle(valRecords)
	}

	const splits = new Map<string, CJKSplitReport>()

	for (const [split, records] of [
		["train", trainRecords],
		["val", valRecords],
	] as const) {
		splits.set(
			split,
			await writeCJKSplit({
				directory: resolvePath(outDir, split),
				rows: records,
				rowsPerPart: options.rowsPerPart,
				encodePart: (partRows) => [...partRows],
				partPrefix: "kr-part",
				context: "KR text-only corpus assembly",
				statsSample: { kind: CJKStatsSample.FirstOfEachPart, rows: options.statsSamplePerPart },
			})
		)
	}

	const boardRecords: CJKRecord[] = []
	const boardLines: string[] = []

	for (const row of board) {
		const record = encodeKorean(row)

		boardRecords.push(record)

		boardLines.push(
			orderedJSON({
				raw: record.raw,
				span_starts: record.span_starts,
				span_ends: record.span_ends,
				span_tags: record.span_tags,
				register: record.register,
				region: row.region,
				city: row.sigungu,
				district: parenthetical(row),
				street: row.road,
				number: row.number,
				postcode: row.postcode,
			})
		)
	}

	await writeLocalTextFile(boardLines, resolvePath(outDir, "kr-board.jsonl"))

	const poolUnits = new Set([...train, ...val].map((row) => krHoldoutKey(row.region, row.sigungu)))
	const boardUnits = new Set(board.map((row) => krHoldoutKey(row.region, row.sigungu)))
	const overlap = [...boardUnits].filter((unit) => poolUnits.has(unit)).toSorted(compareByScalarValue)

	if (overlap.length) {
		throw new Error(`board 시군구 leak into train/val: ${overlap.slice(0, 5).join(", ")}`)
	}

	const vocab = await sealCharVocab(outDir, "char-vocab-kr.json")
	const registerWeights = new Map<string, number>([...KR_REGISTER_WEIGHTS, ...KR_ENGLISH_REGISTER_WEIGHTS])

	const report: KRTextCorpusReport = {
		coordinate_free: true,
		seed: options.seed,
		juso_zip: options.jusoZip.toString(),
		juso_zip_sha256: jusoZipSha256,
		english_zip: options.englishZip ? options.englishZip.toString() : null,
		english_zip_sha256: englishZipSha256,
		label_set: KR_LABEL_SET_NAME,
		source: KR_CORPUS_SOURCE,
		eligible_rows_scanned: scanned,
		english_eligible_rows_scanned: english.scanned,
		dropped_at_source: new Map(mostCommon(dropped)),
		english_dropped_at_source: new Map(mostCommon(english.dropped)),
		per_region_cap: cap,
		regions_train: new Set(train.map((row) => row.region)).size,
		board_bucket_min: options.boardBucketMin,
		board_sigungu: boardUnits.size,
		board_rows: boardRecords.length,
		registers: new Map(mostCommon(registerCounts)),
		char_vocab_size: vocab.size,
		fractions: { country: options.countryFraction },
		register_weights: registerWeights,
		splits,
		board_coverage: coverageStats(boardRecords),
	}

	await writeLocalTextFile(orderedJSON(report, { indent: "\t" }) + "\n", resolvePath(outDir, "build-report.json"))

	return report
}
