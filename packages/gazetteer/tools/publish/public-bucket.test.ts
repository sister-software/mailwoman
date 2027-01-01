// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { gzip } from "@mailwoman/platform-node/fs/compression"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalFile } from "@mailwoman/platform-node/fs/writers"
import { sealDatabase } from "@mailwoman/sqlite/sealed/db"
import { describe, expect, it, vi } from "vitest"

import {
	IMMUTABLE_CACHE_CONTROL,
	MUTABLE_CACHE_CONTROL,
	planPublicBucketUploads,
	publishToPublicBucket,
	writePairIndexManifests,
} from "#tools/publish/public-bucket"

describe("publishToPublicBucket", () => {
	it("plans stable keys and the cache metadata used by browser range requests", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("en-us", "v10.0.0"))
		await writeLocalFile("model", directory.path("en-us", "v10.0.0", "model.onnx"))
		await writeLocalFile("{}", directory.path("en-us", "releases.json"))

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")

		expect(
			uploads.map(({ relativePath, key, contentType, cacheControl }) => ({
				relativePath,
				key,
				contentType,
				cacheControl,
			}))
		).toEqual([
			{
				relativePath: "en-us/releases.json",
				key: "mailwoman/en-us/releases.json",
				contentType: "application/json",
				cacheControl: MUTABLE_CACHE_CONTROL,
			},
			{
				relativePath: "en-us/v10.0.0/model.onnx",
				key: "mailwoman/en-us/v10.0.0/model.onnx",
				contentType: "application/octet-stream",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
			},
		])
	})

	it("gzip-encodes whole-fetch binaries including .mwn1, .rbq1, and .rbm1 and leaves range-read databases identity-encoded", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("en-us", "v12.2.0"))
		await makeDirectories(directory.path("span-embed", "v1", "by-country-v2"))
		await writeLocalFile("fst", directory.path("en-us", "v12.2.0", "fst-en-US-slim.bin"))
		await writeLocalFile("db", directory.path("en-us", "v12.2.0", "candidate.db"))
		await writeLocalFile("model", directory.path("en-us", "v12.2.0", "model.onnx"))
		await writeLocalFile("MWN1", directory.path("en-us", "v12.2.0", "model.mwn1"))
		await writeLocalFile("rows", directory.path("en-us", "v12.2.0", "embeddings.rows"))
		await writeLocalFile("RBQ1", directory.path("span-embed", "v1", "by-country-v2", "us.rbq1"))
		await writeLocalFile("RBM1", directory.path("span-embed", "v1", "by-country-v2", "us.meta.rbm1"))

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")
		const encodings = Object.fromEntries(uploads.map((upload) => [upload.relativePath, upload.contentEncoding]))

		expect(encodings).toEqual({
			"en-us/v12.2.0/candidate.db": null,
			"en-us/v12.2.0/embeddings.rows": null,
			"en-us/v12.2.0/fst-en-US-slim.bin": "gzip",
			"en-us/v12.2.0/model.mwn1": "gzip",
			"en-us/v12.2.0/model.onnx": "gzip",
			"span-embed/v1/by-country-v2/us.meta.rbm1": "gzip",
			"span-embed/v1/by-country-v2/us.rbq1": "gzip",
		})

		const mwn1 = uploads.find((upload) => upload.relativePath === "en-us/v12.2.0/model.mwn1")
		const rbq1 = uploads.find((upload) => upload.relativePath === "span-embed/v1/by-country-v2/us.rbq1")
		const rbm1 = uploads.find((upload) => upload.relativePath === "span-embed/v1/by-country-v2/us.meta.rbm1")

		expect(mwn1).toMatchObject({
			contentType: "application/octet-stream",
			cacheControl: IMMUTABLE_CACHE_CONTROL,
			contentEncoding: "gzip",
		})

		expect(rbq1).toMatchObject({
			contentType: "application/octet-stream",
			cacheControl: IMMUTABLE_CACHE_CONTROL,
			contentEncoding: "gzip",
		})

		expect(rbm1).toMatchObject({
			contentType: "application/octet-stream",
			cacheControl: IMMUTABLE_CACHE_CONTROL,
			contentEncoding: "gzip",
		})
	})

	it("refuses a precompressed .rbq1 or .rbm1 file before invoking the upload transport", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("span-embed", "v1", "by-country-v2"))
		await writeLocalFile(await gzip("RBQ1"), directory.path("span-embed", "v1", "by-country-v2", "us.rbq1"))
		const upload = vi.fn()

		await expect(publishToPublicBucket({ src: directory.path, upload })).rejects.toThrow(
			/span-embed\/v1\/by-country-v2\/us\.rbq1: the staged file is already gzip data/
		)

		expect(upload).not.toHaveBeenCalled()
	})

	it("refuses a precompressed .mwn1 file before invoking the upload transport", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("en-us", "v12.2.0"))
		await writeLocalFile(await gzip("MWN1"), directory.path("en-us", "v12.2.0", "model.mwn1"))
		const upload = vi.fn()

		await expect(publishToPublicBucket({ src: directory.path, upload })).rejects.toThrow(
			/en-us\/v12\.2\.0\/model\.mwn1: the staged file is already gzip data/
		)

		expect(upload).not.toHaveBeenCalled()
	})

	it("refuses a whole-fetch binary that is already gzip data before invoking the upload transport", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("en-us", "v10.0.0"))
		await writeLocalFile(await gzip("PCB1"), directory.path("en-us", "v10.0.0", "postcode-de.bin"))
		const upload = vi.fn()

		await expect(publishToPublicBucket({ src: directory.path, upload })).rejects.toThrow(
			/en-us\/v10\.0\.0\/postcode-de\.bin: the staged file is already gzip data/
		)

		expect(upload).not.toHaveBeenCalled()
	})

	it("refuses an unsealed street-tier database before invoking the upload transport, and admits it sealed", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		const database = directory.path("street", "us", "hi", "situs.db")
		await makeDirectories(directory.path("street", "us", "hi"))
		await writeLocalFile("", database)
		const upload = vi.fn()

		await expect(publishToPublicBucket({ src: directory.path, upload })).rejects.toThrow(
			/street\/us\/hi\/situs\.db: the staged database is not sealed/
		)

		expect(upload).not.toHaveBeenCalled()

		await sealDatabase(database)

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")

		expect(uploads.map((entry) => entry.key)).toEqual(["mailwoman/street/us/hi/situs.db"])
	})

	it("marks streets/index.json and streets/<cc>/<ver>/manifest.json mutable and requires sealed streets/*.db files", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-streets-")
		const database = directory.path("streets", "us", "2026-12-10", "us-ny.db")

		await makeDirectories(directory.path("streets", "us", "2026-12-10"))
		await writeLocalFile("{}", directory.path("streets", "index.json"))
		await writeLocalFile("{}", directory.path("streets", "us", "2026-12-10", "manifest.json"))
		await writeLocalFile("", database)

		await expect(planPublicBucketUploads(directory.path, "mailwoman")).rejects.toThrow(
			/streets\/us\/2026-12-10\/us-ny\.db: the staged database is not sealed/
		)

		await sealDatabase(database)

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")

		expect(
			uploads.map(({ relativePath, cacheControl, contentEncoding }) => ({
				relativePath,
				cacheControl,
				contentEncoding,
			}))
		).toEqual([
			{
				relativePath: "streets/index.json",
				cacheControl: MUTABLE_CACHE_CONTROL,
				contentEncoding: null,
			},
			{
				relativePath: "streets/us/2026-12-10/manifest.json",
				cacheControl: MUTABLE_CACHE_CONTROL,
				contentEncoding: null,
			},
			{
				relativePath: "streets/us/2026-12-10/us-ny.db",
				cacheControl: IMMUTABLE_CACHE_CONTROL,
				contentEncoding: null,
			},
		])
	})

	it("admits gzip data under an identity-encoded extension", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("en-us", "v10.0.0"))
		await writeLocalFile(await gzip("rows"), directory.path("en-us", "v10.0.0", "embeddings.rows"))

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")

		expect(uploads.map((upload) => [upload.relativePath, upload.contentEncoding])).toEqual([
			["en-us/v10.0.0/embeddings.rows", null],
		])
	})

	it("refuses a flat pair-index key before invoking the upload transport", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("pair-index"))
		await writeLocalFile("index", directory.path("pair-index", "pair-index-gb.bin"))
		const upload = vi.fn()

		await expect(publishToPublicBucket({ src: directory.path, upload })).rejects.toThrow(
			/pair-index\/2026-10-17\/pair-index-gb\.bin/
		)

		expect(upload).not.toHaveBeenCalled()
	})

	it("writes each pair-index generation's manifest from its staged binaries and publishes it beside them", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("pair-index", "2026-10-17"))
		await writeLocalFile("nz", directory.path("pair-index", "2026-10-17", "pair-index-nz.bin"))
		await writeLocalFile("gb", directory.path("pair-index", "2026-10-17", "pair-index-gb.bin"))
		await writeLocalFile("us", directory.path("pair-index", "2026-10-17", "pair-index-us.bin"))

		const upload = vi.fn()
		const result = await publishToPublicBucket({ src: directory.path, upload })

		const manifest = upload.mock.calls
			.map(([asset]) => asset as { relativePath: string; contentType: string; cacheControl: string })
			.find((asset) => asset.relativePath === "pair-index/2026-10-17/index.json")

		expect(result.objects).toBe(4)
		expect(manifest).toMatchObject({ contentType: "application/json", cacheControl: IMMUTABLE_CACHE_CONTROL })

		await expect(readLocalJSONFile(directory.path("pair-index", "2026-10-17", "index.json"))).resolves.toEqual({
			version: "2026-10-17",
			countries: ["gb", "nz", "us"],
		})
	})

	it("leaves a staged manifest alone when its generation holds no binary, so a manifest can ship by itself", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("pair-index", "2026-10-17"))

		await writeLocalFile(
			'{"version":"2026-10-17","countries":["gb"]}',
			directory.path("pair-index", "2026-10-17", "index.json")
		)

		await expect(writePairIndexManifests(directory.path)).resolves.toEqual([])

		const uploads = await planPublicBucketUploads(directory.path, "mailwoman")

		expect(uploads.map((upload) => upload.relativePath)).toEqual(["pair-index/2026-10-17/index.json"])
	})

	it("refuses to plan a pair-index generation that lacks its manifest", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await makeDirectories(directory.path("pair-index", "2026-10-17"))
		await writeLocalFile("gb", directory.path("pair-index", "2026-10-17", "pair-index-gb.bin"))

		await expect(planPublicBucketUploads(directory.path, "mailwoman")).rejects.toThrow(
			/pair-index\/2026-10-17 without its index\.json/
		)
	})

	it("does not read credentials or invoke the transport during a dry run", async () => {
		await using directory = await temporaryDirectory("mw-public-bucket-")
		await writeLocalFile("{}", directory.path("releases.json"))

		const upload = vi.fn()
		const lines: string[] = []

		const result = await publishToPublicBucket({
			src: directory.path,
			dryRun: true,
			env: {},
			upload,
			onObject: (line) => lines.push(line),
		})

		expect(result).toMatchObject({ bucket: "mailwoman-public", prefix: "mailwoman", objects: 1, bytes: 2 })
		expect(upload).not.toHaveBeenCalled()
		expect(lines[0]).toContain("[dry-run] mailwoman/releases.json")
	})
})
