// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { expect, test } from "vitest"

import {
	CLIENT_SURFACES,
	pythonInitPy,
	pythonPyproject,
	pythonReadme,
	rustCargoToml,
	rustLibRs,
	rustReadme,
} from "#tools/generate-clients"

test("pythonPyproject interpolates the given version and declares Apache-2.0 with plain LICENSE", () => {
	const toml = pythonPyproject("5.10.1")

	expect(toml).toContain('name = "mailwoman-client"')
	expect(toml).toContain('version = "5.10.1"')
	expect(toml).toContain('license = "Apache-2.0"')
	expect(toml).toContain('license-files = ["LICENSE"]')
	expect(toml).toContain('Homepage = "https://mailwoman.post"')
	expect(toml).not.toContain("COMMERCIAL-LICENSE.md")
	expect(toml).not.toContain("AGPL-3.0-only")

	for (const surface of CLIENT_SURFACES) {
		expect(toml).toContain(`mailwoman_client/${surface}`)
	}
})

test("pythonReadme documents Apache-2.0 client licensing without stale unpublished warnings", () => {
	const readme = pythonReadme()

	expect(readme).toContain("`Apache-2.0`")
	expect(readme).toContain("https://mailwoman.post")
	expect(readme).toContain("AGPL-3.0-only OR LicenseRef-Commercial")
	expect(readme).not.toContain("Not yet published")
})

test("pythonInitPy defines an ergonomics class for every surface", () => {
	const source = pythonInitPy()

	for (const surface of CLIENT_SURFACES) {
		const base = `_${surface[0]!.toUpperCase()}${surface.slice(1)}Base`

		expect(source).toContain(`from .${surface}.client import Client as ${base}`)
		expect(source).toContain(`(${base}):`)
	}
})

test("rustCargoToml interpolates the given version and declares Apache-2.0 with plain LICENSE", () => {
	const toml = rustCargoToml("5.10.1")

	expect(toml).toContain('name = "mailwoman-client"')
	expect(toml).toContain('version = "5.10.1"')
	expect(toml).toContain('license = "Apache-2.0"')
	expect(toml).toContain('"LICENSE"')
	expect(toml).toContain('homepage = "https://mailwoman.post"')
	expect(toml).not.toContain("COMMERCIAL-LICENSE.md")
	expect(toml).not.toContain("AGPL-3.0-only")
})

test("rustReadme documents Apache-2.0 client licensing without stale unpublished warnings", () => {
	const readme = rustReadme()

	expect(readme).toContain("`Apache-2.0`")
	expect(readme).toContain("https://mailwoman.post")
	expect(readme).toContain("AGPL-3.0-only OR LicenseRef-Commercial")
	expect(readme).not.toContain("Not yet published")
})

test("rustLibRs declares a generate_api! module + a *_local() constructor for every surface", () => {
	const source = rustLibRs()

	for (const surface of CLIENT_SURFACES) {
		expect(source).toContain(`pub mod ${surface} {`)
		expect(source).toContain(`progenitor::generate_api!("openapi/${surface}.json");`)
	}

	expect(source).toContain("pub fn mailwoman_local() -> mailwoman::Client {")
	expect(source).not.toContain("mailwoman_hosted")
})

test("emitterCLIPath resolves every surface to the compiled bin its manifest declares", async () => {
	const { sep } = await import("path-ts")
	const { emitterCLIPath } = await import("#tools/generate-clients")

	for (const surface of CLIENT_SURFACES) {
		const cli = await emitterCLIPath(surface)

		expect(cli.split(sep)).toContain("packages")
		expect(cli.split(sep)).toContain(surface)

		await expect(pathExists(cli), `${surface}: ${cli} does not exist — run \`yarn compile\``).resolves.toBe(true)
	}
})
