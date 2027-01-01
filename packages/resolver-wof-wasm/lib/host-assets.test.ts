// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, test } from "vitest"

import { stageSQLiteRuntimeAssets, syncArtifact } from "#host-assets"
import { RANGE_FETCH_HELPER_FILE, RANGE_WORKER_FILE, SQLITE_RUNTIME_MODULE_FILE } from "#httpvfs/database"

describe("syncArtifact", () => {
	test("copies a same-length edit and skips identical bytes", async () => {
		await using scratch = await temporaryDirectory("sync-artifact-")
		const source = resolvePath(scratch.path, "source.js")
		const dest = resolvePath(scratch.path, "dest.js")

		await writeLocalTextFile("const LIMIT = 1", source)
		await expect(syncArtifact(source, dest, "test")).resolves.toBe(true)
		await expect(syncArtifact(source, dest, "test")).resolves.toBe(false)

		await writeLocalTextFile("const LIMIT = 2", source)
		await expect(syncArtifact(source, dest, "test")).resolves.toBe(true)
		await expect(readLocalTextFile(dest)).resolves.toBe("const LIMIT = 2")
	})
})

describe("stageSQLiteRuntimeAssets", () => {
	test("stages both the range worker and the async range-fetch helper alongside sqlite-wasm", async () => {
		await using scratch = await temporaryDirectory("stage-sqlite-")

		await expect(stageSQLiteRuntimeAssets(scratch.path)).resolves.toBe(true)
		await expect(pathExists(resolvePath(scratch.path, RANGE_WORKER_FILE))).resolves.toBe(true)
		await expect(pathExists(resolvePath(scratch.path, RANGE_FETCH_HELPER_FILE))).resolves.toBe(true)
		await expect(pathExists(resolvePath(scratch.path, SQLITE_RUNTIME_MODULE_FILE))).resolves.toBe(true)
	})
})
