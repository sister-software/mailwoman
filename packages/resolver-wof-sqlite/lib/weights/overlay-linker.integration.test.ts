// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Tests for `md5FileWithSidecar`, the shared dev-weights freshness sidecar.
 */

import { md5File } from "@mailwoman/platform-node/crypto/hash"
import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile, setTimestamps, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import type { PathBuilder } from "path-ts"
import { afterAll, describe, expect, it } from "vitest"

import { md5FileWithSidecar } from "#weights/overlay-linker"

const fixtures = new AsyncDisposableStack()

afterAll(() => fixtures.disposeAsync())

async function scratchFile(content: string): Promise<PathBuilder> {
	const root = fixtures.use(await temporaryDirectory("mw-md5-sidecar-")).path

	const path = root("source.bin")

	await writeLocalFile(content, path)

	return path
}

describe("md5FileWithSidecar (#1734)", () => {
	it("computes, writes the sidecar, and returns the true md5 on first contact", async () => {
		const path = await scratchFile("payload")

		const hash = await md5FileWithSidecar(path)

		expect(hash).toBe(await md5File(path))
		await expect(readLocalTextFile(`${path}.md5`)).resolves.toBe(`${hash}  source.bin\n`)
	})

	it("TRUSTS a sidecar at least as new as the source — no re-hash", async () => {
		const path = await scratchFile("payload")
		const fake = "deadbeefdeadbeefdeadbeefdeadbeef"

		await writeLocalTextFile(`${fake}  source.bin\n`, `${path}.md5`)

		await expect(md5FileWithSidecar(path)).resolves.toBe(fake)
	})

	it("recomputes and heals when the sidecar is older than the source", async () => {
		const path = await scratchFile("payload")
		const fake = "deadbeefdeadbeefdeadbeefdeadbeef"

		await writeLocalTextFile(`${fake}  source.bin\n`, `${path}.md5`)
		// Sidecar mtime strictly before the source's, the state after a source swap that forgot the sidecar.
		await setTimestamps(`${path}.md5`, new Date(0), new Date(0))

		const hash = await md5FileWithSidecar(path)

		expect(hash).toBe(await md5File(path))
		await expect(readLocalTextFile(`${path}.md5`)).resolves.toContain(hash)
	})

	it("recomputes past a malformed sidecar rather than returning garbage", async () => {
		const path = await scratchFile("payload")

		await writeLocalTextFile("not-a-hash\n", `${path}.md5`)

		await expect(md5FileWithSidecar(path)).resolves.toBe(await md5File(path))
	})
})
