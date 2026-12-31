// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Stacked-coordinate and duplicate-address detectors for register audits.
 */

import {
	type AddressDuplicateRule,
	type DuplicateCandidate,
	isDuplicateAddress,
	isNearbyDuplicateAddress,
} from "@mailwoman/resolver-wof-sqlite/address/duplicate"
import { publisherRankOf } from "@mailwoman/resolver-wof-sqlite/address/keys/ranking"
import type { AddressDetailDatabase } from "@mailwoman/resolver-wof-sqlite/address/keys/schema"
import { addressPointStacksSQL } from "@mailwoman/resolver-wof-sqlite/address/stack"
import { normalizeStreetForKey } from "@mailwoman/resolver-wof-sqlite/labels/street/normalize"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { sql } from "kysely"

import type { DuplicatePairSample, RegisterDuplicateMetrics, StackedCoordinateSample } from "#register/audit"
import { isWithinWGS84Bounds, type RegisterDetailRow } from "#register/shared"

const MAX_DUPLICATE_BUCKET_SIZE = 200

const DEFAULT_DUPLICATE_RULE: AddressDuplicateRule = {
	rank(source) {
		return publisherRankOf({ name: source })
	},
	unitIdentifier(unit) {
		const trimmed = unit?.trim().toLowerCase()

		return trimmed || null
	},
}

function isBlank(value: string | null | undefined): boolean {
	return !value || !value.trim().length
}

function roundedCoordKey(sourceID: number, lat: number, lon: number): string {
	return `${sourceID}|${lat.toFixed(5)}|${lon.toFixed(5)}`
}

function isValidCoordinate(lat: number, lon: number): boolean {
	return Number.isFinite(lat) && Number.isFinite(lon) && isWithinWGS84Bounds(lat, lon) && !(lat === 0 && lon === 0)
}

interface DuplicateCandidateWithRow {
	row: RegisterDetailRow
	candidate: DuplicateCandidate
	rank: number
}

async function queryStackedCoordinates(
	detailDBPath: string,
	stackLimit: number,
	sampleLimit: number
): Promise<{
	stackedPointsCount: number
	stackedRecordsTotal: number
	topStackedPoints: StackedCoordinateSample[]
	stackLookup: Map<string, number>
}> {
	using db = new DatabaseClient<AddressDetailDatabase>(detailDBPath, { readOnly: true })

	const result = await sql<{ source_id: number; la: number | null; lo: number | null; n: number }>`
		${sql.raw(addressPointStacksSQL(stackLimit))}
		ORDER BY n DESC, source_id ASC, la ASC, lo ASC
	`.execute(db)

	const stackLookup = new Map<string, number>()
	let stackedRecordsTotal = 0
	const topStackedPoints: StackedCoordinateSample[] = []

	for (const row of result.rows) {
		if (typeof row.la !== "number" || typeof row.lo !== "number") continue

		const lat = row.la
		const lon = row.lo
		const distinctAddresses = Number(row.n)

		if (!Number.isFinite(lat) || !Number.isFinite(lon)) continue

		stackedRecordsTotal += distinctAddresses
		stackLookup.set(roundedCoordKey(row.source_id, lat, lon), distinctAddresses)

		if (topStackedPoints.length < sampleLimit) {
			topStackedPoints.push({
				sourceID: row.source_id,
				lat,
				lon,
				distinctAddresses,
			})
		}
	}

	return {
		stackedPointsCount: stackLookup.size,
		stackedRecordsTotal,
		topStackedPoints,
		stackLookup,
	}
}

/**
 * Evaluates stacked-coordinate clusters and duplicate address pairs for one `detail.db`.
 */
