// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { describe, expect, it, vi } from "vitest"

import type { BDCClient } from "#sdk/client"
import type { BDCFile } from "#sdk/common"
import { downloadBDCFile } from "#sdk/download"

function stubFile(fileName: string): BDCFile {
	return { fileID: 12_345, fileName } as BDCFile
}

describe("downloadBDCFile", () => {
	it("rejects path-traversal file names before touching disk or issuing network calls", async () => {
		await using scratch = await temporaryDirectory("bdc-traversal-")
		const getArrayBuffer = vi.fn(async () => new ArrayBuffer(0))
		const client: Pick<BDCClient, "getArrayBuffer"> = { getArrayBuffer }

		for (const badName of ["../escape", "../../etc/passwd", "sub/nested", "sub\\nested", "..", "."]) {
			await expect(downloadBDCFile(client, stubFile(badName), scratch.path)).rejects.toThrow(/path traversal/i)
		}

		expect(getArrayBuffer).not.toHaveBeenCalled()
	})
})
