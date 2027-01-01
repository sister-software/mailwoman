// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Installs the libtorch archive the trainer crates link: `libtorch-shared-with-deps`
 *   at its pinned version and sha256, unpacked to `<out>/libtorch`.
 *
 *   The default `--out` is the repository's git-ignored `.cache`, where the
 *   root `.cargo/config.toml` points `LIBTORCH`, so `cargo build --workspace`
 *   and `cargo test -p trainer-loop` find it with no variable set.
 *
 *   Usage:
 *     node packages/mailwoman/tools/training/libtorch.run.ts [--variant cpu | cu130] [--out <dir>]
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { makeDirectories, removePathIfPresent, writeLocalBuffer } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { resolvePath } from "path-ts"

const LIBTORCH_VERSION = "2.13.0"

const TrainerVariant = {
	CPU: "cpu",
	CUDA: "cu130",
} as const

type TrainerVariant = (typeof TrainerVariant)[keyof typeof TrainerVariant]

const LIBTORCH_ARCHIVE_SHA256: Readonly<Record<TrainerVariant, string>> = {
	cpu: "edbf4cbed78433d803e90a65f1752e57783d164bce66c95c0872b2ab8f5c159e",
	cu130: "945c5a3d946a28b387ad9dc9fddda7ba03e35fae1375b84ebff15df789436f82",
}

function libtorchArchiveURL(variant: TrainerVariant): string {
	return `https://download.pytorch.org/libtorch/${variant}/libtorch-shared-with-deps-${LIBTORCH_VERSION}%2B${variant}.zip`
}

const { values } = parseArguments({
	options: {
		variant: { type: "string", default: TrainerVariant.CPU },
		out: { type: "string" },
	},
})

const variant = values.variant as TrainerVariant

if (!Object.values(TrainerVariant).includes(variant)) {
	throw new Error(`--variant must be one of ${Object.values(TrainerVariant).join(", ")}, not ${values.variant}`)
}

const out = values.out ? resolvePath(values.out).toString() : repoRootPath(".cache").toString()
const installed = resolvePath(out, "libtorch").toString()
const stamp = resolvePath(installed, `.mailwoman-${LIBTORCH_VERSION}-${variant}`).toString()

if (await pathExists(stamp)) {
	console.log(`${installed}: libtorch ${LIBTORCH_VERSION}+${variant} already installed`)
} else {
	const url = libtorchArchiveURL(variant)
	const response = await fetch(url)

	if (!response.ok) throw new Error(`${url} answered ${response.status}`)

	const bytes = new Uint8Array(await response.arrayBuffer())
	const digest = sha256Hex(bytes)

	if (digest !== LIBTORCH_ARCHIVE_SHA256[variant]) {
		throw new Error(`${url} has sha256 ${digest}, and image.ts pins ${LIBTORCH_ARCHIVE_SHA256[variant]}`)
	}

	const archive = resolvePath(out, `libtorch-${LIBTORCH_VERSION}-${variant}.zip`).toString()

	await makeDirectories(out)
	await removePathIfPresent(installed)
	await writeLocalBuffer(bytes, archive)
	await runFile("unzip", ["-q", archive, "-d", out])
	await removePathIfPresent(archive)
	await writeLocalBuffer(new Uint8Array(), stamp)

	console.log(`${installed}: libtorch ${LIBTORCH_VERSION}+${variant} (${bytes.length} bytes, sha256 ${digest})`)
}
