// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { weightsCachePackageDir } from "@mailwoman/neural/weights"
import { temporaryDirectory, type TemporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { afterEach, beforeEach, describe, expect, test } from "vitest"

import { buildWeightsInstallArgs, probeWeights } from "#cli-kit/weights-guard"

// Must be a locale no weights package can resolve.
// This breaks if one is published.
const LOCALE = "pt-BR"

let cacheRoot: TemporaryDirectory

beforeEach(async () => {
	cacheRoot = await temporaryDirectory("mailwoman-guard-")
})

afterEach(() => cacheRoot[Symbol.asyncDispose]())

describe("buildWeightsInstallArgs", () => {
	test("targets the cache prefix with the locale package at latest", () => {
		expect(buildWeightsInstallArgs("en-US", "/cache/root")).toEqual([
			"install",
			"--prefix",
			"/cache/root",
			"--no-audit",
			"--no-fund",
			"--loglevel",
			"error",
			"@mailwoman/neural-weights-en-us@latest",
		])
	})

	test("honors an explicit spec", () => {
		expect(buildWeightsInstallArgs("fr-FR", "/c", "6.0.0")).toContain("@mailwoman/neural-weights-fr-fr@6.0.0")
	})
})

describe("probeWeights", () => {
	test("ok=false with an actionable detail when nothing resolves", async () => {
		const probe = await probeWeights(LOCALE, cacheRoot.path.toString())

		expect(probe.ok).toBe(false)
		expect(probe.detail).toMatch(/Could not resolve/)
		expect(probe.detail).toContain(weightsCachePackageDir(cacheRoot.path, LOCALE).toString())
	})

	test("ok=true against a binary-carrying cache install", async () => {
		const packageDir = weightsCachePackageDir(cacheRoot.path, LOCALE)

		await makeDirectories(packageDir)
		await writeLocalTextFile("stub", packageDir("model.onnx"))
		await writeLocalTextFile("stub", packageDir("tokenizer.model"))

		await expect(probeWeights(LOCALE, cacheRoot.path.toString())).resolves.toEqual({ ok: true })
	})

	test("ok=false against a metadata-only cache install (the code-only-release tarball)", async () => {
		const packageDir = weightsCachePackageDir(cacheRoot.path, LOCALE)

		await makeDirectories(packageDir)
		await writeLocalTextFile("{}", packageDir("model-card.json"))

		expect((await probeWeights(LOCALE, cacheRoot.path.toString())).ok).toBe(false)
	})
})
