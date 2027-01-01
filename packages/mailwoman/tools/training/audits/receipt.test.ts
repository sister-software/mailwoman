// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"
import type { PathBuilderLike } from "path-ts"
import { expect, test } from "vitest"

import {
	auditReportText,
	preflightKey,
	PreflightReceiptError,
	reusablePreflightReceipt,
	verifyPreflightReceipt,
	writePreflightReceipt,
} from "./receipt.ts"

async function corpus(directory: PathBuilderLike, files: Array<{ path: string; sha256?: string }>, indent = 0) {
	const config = `${directory}/config.yaml`

	await writeLocalTextFile("data:\n  corpus_dir: x\n", config)
	const text = indent ? prettyJSON({ files }, false, indent) : stringifyJSON({ files })

	await writeLocalTextFile(text, `${directory}/corpus/MANIFEST.json`)

	return { config, corpusDir: `${directory}/corpus` }
}

test("a report is tab-indented JSON", () => {
	expect(auditReportText({ share: 0.5, rows: 3, empty: {} })).toBe('{\n\t"share": 0.5,\n\t"rows": 3,\n\t"empty": {}\n}')
})

test("the key ignores manifest order and formatting and moves with a digest or the config", async () => {
	await using one = await temporaryDirectory()
	await using two = await temporaryDirectory()

	const a = await corpus(one.path, [
		{ path: "a.parquet", sha256: "aa" },
		{ path: "b.parquet", sha256: "bb" },
	])

	const b = await corpus(
		two.path,
		[
			{ path: "b.parquet", sha256: "bb" },
			{ path: "a.parquet", sha256: "aa" },
		],
		2
	)

	await expect(preflightKey(a.config, a.corpusDir)).resolves.toBe(await preflightKey(b.config, b.corpusDir))

	await writeLocalTextFile(
		stringifyJSON({ files: [{ path: "a.parquet", sha256: "ab" }] }),
		`${b.corpusDir}/MANIFEST.json`
	)

	await expect(preflightKey(a.config, a.corpusDir)).resolves.not.toBe(await preflightKey(b.config, b.corpusDir))
})

test("a receipt stands in for its audits only at the commit and clean tree it was written from", async () => {
	await using directory = await temporaryDirectory()
	const { config, corpusDir } = await corpus(directory.path, [{ path: "a.parquet", sha256: "aa" }])
	const root = `${directory.path}/audits`
	const clean = { commit: "c1", clean: true }
	const required = ["corpus_receipts"]

	await expect(reusablePreflightReceipt(root, config, corpusDir, required, clean)).resolves.toMatchObject({
		receipt: null,
		reason: expect.stringContaining("no receipt"),
	})

	await writePreflightReceipt(root, config, corpusDir, required, { corpus_receipts: "r.json" }, clean)

	const reused = await reusablePreflightReceipt(root, config, corpusDir, required, clean)

	expect(reused.receipt?.reports).toEqual({ corpus_receipts: "r.json" })

	for (const [source, needed, why] of [
		[{ commit: "c2", clean: true }, required, "not c2"],
		[{ commit: "c1", clean: false }, required, "changes under packages/"],
		[clean, ["corpus_receipts", "validation_coverage"], "records no pass for validation_coverage"],
	] as const) {
		const refused = await reusablePreflightReceipt(root, config, corpusDir, needed, source)

		expect(refused.receipt).toBeNull()
		expect(refused.reason).toContain(why)
	}

	await writePreflightReceipt(root, config, corpusDir, required, {}, { commit: "c1", clean: false })

	await expect(reusablePreflightReceipt(root, config, corpusDir, required, clean)).resolves.toMatchObject({
		receipt: null,
		reason: expect.stringContaining("from a changed tree"),
	})
})

test("an entry without a digest cannot be bound", async () => {
	await using directory = await temporaryDirectory()
	const { config, corpusDir } = await corpus(directory.path, [{ path: "a.parquet" }])

	await expect(preflightKey(config, corpusDir)).rejects.toThrow("with no sha256")
})

test("a written receipt verifies, and the GPU run refuses a missing token, other bytes or a missing audit", async () => {
	await using directory = await temporaryDirectory()
	const { config, corpusDir } = await corpus(directory.path, [{ path: "a.parquet", sha256: "aa" }])
	const root = `${directory.path}/audits`
	const key = await writePreflightReceipt(root, config, corpusDir, ["corpus_receipts"], {})

	await verifyPreflightReceipt(root, config, corpusDir, key, ["corpus_receipts"])
	await expect(verifyPreflightReceipt(root, config, corpusDir, "", [])).rejects.toBeInstanceOf(PreflightReceiptError)
	await expect(verifyPreflightReceipt(root, config, corpusDir, "f".repeat(64), [])).rejects.toThrow("other config")

	await expect(verifyPreflightReceipt(root, config, corpusDir, key, ["validation_coverage"])).rejects.toThrow(
		"records no pass for ['validation_coverage']"
	)
})
