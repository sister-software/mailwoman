// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { createInkLogger, createInkLogSink, createInkLogStream, parsePinoLogLine } from "#ink"

describe("@mailwoman/logger/ink", () => {
	it("parses Pino NDJSON lines, mapping numeric levels and preserving extra fields", () => {
		const record = parsePinoLogLine(
			'{"level":40,"time":1700000000000,"pid":123,"hostname":"host","name":"api","port":9895,"msg":"degraded"}'
		)

		expect(record).toEqual({
			time: 1_700_000_000_000,
			level: "warn",
			name: "api",
			msg: "degraded",
			fields: { port: 9895 },
		})
	})

	it("returns null for blank lines and falls back to plain info records for non-JSON text", () => {
		expect(parsePinoLogLine("   ")).toBeNull()

		expect(parsePinoLogLine("plain warning line")).toMatchObject({
			level: "info",
			msg: "plain warning line",
			fields: {},
		})
	})

	it("handles split chunks across writes and enforces the bounded maxEntries window", async () => {
		const sink = createInkLogSink({ maxEntries: 2 })
		const seen: string[] = []
		const unsubscribe = sink.subscribe((record) => seen.push(record.msg))
		const stream = createInkLogStream(sink)

		stream.write('{"level":30,"time":1,"msg":"first"}\n{"level":50,"ti')
		stream.write('me":2,"msg":"second"}\n{"level":60,"time":3,"msg":"third"}')

		await new Promise<void>((resolve) => {
			stream.end(() => resolve())
		})

		unsubscribe()

		expect(seen).toEqual(["first", "second", "third"])
		expect(sink.snapshot().map((entry) => entry.msg)).toEqual(["second", "third"])
		expect(sink.snapshot().map((entry) => entry.level)).toEqual(["error", "fatal"])
	})

	it("createInkLogger filters below its configured level and attaches structured fields", () => {
		const sink = createInkLogSink()
		const logger = createInkLogger(sink, { name: "pull", level: "warn" })

		logger.info("ignored")
		logger.warn({ bundle: "places" }, "retrying transfer")
		logger.error(new Error("socket closed"))

		const records = sink.snapshot()

		expect(records).toHaveLength(2)

		expect(records[0]).toMatchObject({
			level: "warn",
			name: "pull",
			msg: "retrying transfer",
			fields: { bundle: "places" },
		})

		expect(records[1]).toMatchObject({
			level: "error",
			name: "pull",
			msg: "socket closed",
		})
	})
})
