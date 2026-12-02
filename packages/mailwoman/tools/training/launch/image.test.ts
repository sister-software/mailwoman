// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import {
	TRAINER_BUILD_INPUTS,
	TRAINER_DATA_FILES,
	TRAINER_WORKSPACE_CRATES,
	trainerBuildScript,
	trainerDependencyCommands,
	trainerImageName,
	TrainerLicense,
	trainerSourceFiles,
} from "#tools/training/launch/image"

describe("the commercial trainer image", () => {
	it("builds the commercial feature under its own name, and the open-source image without it", () => {
		expect(trainerBuildScript("cu130", TrainerLicense.Commercial)).toContain(
			"-p trainer-cli -p trainer-export --features trainer-cli/commercial"
		)

		expect(trainerBuildScript("cu130", TrainerLicense.Commercial)).toContain("/usr/local/bin/trainer-export")
		expect(trainerBuildScript("cu130", TrainerLicense.OpenSource)).not.toContain("commercial")
		expect(trainerBuildScript("cu130", TrainerLicense.OpenSource)).toContain("export TRAINER_CUDA_INCLUDE=")
		expect(trainerBuildScript("cpu", TrainerLicense.OpenSource)).not.toContain("TRAINER_CUDA_INCLUDE")

		expect(trainerImageName("cu130", "1.99.1", "0".repeat(64), TrainerLicense.Commercial)).toBe(
			"mailwoman-trainer-commercial-cu130-1.99.1-0000000000000000"
		)

		expect(trainerImageName("cu130", "1.99.1", "0".repeat(64), TrainerLicense.OpenSource)).toBe(
			"mailwoman-trainer-cu130-1.99.1-0000000000000000"
		)
	})

	it("ships the trust register the product-license crate embeds and the crate's sources", async () => {
		const files = await trainerSourceFiles()

		expect(files).toEqual(expect.arrayContaining([...TRAINER_BUILD_INPUTS]))
		expect(files).toContain("packages/license/crates/product-license/src/token.rs")
	})
})

describe("trainerSourceFiles", () => {
	it("lists the crates' sources and manifests, and leaves their tests, benches, examples and Markdown out", async () => {
		const files = await trainerSourceFiles()

		expect(files).toContain("Cargo.lock")
		expect(files).toContain("packages/trainer/crates/trainer-cli/src/main.rs")
		expect(files).toContain("packages/mtf/crates/mtf-sampler/Cargo.toml")

		// Cargo loads every member the root manifest declares, so a crate the trainer never builds still ships.
		expect(files.filter((path) => /^packages\/[^/]+\/crates\/[^/]+\/Cargo\.toml$/u.test(path)).length).toBeGreaterThan(
			files.filter((path) => /^packages\/(?:mtf|trainer)\/crates\/[^/]+\/Cargo\.toml$/u.test(path)).length
		)

		expect(files).toEqual(expect.arrayContaining([...TRAINER_DATA_FILES]))

		// A change to any of these keeps the published image, because the release build reads none of them.
		expect(files.filter((path) => /\/crates\/[^/]+\/(?:tests|benches|examples)\//u.test(path))).toEqual([])
		expect(files.filter((path) => path.endsWith(".md") || /\.test\.tsx?$/u.test(path))).toEqual([])
	})
})

describe("trainerDependencyCommands (#3530)", () => {
	it("writes manifests, lockfile, toolchain and stubs deterministically and matches the sandbox cargo command", async () => {
		const [first, second] = await Promise.all([
			trainerDependencyCommands("cu130", TrainerLicense.Commercial),
			trainerDependencyCommands("cu130", TrainerLicense.Commercial),
		])

		expect(first).toEqual(second)
		const joined = first.join("\n")

		expect(joined).toContain("/repo/Cargo.lock")
		expect(joined).toContain("/repo/Cargo.toml")
		expect(joined).toContain("/repo/rust-toolchain.toml")
		expect(joined).toContain("/repo/packages/trainer/crates/trainer-cli/Cargo.toml")
		expect(joined).toContain("/repo/packages/trainer/crates/trainer-cli/src/main.rs")
		expect(joined).toContain("/repo/packages/trainer/crates/trainer-model/build.rs")
		expect(joined).toContain("export TRAINER_CUDA_INCLUDE=")

		expect(joined).toContain(
			"cargo build --profile trainer --locked -p trainer-cli -p trainer-export --features trainer-cli/commercial"
		)

		// Source-only files must stay out of the dependency layer so Rust edits hit Modal's cache.
		expect(joined).not.toContain("packages/license/crates/product-license/src/token.rs")
		expect(joined).not.toContain("trust-register.json")
	})

	it("omits CUDA headers on CPU and commercial feature on open-source builds", async () => {
		const cpuOpen = (await trainerDependencyCommands("cpu", TrainerLicense.OpenSource)).join("\n")

		expect(cpuOpen).not.toContain("TRAINER_CUDA_INCLUDE")
		expect(cpuOpen).not.toContain("commercial")
		expect(cpuOpen).toContain("cargo build --profile trainer --locked -p trainer-cli -p trainer-export")
	})

	it("unpacks real sources with updated mtimes and cleans cached workspace stubs before building", () => {
		const script = trainerBuildScript("cu130", TrainerLicense.Commercial)

		expect(script).toContain("tar -xzm -C /repo")
		expect(script).toContain("cargo clean --profile trainer")

		for (const crate of TRAINER_WORKSPACE_CRATES) {
			expect(script, crate).toContain(`-p ${crate}`)
		}

		expect(script).toContain("trainer-export:")
	})
})
