// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { spawnSync } from "node:child_process"
import { dirname, resolve } from "node:path"
import { fileURLToPath } from "node:url"

import { build } from "esbuild"
import { afterEach, describe, expect, it, vi } from "vitest"

import { createInkLogSink, createInkLogStream } from "#ink"
import { createPinoLogger, MAILWOMAN_LOG_LEVEL_ENV, readLogLevel } from "#node/runtime"
import { createCollectorLogger, isLogLevel, pinoLight, silentLogger, stringifyLoggedObject } from "#shared"

const PACKAGE_ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..")

const DIAGNOSTICS_SCRIPT = `
import { ConsoleLogger, createConsoleLogger } from "#index"
ConsoleLogger.info("info-line")
ConsoleLogger.debug("debug-line")
createConsoleLogger("client").debug("GET https://example.test/")
console.log("data-line")
`

afterEach(() => {
	vi.unstubAllEnvs()
})

describe("@mailwoman/logger core", () => {
	it("recognizes valid log levels and rejects arbitrary strings", () => {
		expect(isLogLevel("trace")).toBe(true)
		expect(isLogLevel("debug")).toBe(true)
		expect(isLogLevel("info")).toBe(true)
		expect(isLogLevel("warn")).toBe(true)
		expect(isLogLevel("error")).toBe(true)
		expect(isLogLevel("fatal")).toBe(true)
		expect(isLogLevel("verbose")).toBe(false)
		expect(isLogLevel(null)).toBe(false)
	})

	it("reads MAILWOMAN_LOG_LEVEL with a safe fallback", () => {
		vi.stubEnv(MAILWOMAN_LOG_LEVEL_ENV, "debug")
		expect(readLogLevel("warn")).toBe("debug")

		vi.stubEnv(MAILWOMAN_LOG_LEVEL_ENV, "not-a-level")
		expect(readLogLevel("warn")).toBe("warn")
	})

	it("records every level in createCollectorLogger without touching stdio", () => {
		const { logger, entries } = createCollectorLogger()

		logger.info({ port: 9895 }, "hello")
		logger.warn("degraded")
		logger.error("boom")

		expect(entries).toEqual([
			{ level: "info", args: [{ port: 9895 }, "hello"] },
			{ level: "warn", args: ["degraded"] },
			{ level: "error", args: ["boom"] },
		])
	})

	it("silentLogger discards every level without throwing", () => {
		const logger = silentLogger()

		expect(() => {
			logger.trace("t")
			logger.debug("d")
			logger.info("i")
			logger.warn("w")
			logger.error("e")
			logger.fatal("f")
		}).not.toThrow()
	})

	it("pinoLight exposes level metadata and scoped prefix children", () => {
		const logger = pinoLight({ name: "engine", level: "warn" })
		const child = logger.prefix("resolver")

		expect(logger.level).toBe("warn")
		expect(child.level).toBe("warn")
		expect(() => child.debug("filtered")).not.toThrow()
	})

	it("createPinoLogger emits structured Pino JSON records into a custom stream", async () => {
		const sink = createInkLogSink()
		const stream = createInkLogStream(sink)
		const logger = await createPinoLogger({ name: "serve", level: "info", stream })

		logger.debug("suppressed")
		logger.info({ port: 9895 }, "server listening")
		logger.warn("weights missing")

		await new Promise<void>((done) => {
			stream.end(() => done())
		})

		const records = sink.snapshot()

		expect(records).toHaveLength(2)

		expect(records[0]).toMatchObject({
			level: "info",
			name: "serve",
			msg: "server listening",
			fields: { port: 9895 },
		})

		expect(records[1]).toMatchObject({
			level: "warn",
			name: "serve",
			msg: "weights missing",
		})
	})

	it("stringifyLoggedObject sorts keys and masks values by default", () => {
		const masked = stringifyLoggedObject({ Z_KEY: "secret", A_KEY: "abc" }, { description: "Env", showValues: false })

		expect(masked).toBe("Env\n\nA_KEY: ***\nZ_KEY: ******\n")

		const plain = stringifyLoggedObject({ A_KEY: "abc" }, { description: "Env", showValues: true })

		expect(plain).toBe("Env\n\nA_KEY: abc\n")
	})

	it("writes every Node diagnostic level to stderr and leaves stdout to data", () => {
		const result = spawnSync(process.execPath, ["--input-type=module", "-e", DIAGNOSTICS_SCRIPT], {
			cwd: PACKAGE_ROOT,
			encoding: "utf8",
			stdio: ["ignore", "pipe", "pipe"],
		})

		expect(result.status).toBe(0)
		expect(result.stdout).toBe("data-line\n")
		expect(result.stderr).toContain("[INFO] : info-line")
		expect(result.stderr).toContain("[DEBUG] : debug-line")
		expect(result.stderr).toContain("[DEBUG] (client): GET https://example.test/")
	})

	it("bundles `@mailwoman/logger` under workerd/browser conditions with zero Node or Pino imports", async () => {
		const result = await build({
			stdin: {
				contents: `
					import { ConsoleLogger, createLogger, silentLogger } from "@mailwoman/logger"
					export const out = [ConsoleLogger, createLogger({ name: "web" }), silentLogger()]
				`,
				resolveDir: PACKAGE_ROOT,
				loader: "ts",
			},
			bundle: true,
			format: "esm",
			platform: "browser",
			conditions: ["workerd", "worker", "browser"],
			write: false,
			metafile: true,
		})

		const inputs = Object.keys(result.metafile.inputs)
		const bundledText = result.outputFiles[0]?.text ?? ""

		expect(inputs.some((input) => input.includes("node_modules/pino"))).toBe(false)
		expect(inputs.some((input) => input.endsWith("browser.js") || input.endsWith("browser.ts"))).toBe(true)
		expect(bundledText).not.toContain("node:stream")
		expect(bundledText).not.toContain('import("pino")')
		expect(bundledText.length).toBeLessThan(4096)
	})
})
