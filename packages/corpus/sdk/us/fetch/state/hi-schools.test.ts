// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { createServer, type Server } from "node:http"
import type { AddressInfo } from "node:net"

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { afterAll, beforeAll, expect, test } from "vitest"
import writeXlsxFile, { type SheetData } from "write-excel-file/node"

import { fetchStateHISchools } from "#sdk/us/fetch/state/hi-schools"

const HEADER = ["code", "name", "address", "city", "zip"]

let server: Server
let sourceURL: string

/**
 * The version the test host states.
 * A test changes it to stand for a republished workbook.
 */
let etag = '"v1"'

beforeAll(async () => {
	const data = (rows: Array<Array<string | number>>): SheetData => rows as SheetData

	const workbook = await writeXlsxFile([
		{
			sheet: "HIDOE",
			data: data([HEADER, [335, "Ahuimanu Elem School", "47-470 Hui Aeko Place", "Kaneohe", 96_744]]),
		},
		{
			sheet: "PCS",
			data: data([HEADER, [901, "Voyager Public Charter School", "2428 Wilder Avenue", "Honolulu", 96_822]]),
		},
	]).toBuffer()

	server = createServer((req, res) => {
		res.writeHead(200, {
			"Content-Type": "application/vnd.openxmlformats-officedocument.spreadsheetml.sheet",
			ETag: etag,
		})

		res.end(req.method === "HEAD" ? undefined : workbook)
	})

	await new Promise<void>((resolve) => {
		server.listen(0, "127.0.0.1", () => resolve())
	})

	sourceURL = `http://127.0.0.1:${(server.address() as AddressInfo).port}/SchoolList.xlsx`
})

afterAll(() => server.close())

test("fetchStateHISchools retains and validates the source workbook, skips it while the host states the same version, and refetches a republished one", async () => {
	await using scratch = await temporaryDirectory("mailwoman-state-hi-schools-")
	const reports: string[] = []
	const options = { outRoot: scratch.path, sourceURL }

	await expect(fetchStateHISchools(options, (line) => reports.push(line))).resolves.toEqual({
		fetched: 1,
		skipped: 0,
		failed: 0,
		failedCodes: [],
	})

	const sourceDir = scratch.path("state-hi-schools")
	const workbookPath = sourceDir("HI_Public_Schools_List.xlsx")
	const manifest = await readLocalJSONFile<Record<string, unknown>>(sourceDir("MANIFEST.json"))

	await expect(pathExists(workbookPath)).resolves.toBe(true)
	await expect(pathExists(sourceDir("HI_Public_Schools_List.csv"))).resolves.toBe(false)
	expect(manifest.filename).toBe("HI_Public_Schools_List.xlsx")
	expect(manifest.source_url).toBe(sourceURL)
	expect(reports.some((line) => line.includes("HIDOE + PCS validated"))).toBe(true)

	await expect(fetchStateHISchools(options)).resolves.toEqual({
		fetched: 0,
		skipped: 1,
		failed: 0,
		failedCodes: [],
	})

	// The workbook on disk is unchanged, and only the publisher's version moved.
	etag = '"v2"'

	await expect(fetchStateHISchools(options)).resolves.toMatchObject({ fetched: 1, skipped: 0 })

	const refreshed = await readLocalJSONFile<Record<string, unknown>>(sourceDir("MANIFEST.json"))

	expect(refreshed.publisher_version).toBe('etag "v2"')
})
