// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { spawnProcessSync } from "@mailwoman/platform-node/scripting/process"
import { expect, test } from "vitest"

const SCRIPT = new URL("./model-check.run.ts", import.meta.url).pathname

test("a feeds file with no probe fails rather than passing a check over nothing", async () => {
	await using scratch = await temporaryDirectory("onnx-model-check-")
	const feeds = scratch.path("feeds.json").toString()

	await writeLocalJSONFile({ checkpoint: "none", probes: [] }, feeds)

	const child = spawnProcessSync(process.execPath, [SCRIPT, "--model", scratch.path("absent.onnx"), "--feeds", feeds])

	expect(child.status).not.toBe(0)
	expect(child.stderr).toContain("holds no probe")
})
