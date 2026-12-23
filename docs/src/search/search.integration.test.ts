// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The spec's acceptance list against the shipped `docs/build/search-index.db.gz`.
 *
 *   The test throws in CI when the file is absent rather than passing on an empty index.
 */

import { gunzip } from "@mailwoman/core/fs/compression"
import { readLocalBuffer } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/core/fs/temporary"
import { writeLocalFile } from "@mailwoman/core/fs/writers"
import { repoRootPath } from "@mailwoman/core/paths"
import { searchKnowledgeBase } from "@mailwoman/kb-worker/search"
import type { SearchDatabase } from "@mailwoman/kb-worker/search/database"
import type { SearchIndexDatabase } from "@mailwoman/kb-worker/search/schema"
import { DatabaseClient } from "@mailwoman/sqlite/client"
import { resolvePath } from "path-ts"
import { afterAll, beforeAll, describe, expect, test } from "vitest"

import { SEARCH_INDEX_FILENAME } from "./constants.ts"
import { nodeSearchDatabase } from "./database.node.ts"

const INDEX_FILE = repoRootPath("docs", "build", SEARCH_INDEX_FILENAME)
const WITHIN = 3

const ACCEPTANCE: [query: string, url: string][] = [
	["data and locales", "/reference/data-and-locales"],
	["how mailwoman turns text into a parse", "/explanation/parsing"],
	["validate records", "/guides/validate-records"],
	["parse in the browser", "/guides/parse-in-browser"],
	["cli", "/reference/cli"],
	["deployment", "/product/deployment"],
	["reverse geocoding", "/explanation/geocoding"],
	["autocomplete", "/guides/add-autocomplete"],
]

// The acceptance suite needs a docs build.
// CI has one in the docs-build job and refuses its absence.
// A local checkout without a build skips and reports that.
const indexAbsent = !(await pathExists(INDEX_FILE))
// oxlint-disable-next-line sister-software/no-process-globals -- the runner's `CI` flag isn't a project setting
const skipSuite = indexAbsent && !process.env.CI

let scratch: TemporaryDirectory | null = null
let client: DatabaseClient<SearchIndexDatabase> | null = null
let db: SearchDatabase

beforeAll(async () => {
	if (skipSuite) return

	if (indexAbsent) throw new Error(`${INDEX_FILE} is absent; run yarn workspace @mailwoman/docs build first`)

	scratch = await temporaryDirectory("search-acceptance-")
	const plainPath = resolvePath(scratch.path, "search-index.db")

	await writeLocalFile(await gunzip(await readLocalBuffer(INDEX_FILE)), plainPath)

	client = new DatabaseClient<SearchIndexDatabase>(plainPath, { readOnly: true })

	const { n } = client.prepare("SELECT count(*) AS n FROM records").get() as { n: number }
	const { records } = client.prepare("SELECT records FROM build").get() as { records: number }

	if (records !== n) throw new Error(`${INDEX_FILE} build row says ${records} records; the records table holds ${n}`)

	db = nodeSearchDatabase(client)
}, 120_000)

afterAll(async () => {
	client?.[Symbol.dispose]()
	await scratch?.[Symbol.asyncDispose]()
})

describe.skipIf(skipSuite)("the acceptance list", () => {
	test.each(ACCEPTANCE)(`returns the page for "%s" within the first ${WITHIN} hits`, async (query, url) => {
		const response = await searchKnowledgeBase(db, query, WITHIN)

		expect(response.hits.map((hit) => hit.url)).toContain(url)
	})
})
