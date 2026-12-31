// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import {
	computeRaBitQSidecarSHA256,
	decodeRaBitQMetadataSidecar,
	encodeRaBitQMetadataSidecar,
	openRaBitQMetadataSidecar,
	RABITQ_SIDECAR_FORMAT_VERSION,
	RABITQ_SIDECAR_MAGIC,
	RaBitQFormatError,
	RaBitQSidecarError,
	type RaBitQMetadataRecord,
} from "#rabitq"

describe("RBM1 dense-ordinal metadata sidecar", () => {
	test("round-trips wide 64-bit IDs and Codex 32-bit collision pairs without truncation", async () => {
		const records: RaBitQMetadataRecord[] = [
			{
				ordinal: 0,
				fullID: "wof:1309759521",
				name: "Akhundzadahgan",
				country: "AF",
				parentID: "wof:85667891",
				placetype: "locality",
				lat: 34.5,
				lon: 69.2,
				population: 1200,
				sourceLineage: "whosonfirst",
			},
			{
				ordinal: 1,
				fullID: "overture:8282006706209",
				name: "Perumahanjalio",
				country: "ID",
				parentID: "wof:85672133",
				placetype: "locality",
				lat: -6.2,
				lon: 106.8,
				population: 500,
				sourceLineage: "overture-divisions",
			},
			{
				ordinal: 2,
				fullID: "overture:8591211431777",
				name: "Cabildo Pata",
				country: "PE",
				parentID: "wof:85676105",
				placetype: "locality",
				lat: -13.5,
				lon: -71.9,
				population: null,
				sourceLineage: "overture-divisions",
			},
			{
				ordinal: 3,
				fullID: "wof:1276839777",
				name: "Canchapata",
				country: "PE",
				parentID: "wof:85676105",
				placetype: "locality",
				lat: -13.52,
				lon: -71.97,
				population: 850,
				sourceLineage: "whosonfirst",
			},
			{
				ordinal: 4,
				fullID: "geonames:9000005820753",
				name: "Wide Zero ODbL Locality",
				country: "US",
				parentID: null,
				placetype: "locality",
				lat: null,
				lon: null,
				population: 42_000,
				sourceLineage: "geonames",
			},
		]

		const bytes = encodeRaBitQMetadataSidecar({
			records,
			sourceSnapshotHash: "a".repeat(64),
		})

		const sha256 = await computeRaBitQSidecarSHA256(bytes)

		const opened = await openRaBitQMetadataSidecar(bytes, {
			recordCount: records.length,
			sourceSnapshotHash: "a".repeat(64),
			expectedSHA256: sha256,
		})

		expect(opened.header.magic).toBe(RABITQ_SIDECAR_MAGIC)
		expect(opened.header.formatVersion).toBe(RABITQ_SIDECAR_FORMAT_VERSION)
		expect(opened.header.recordCount).toBe(records.length)
		expect(opened.header.sourceSnapshotHash).toBe("a".repeat(64))
		expect(opened.records).toEqual(records)
		expect(opened.getByOrdinal(0)?.fullID).toBe("wof:1309759521")
		expect(opened.getByOrdinal(1)?.fullID).toBe("overture:8282006706209")
		expect(opened.getByOrdinal(2)?.fullID).toBe("overture:8591211431777")
		expect(opened.getByOrdinal(3)?.fullID).toBe("wof:1276839777")
		expect(opened.getByOrdinal(4)?.fullID).toBe("geonames:9000005820753")
		expect(opened.getByOrdinal(-1)).toBeNull()
		expect(opened.getByOrdinal(records.length)).toBeNull()
	})

	test("rejects missing, duplicated, misordered, truncated, and hash/count-mismatched sidecars", async () => {
		const validRecords: RaBitQMetadataRecord[] = [
			{
				ordinal: 0,
				fullID: "wof:101",
				name: "Redmond",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.674,
				lon: -122.1215,
				population: 75_000,
				sourceLineage: "whosonfirst",
			},
			{
				ordinal: 1,
				fullID: "wof:102",
				name: "Seattle",
				country: "US",
				parentID: "wof:85688623",
				placetype: "locality",
				lat: 47.6062,
				lon: -122.3321,
				population: 750_000,
				sourceLineage: "whosonfirst",
			},
		]

		// Misordered ordinal fails encoding.
		expect(() =>
			encodeRaBitQMetadataSidecar({
				records: [
					{ ...validRecords[0]!, ordinal: 1 },
					{ ...validRecords[1]!, ordinal: 0 },
				],
				sourceSnapshotHash: "b".repeat(64),
			})
		).toThrow(RaBitQSidecarError)

		// Duplicate fullID fails encoding.
		expect(() =>
			encodeRaBitQMetadataSidecar({
				records: [validRecords[0]!, { ...validRecords[1]!, fullID: "wof:101" }],
				sourceSnapshotHash: "b".repeat(64),
			})
		).toThrow(RaBitQSidecarError)

		const bytes = encodeRaBitQMetadataSidecar({
			records: validRecords,
			sourceSnapshotHash: "b".repeat(64),
		})

		const sha256 = await computeRaBitQSidecarSHA256(bytes)

		// SHA-256 mismatch throws RaBitQSidecarError (subclass of RaBitQFormatError).
		await expect(
			openRaBitQMetadataSidecar(bytes, {
				recordCount: 2,
				sourceSnapshotHash: "b".repeat(64),
				expectedSHA256: "0".repeat(64),
			})
		).rejects.toBeInstanceOf(RaBitQSidecarError)

		await expect(
			openRaBitQMetadataSidecar(bytes, {
				recordCount: 2,
				sourceSnapshotHash: "b".repeat(64),
				expectedSHA256: "0".repeat(64),
			})
		).rejects.toBeInstanceOf(RaBitQFormatError)

		// Record count mismatch throws.
		await expect(
			openRaBitQMetadataSidecar(bytes, {
				recordCount: 3,
				sourceSnapshotHash: "b".repeat(64),
				expectedSHA256: sha256,
			})
		).rejects.toThrow(/recordCount mismatch/u)

		// Snapshot hash mismatch throws.
		await expect(
			openRaBitQMetadataSidecar(bytes, {
				recordCount: 2,
				sourceSnapshotHash: "c".repeat(64),
				expectedSHA256: sha256,
			})
		).rejects.toThrow(/sourceSnapshotHash mismatch/u)

		// Truncated buffer throws.
		expect(() => decodeRaBitQMetadataSidecar(bytes.subarray(0, bytes.byteLength - 4))).toThrow(RaBitQSidecarError)

		// Extra bytes after the last record fail decoding.
		const padded = new Uint8Array(bytes.byteLength + 1)
		padded.set(bytes, 0)
		expect(() => decodeRaBitQMetadataSidecar(padded)).toThrow(RaBitQSidecarError)

		// Corrupted ordinal inside payload throws on decode.
		const corrupted = bytes.slice()
		const view = new DataView(corrupted.buffer)
		// Locate ordinal=0 right after fixed header + snapshot string + string table.
		let offset = 20
		offset += 2 + view.getUint16(offset, true)
		const stCount = view.getUint32(16, true)

		for (let i = 0; i < stCount; i++) {
			offset += 2 + view.getUint16(offset, true)
		}

		view.setUint32(offset, 99, true)
		expect(() => decodeRaBitQMetadataSidecar(corrupted)).toThrow(/ordinal mismatch/u)
	})

	test("keeps 12,000-record per-country sidecar compact well under 1.5 MiB", () => {
		const count = 12_000
		const records: RaBitQMetadataRecord[] = new Array(count)

		for (let i = 0; i < count; i++) {
			records[i] = {
				ordinal: i,
				fullID: `wof:${100_000_000 + i}`,
				name: `Locality Name ${i}`,
				country: "US",
				parentID: `wof:${85_688_000 + (i % 50)}`,
				placetype: "locality",
				lat: 37.5 + (i % 100) * 0.01,
				lon: -122.4 + (i % 100) * 0.01,
				population: 1000 + i,
				sourceLineage: "whosonfirst",
			}
		}

		const bytes = encodeRaBitQMetadataSidecar({
			records,
			sourceSnapshotHash: "d".repeat(64),
		})

		// ~80 bytes/record => ~0.95 MiB for 12,000 records.
		expect(bytes.byteLength).toBeLessThan(1.5 * 1024 * 1024)
		expect(bytes.byteLength / count).toBeLessThan(100)
	})
})
