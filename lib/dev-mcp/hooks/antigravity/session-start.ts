#!/usr/bin/env node
// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Antigravity SessionStart hook: injects the workspace export listing and the chat Vale rule digest.
 *
 * One process runs both steps to avoid two Node startups at session launch
 * and emits Antigravity's `injectSteps` schema.
 * Every error path emits `{}` so a hook failure never blocks a session from starting.
 */

import { repoRootPath } from "@mailwoman/core/paths"
import { stringifyJSON } from "@mailwoman/core/values/json"

import { orientationListing } from "#dev-mcp/hooks/session-orientation"
import { valeRuleDigest } from "#dev-mcp/hooks/vale/rule-digest"

async function main(): Promise<void> {
	const [orientation, digest] = await Promise.all([
		orientationListing(repoRootPath()).catch(() => ""),
		valeRuleDigest().catch(() => ""),
	])

	const injectSteps = [orientation, digest]
		.filter((text) => text.length > 0)
		.map((systemMessage) => ({ systemMessage: { systemMessage } }))

	process.stdout.write(stringifyJSON(injectSteps.length ? { injectSteps } : {}))
}

try {
	await main()
} catch {
	process.stdout.write("{}")
}