export async function auditRegisterDuplicates(
	detailDBPath: string,
	rows: readonly RegisterDetailRow[],
	sourceNames: ReadonlyMap<number, string>,
	stackLimit: number,
	sampleLimit: number
): Promise<RegisterDuplicateMetrics> {
	const stacks = await queryStackedCoordinates(detailDBPath, stackLimit, sampleLimit)
	const byPostcodeGroup = new Map<string, DuplicateCandidateWithRow[]>()
	const byStreetNumberGroup = new Map<string, DuplicateCandidateWithRow[]>()

	for (const row of rows) {
		if (!isValidCoordinate(row.lat, row.lon)) continue

		if (isBlank(row.streetRaw) || isBlank(row.number)) continue

		const streetKey = normalizeStreetForKey(row.streetRaw)

		if (!streetKey) continue

		const numberKey = row.number.trim().toLowerCase()
		const source = sourceNames.get(row.sourceID) ?? `source:${row.sourceID}`
		const stack = stacks.stackLookup.get(roundedCoordKey(row.sourceID, row.lat, row.lon)) ?? 1

		const entry: DuplicateCandidateWithRow = {
			row,
			rank: DEFAULT_DUPLICATE_RULE.rank(source),
			candidate: {
				source,
				unit: row.unit,
				number: row.number,
				streetRaw: row.streetRaw,
				localities: row.names.map((name) => name.value),
				lat: row.lat,
				lon: row.lon,
				stack,
			},
		}

		const postcode = row.postcode?.trim().toUpperCase() ?? ""

		if (postcode) {
			const groupKey = `${postcode}|${streetKey}|${numberKey}`
			const bucket = byPostcodeGroup.get(groupKey)

			if (bucket) {
				bucket.push(entry)
			} else {
				byPostcodeGroup.set(groupKey, [entry])
			}
		}

		const streetNumberKey = `${streetKey}|${numberKey}`
		const snBucket = byStreetNumberGroup.get(streetNumberKey)

		if (snBucket) {
			snBucket.push(entry)
		} else {
			byStreetNumberGroup.set(streetNumberKey, [entry])
		}
	}

	let duplicatePairsCount = 0
	const duplicateSamples: DuplicatePairSample[] = []
	const seenPairs = new Set<string>()

	const compareOrder = (left: DuplicateCandidateWithRow, right: DuplicateCandidateWithRow): number =>
		left.rank - right.rank || left.row.addressID - right.row.addressID

	for (const group of byPostcodeGroup.values()) {
		if (group.length < 2) continue

		group.sort(compareOrder)
		const bounded = group.length > MAX_DUPLICATE_BUCKET_SIZE ? group.slice(0, MAX_DUPLICATE_BUCKET_SIZE) : group

		for (let i = 0; i < bounded.length; i++) {
			const higher = bounded[i]!

			for (let j = i + 1; j < bounded.length; j++) {
				const lower = bounded[j]!

				if (!isDuplicateAddress(DEFAULT_DUPLICATE_RULE, higher.candidate, lower.candidate)) continue

				const pairKey = `${Math.min(higher.row.addressID, lower.row.addressID)}|${Math.max(higher.row.addressID, lower.row.addressID)}`

				if (seenPairs.has(pairKey)) continue

				seenPairs.add(pairKey)

				duplicatePairsCount++

				if (duplicateSamples.length < sampleLimit) {
					duplicateSamples.push({
						higherAddressID: higher.row.addressID,
						lowerAddressID: lower.row.addressID,
						higherSourceRecordID: higher.row.sourceRecordID,
						lowerSourceRecordID: lower.row.sourceRecordID,
						streetRaw: higher.row.streetRaw,
						number: higher.row.number,
						postcode: higher.row.postcode,
						kind: "within-postcode",
					})
				}
			}
		}
	}

	for (const group of byStreetNumberGroup.values()) {
		if (group.length < 2) continue

		const hasMissingPostcode = group.some((entry) => isBlank(entry.row.postcode))

		if (!hasMissingPostcode) continue

		group.sort(compareOrder)
		const bounded = group.length > MAX_DUPLICATE_BUCKET_SIZE ? group.slice(0, MAX_DUPLICATE_BUCKET_SIZE) : group

		for (let i = 0; i < bounded.length; i++) {
			const higher = bounded[i]!

			for (let j = i + 1; j < bounded.length; j++) {
				const lower = bounded[j]!

				if (!isBlank(higher.row.postcode) && !isBlank(lower.row.postcode)) continue

				const pairKey = `${Math.min(higher.row.addressID, lower.row.addressID)}|${Math.max(higher.row.addressID, lower.row.addressID)}`

				if (seenPairs.has(pairKey)) continue

				if (!isNearbyDuplicateAddress(DEFAULT_DUPLICATE_RULE, higher.candidate, lower.candidate)) continue

				seenPairs.add(pairKey)

				duplicatePairsCount++

				if (duplicateSamples.length < sampleLimit) {
					duplicateSamples.push({
						higherAddressID: higher.row.addressID,
						lowerAddressID: lower.row.addressID,
						higherSourceRecordID: higher.row.sourceRecordID,
						lowerSourceRecordID: lower.row.sourceRecordID,
						streetRaw: higher.row.streetRaw,
						number: higher.row.number,
						postcode: higher.row.postcode ?? lower.row.postcode,
						kind: "nearby-no-postcode",
					})
				}
			}
		}
	}

	return {
		stackThreshold: stackLimit,
		stackedPointsCount: stacks.stackedPointsCount,
		stackedRecordsTotal: stacks.stackedRecordsTotal,
		topStackedPoints: stacks.topStackedPoints,
		duplicatePairsCount,
		duplicateSamples,
	}
}
