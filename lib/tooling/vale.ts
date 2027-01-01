// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Where the Vale prose linter is, for every caller that spawns it.
 *
 *   `@vvago/vale` has published both a native binary and a Node launcher, so the
 *   manifest's own `bin` field is the interface and is read at call time.
 */

import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { resolvePackageCommand, type PackageCommand } from "@mailwoman/platform-node/module/package-command"
import { resolvePackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import { PathBuilder } from "path-ts"

/**
 * A Vale command uses the package command's executable and leading arguments.
 */
export type ValeCommand = PackageCommand

/**
 * Resolves Vale from the caller's dependencies and checks the native binary when Vale uses a Node launcher.
 *
 * @param base The caller's `import.meta.url`, so `@vvago/vale` resolves from the package that declares it.
 */
export async function valeCommand(base: string): Promise<ValeCommand> {
	const command = await resolvePackageCommand(base, "@vvago/vale", "vale")

	if (command.file === process.execPath) {
		await assertNativeBinaryPresent(resolvePackageJSON(base, "@vvago/vale"))
	}

	return command
}

/**
 * The launcher prints its own missing-binary message on stderr with exit code 1,
 * the same exit code a prose finding produces, so a caller reading only the exit
 * status would report a failed prose check for a failed download.
 */
async function assertNativeBinaryPresent(manifestPath: string): Promise<void> {
	// Built from the manifest's own directory: the binary is a postinstall artifact
	// with no `exports` entry, so a subpath resolution throws `MODULE_NOT_FOUND`
	// and cannot distinguish a missing download from an undeclared path.
	const nativePath = PathBuilder.from(manifestPath).dirname()(
		"native",
		process.platform === "win32" ? "vale.exe" : "vale"
	)

	if (await pathExists(nativePath)) return

	throw new Error(
		`@vvago/vale ships a launcher but ${nativePath} does not exist, so no prose check ran. The package's ` +
			"postinstall downloads that binary from the anonymous GitHub release API, which answers 403 once the " +
			"address has spent its quota, and `.yarnrc.yml` filters that failure to a warning. Re-run the postinstall " +
			"(`yarn rebuild @vvago/vale`) rather than reading this as a prose result."
	)
}
