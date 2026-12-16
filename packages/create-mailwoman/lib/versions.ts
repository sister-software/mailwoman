// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Shared version pins stamped into generated starter templates.
 *
 * `create-mailwoman` reads its own `package.json` version at runtime so coordinated monorepo
 * releases update all first-party package pins and Docker image tags automatically.
 */

import { readFile } from "node:fs/promises"
import { resolve } from "node:path"

/**
 * Published global neural model version used by browser asset staging scripts.
 */
export const DEFAULT_MODEL_VERSION = "12.6.0"

/**
 * Third-party devDependency floors kept aligned with the tested monorepo toolchain.
 */
export const TEMPLATE_DEV_VERSIONS = {
	vite: "^8.4.2",
	typescript: "^6.0.2",
	typesNode: "^26.6.11",
} as const

/**
 * Reads the installed `create-mailwoman` package version from its own `package.json`.
 */
export async function readOwnVersion(): Promise<string> {
	const pkgPath = resolve(import.meta.dirname, "..", "package.json")
	const raw = await readFile(pkgPath, "utf8")
	const parsed = JSON.parse(raw) as { version?: unknown }

	if (typeof parsed.version !== "string" || !parsed.version.trim()) {
		throw new Error(`Invalid package version in ${pkgPath}`)
	}

	return parsed.version.trim()
}
