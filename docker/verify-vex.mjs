// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Validates CycloneDX VEX JSON files or directories containing `*.vex.json` files.
 *
 * Standalone zero-dependency ESM script so CI container-security and docker-publish
 * workflows can run it without `yarn install`.
 */

import fs from "node:fs"
import path from "node:path"

/**
 * @param {string[]} args
 * @returns {string[]}
 */
function collectTargets(args) {
	const files = new Set()

	for (const arg of args) {
		if (!arg) continue

		const stat = fs.statSync(arg)

		if (stat.isDirectory()) {
			for (const entry of fs.readdirSync(arg)) {
				if (entry.endsWith(".vex.json")) {
					files.add(path.join(arg, entry))
				}
			}
		} else {
			files.add(arg)
		}
	}

	return [...files]
}

/**
 * @param {string} file
 */
function validateVexFile(file) {
	const doc = JSON.parse(fs.readFileSync(file, "utf8"))

	if (doc.bomFormat !== "CycloneDX" || !Array.isArray(doc.vulnerabilities)) {
		throw new Error(`Invalid CycloneDX VEX document: ${file}`)
	}

	if (typeof doc.metadata?.component?.purl !== "string" || doc.metadata.component.purl.trim() === "") {
		throw new Error(`Missing metadata.component.purl in VEX document: ${file}`)
	}

	for (const entry of doc.vulnerabilities) {
		if (!entry.id || !entry.analysis?.state || !entry.analysis?.detail) {
			throw new Error(`Incomplete VEX vulnerability entry in ${file}: ${JSON.stringify(entry)}`)
		}

		if (entry.analysis.state === "not_affected" && !entry.analysis.justification) {
			throw new Error(`Missing not_affected justification in ${file}: ${entry.id}`)
		}
	}

	console.log("Validated CycloneDX VEX:", file, "entries:", doc.vulnerabilities.length)
}

const targets = collectTargets(process.argv.slice(2))

if (!targets.length) {
	throw new Error("Usage: node docker/verify-vex.mjs <file-or-dir> [...]")
}

for (const file of targets) {
	validateVexFile(file)
}
