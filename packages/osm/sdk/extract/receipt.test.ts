// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { describe, expect, it } from "vitest"

import { assertExtractProvenance, extractReceiptPath, readExtractProvenance } from "#sdk/extract/receipt"
import type { GeofabrikExtractReceipt } from "#sdk/fetch"

const URL = "https://download.geofabrik.de/australia-oceania/new-zealand-latest.osm.pbf"
const BYTES = "stand-in extract bytes"

function receiptFor(bytes: string, overrides: Partial<GeofabrikExtractReceipt> = {}): GeofabrikExtractReceipt {
	return {
		region: "australia-oceania/new-zealand",
		source_url: URL,
		retrieved_at: "2026-08-07T09:00:00.000Z",
		last_modified: "Thu, 06 Aug 2026 20:21:41 GMT",
		filename: "new-zealand-260806.osm.pbf",
		bytes: bytes.length,
		sha256: sha256Hex(bytes),
		md5: "0".repeat(32),
		published_md5: null,
		license: "ODbL-1.0",
		...overrides,
	}
}

describe("readExtractProvenance", () => {
	it("reads the filename, URL, and snapshot date from the receipt and measures the digest", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("new-zealand.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)
		await writeLocalJSONFile(receiptFor(BYTES), extractReceiptPath(pbf))

		await expect(readExtractProvenance(pbf)).resolves.toEqual({
			filename: "new-zealand-260806.osm.pbf",
			sourceURL: URL,
			sourceSHA256: sha256Hex(BYTES),
			snapshotDate: "2026-08-06",
		})
	})

	it("refuses a file whose bytes changed after the receipt was written", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("new-zealand-260806.osm.pbf")

		await writeLocalTextFile(`${BYTES} edited`, pbf)
		await writeLocalJSONFile(receiptFor(BYTES), extractReceiptPath(pbf))

		await expect(readExtractProvenance(pbf)).rejects.toThrow(/changed after it was downloaded/)
	})

	it("refuses a stated URL that differs from the receipt's", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("new-zealand-260806.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)
		await writeLocalJSONFile(receiptFor(BYTES), extractReceiptPath(pbf))

		await expect(readExtractProvenance(pbf, { sourceURL: "https://example.org/nz.osm.pbf" })).rejects.toThrow(
			/differs from the receipt's source_url/
		)
	})

	it("refuses a stated snapshot date that differs from the receipt's", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("new-zealand-260806.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)
		await writeLocalJSONFile(receiptFor(BYTES), extractReceiptPath(pbf))

		await expect(readExtractProvenance(pbf, { snapshotDate: "2026-08-07" })).rejects.toThrow(
			/differs from the receipt's snapshot date/
		)
	})

	it("refuses malformed receipts rather than silently omitting provenance fields", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("new-zealand.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)

		await writeLocalJSONFile(receiptFor(BYTES, { filename: "" }), extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*filename/)

		await writeLocalJSONFile(receiptFor(BYTES, { filename: "sub/new-zealand.osm.pbf" }), extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*filename/)

		await writeLocalJSONFile(receiptFor(BYTES, { source_url: "" }), extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*source_url/)

		await writeLocalJSONFile(receiptFor(BYTES, { sha256: "not-hex" }), extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*sha256/)

		await writeLocalJSONFile(receiptFor(BYTES, { last_modified: "not-a-date" }), extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*last_modified/)

		await writeLocalTextFile("[]", extractReceiptPath(pbf))
		await expect(readExtractProvenance(pbf)).rejects.toThrow(/malformed receipt.*JSON object/)
	})

	it("takes the stated URL and file basename for an extract with no receipt and leaves the snapshot date unrecorded", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("hand-downloaded.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)

		await expect(readExtractProvenance(pbf, { sourceURL: URL })).resolves.toEqual({
			filename: "hand-downloaded.osm.pbf",
			sourceURL: URL,
			sourceSHA256: sha256Hex(BYTES),
			snapshotDate: null,
		})
	})

	it("refuses an extract with neither a receipt nor a stated URL", async () => {
		await using directory = await temporaryDirectory("mw-osm-receipt-")
		const pbf = directory.path("hand-downloaded.osm.pbf")

		await writeLocalTextFile(BYTES, pbf)

		await expect(readExtractProvenance(pbf)).rejects.toThrow(/has no receipt/)
	})
})

describe("assertExtractProvenance", () => {
	const valid = {
		filename: "great-britain-261016.osm.pbf",
		sourceURL: "https://download.geofabrik.de/europe/great-britain-latest.osm.pbf",
		sourceSHA256: "a".repeat(64),
		snapshotDate: "2026-10-16",
	}

	it("accepts complete provenance and refuses missing or malformed fields", () => {
		expect(() => assertExtractProvenance(valid)).not.toThrow()
		expect(() => assertExtractProvenance({ ...valid, snapshotDate: null })).not.toThrow()
		expect(() => assertExtractProvenance({ ...valid, filename: "" })).toThrow(/filename/)
		expect(() => assertExtractProvenance({ ...valid, filename: "/tmp/gb.osm.pbf" })).toThrow(/filename/)
		expect(() => assertExtractProvenance({ ...valid, sourceURL: "   " })).toThrow(/sourceURL/)
		expect(() => assertExtractProvenance({ ...valid, sourceSHA256: "ABC" })).toThrow(/sourceSHA256/)
		expect(() => assertExtractProvenance({ ...valid, snapshotDate: "2026-02-30" })).toThrow(/snapshotDate/)
	})
})
