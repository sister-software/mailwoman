// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { resolvePath } from "path-ts"
import { describe, expect, it } from "vitest"

import { workflowSelfHostedForkGuardCheck } from "#repo-health/checks/workflows/self-hosted-fork-guard"
import { collectRepoContext } from "#repo-health/index"

async function runOnPlantedWorkflow(yamlSource: string) {
	await using dir = await temporaryDirectory("workflow-fork-guard-")
	const root = dir.path.toString()
	const file = ".github/workflows/planted.yml"

	await makeDirectories(resolvePath(root, ".github/workflows"))
	await writeLocalTextFile(yamlSource, resolvePath(root, file))

	return await workflowSelfHostedForkGuardCheck.run({ repoRoot: root, trackedFiles: [file] })
}

describe("workflowSelfHostedForkGuardCheck", () => {
	it("passes on the current repository workflows", async () => {
		const context = await collectRepoContext()

		await expect(workflowSelfHostedForkGuardCheck.run(context)).resolves.toEqual([])
	})

	it("rejects an unguarded self-hosted job in a pull_request workflow", async () => {
		const diagnostics = await runOnPlantedWorkflow(`
name: Unsafe PR
on:
  pull_request:
    branches: [main]
jobs:
  lab:
    runs-on:
      - self-hosted
      - Linux
    steps:
      - run: echo hi
`)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.message).toContain("`lab`")
	})

	it("accepts a self-hosted job with a same-repo guard", async () => {
		const diagnostics = await runOnPlantedWorkflow(`
name: Guarded PR
on:
  pull_request:
    branches: [main]
  push:
    branches: [main]
jobs:
  lab:
    if: (github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository) && needs.scope.outputs.fast == 'true'
    runs-on: [self-hosted, mailwoman-data]
    steps:
      - run: echo safe
`)

		expect(diagnostics).toEqual([])
	})

	it("accepts a self-hosted job restricted to push and workflow_dispatch", async () => {
		const diagnostics = await runOnPlantedWorkflow(`
name: Main only
on:
  pull_request:
  push:
    branches: [main]
jobs:
  deploy:
    if: (github.event_name == 'push' || github.event_name == 'workflow_dispatch') && github.ref == 'refs/heads/main'
    runs-on: self-hosted
    steps:
      - run: echo deploy
`)

		expect(diagnostics).toEqual([])
	})

	it("rejects issues: write on a pull_request-reachable self-hosted job", async () => {
		const diagnostics = await runOnPlantedWorkflow(`
name: Write on PR
on:
  pull_request:
  push:
    branches: [main]
jobs:
  pins:
    if: github.event_name != 'pull_request' || github.event.pull_request.head.repo.full_name == github.repository
    runs-on:
      - self-hosted
    permissions:
      contents: read
      issues: write
    steps:
      - run: echo hi
`)

		expect(diagnostics).toHaveLength(1)
		expect(diagnostics[0]?.message).toContain("issues: write")
	})

	it("ignores self-hosted jobs in workflows without pull_request triggers", async () => {
		const diagnostics = await runOnPlantedWorkflow(`
name: Nightly
on:
  schedule:
    - cron: "0 4 * * *"
jobs:
  nightly:
    runs-on:
      - self-hosted
      - mailwoman-data
    permissions:
      contents: read
      issues: write
    steps:
      - run: echo nightly
`)

		expect(diagnostics).toEqual([])
	})
})
