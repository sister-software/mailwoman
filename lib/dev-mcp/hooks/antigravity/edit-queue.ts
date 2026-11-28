// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared pending-edit queue between Antigravity's `PostToolUse` and `PostInvocation` hooks.
 *
 * Antigravity's `PostToolUse` hook expects `{}` on stdout and cannot inject feedback directly.
 * `PostInvocation` runs right after the turn's tool calls finish and accepts `injectSteps`.
 *
 * This module writes file edits to a per-conversation temp file to bridge the two events.
 */

import { tempRootPath } from "@mailwoman/core/data-root"
import { readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { appendLocalTextFile, removePathIfPresent } from "@mailwoman/core/fs/writers"
import { stringifyJSON, tryParsingJSON } from "@mailwoman/core/values/json"
import { TextSpliterator } from "spliterator"

export interface PendingEdit {
	filePath: string
	source: string
}

function queuePath(conversationID: string): string {
	const safeID = conversationID.replaceAll(/[^\w-]/gu, "")

	return tempRootPath(`mailwoman-agy-edits-${safeID || "default"}.jsonl`)
}

/**
 * Appends one file edit to the conversation's pending queue for `PostInvocation` checks.
 */
export async function recordPendingEdit(conversationID: string, edit: PendingEdit): Promise<void> {
	await appendLocalTextFile(`${stringifyJSON(edit)}\n`, queuePath(conversationID))
}

/**
 * Reads and clears all pending file edits recorded for `conversationID`.
 */
export async function drainPendingEdits(conversationID: string): Promise<PendingEdit[]> {
	const path = queuePath(conversationID)

	if (!(await pathExists(path))) return []

	const raw = await readLocalTextFile(path)

	await removePathIfPresent(path)

	const edits: PendingEdit[] = []

	for (const line of TextSpliterator.from(raw)) {
		const trimmed = line.trim()

		if (!trimmed) continue

		const parsed = tryParsingJSON<Partial<PendingEdit>>(trimmed)

		if (typeof parsed?.filePath === "string" && parsed.filePath) {
			edits.push({
				filePath: parsed.filePath,
				source: typeof parsed.source === "string" ? parsed.source : "",
			})
		}
	}

	return edits
}
