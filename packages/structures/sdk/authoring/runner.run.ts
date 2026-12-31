// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * CLI entrypoint running headless Blender builds for local NYC landmark pilots.
 */

import { temporaryDirectory } from "@mailwoman/core/fs/temporary"
import { resolvePackagePath } from "@mailwoman/core/module/resolvers"
import { parseArguments } from "@mailwoman/core/scripting/arguments"
import { prettyJSON } from "@mailwoman/core/values/json"

import { runBlenderLandmarkBuild } from "./runner.ts"

const { values } = parseArguments({
	options: {
		id: { type: "string" },
		script: { type: "string" },
		publish: { type: "string" },
		lods: { type: "string", default: "0,1" },
		"artist-dir": { type: "string" },
		"work-dir": { type: "string" },
		"render-azimuths": { type: "boolean", default: false },
		clean: { type: "boolean", default: false },
	},
})

if (!values.id || !values.script || !values.publish) {
	throw new Error("Required flags: --id <landmark-id> --script <build.py> --publish <dir>")
}

const lods = values.lods
	.split(",")
	.map((part) => Number(part.trim()))
	.filter((n) => Number.isInteger(n) && n >= 0)

const scriptPath = values.script.startsWith("/") ? values.script : resolvePackagePath(import.meta.url, values.script)

const publishDir = values.publish.startsWith("/") ? values.publish : resolvePackagePath(import.meta.url, values.publish)

async function buildInWorkDir(workDir: string) {
	return runBlenderLandmarkBuild({
		id: values.id!,
		scriptPath,
		workDir,
		publishDir,
		...(values["artist-dir"] ? { artistDir: values["artist-dir"] } : {}),
		lods,
		renderAzimuths: values["render-azimuths"],
		cleanPublishTarget: values.clean,
	})
}

const runWithDir = async () => {
	if (values["work-dir"]) {
		return buildInWorkDir(values["work-dir"])
	}

	await using temp = await temporaryDirectory("mailwoman-blender-")

	return await buildInWorkDir(temp.path.toString())
}

const result = await runWithDir()
process.stdout.write(prettyJSON(result))
