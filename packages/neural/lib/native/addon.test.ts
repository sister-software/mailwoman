// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, test } from "vitest"

import { detectLinuxLibc, nativeAddonFilenames } from "#native/addon"

describe("nativeAddonFilenames", () => {
	test("prefers explicit glibc filenames on Linux gnu hosts with legacy fallback", () => {
		expect(nativeAddonFilenames("linux", "x64", "gnu")).toEqual([
			"neural-infer-node.linux-x64-gnu.node",
			"neural-infer-node.linux-x64.node",
		])

		expect(nativeAddonFilenames("linux", "arm64", "gnu")).toEqual([
			"neural-infer-node.linux-arm64-gnu.node",
			"neural-infer-node.linux-arm64.node",
		])
	})

	test("restricts Linux musl hosts to musl artifacts without falling back to glibc", () => {
		expect(nativeAddonFilenames("linux", "x64", "musl")).toEqual(["neural-infer-node.linux-x64-musl.node"])
		expect(nativeAddonFilenames("linux", "arm64", "musl")).toEqual(["neural-infer-node.linux-arm64-musl.node"])
	})

	test("returns platform-arch filenames on macOS and Windows", () => {
		expect(nativeAddonFilenames("darwin", "arm64")).toEqual(["neural-infer-node.darwin-arm64.node"])
		expect(nativeAddonFilenames("win32", "x64")).toEqual(["neural-infer-node.win32-x64.node"])
	})
})

describe("detectLinuxLibc", () => {
	test("returns a valid Linux libc identifier", () => {
		expect(["gnu", "musl"]).toContain(detectLinuxLibc())
	})
})
