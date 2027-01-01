// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Checks that every document granting first-party rights mentions the licensor.
 *
 *   The check tests only that the licensor's name appears in each document. It doesn't compare what each document
 *   grants. The services operator, `Nirrius LLC`, isn't the copyright holder and is intentionally left out.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { resolvePath } from "path-ts"

import { type Diagnostic, DiagnosticSeverity, type RepoCheck } from "#repo-health/check"

/**
 * The licensor's name as the rights documents spell it.
 */
const LICENSOR = "Sister Software"

/**
 * The documents that grant, receive or describe first-party rights, each with its role.
 *
 * The `weights-rights` check covers the generated per-package `LICENSE.md` files.
 */
const RIGHTS_DOCUMENTS: ReadonlyArray<readonly [path: string, role: string]> = [
	["LICENSE.md", "the open-source grant"],
	["LICENSING.md", "the layered monorepo licensing policy and package index"],
	["COMMERCIAL-LICENSE.md", "the commercial reference template"],
	["CONTRIBUTING.md", "the contributor grant this repository relies on to sublicense a contribution"],
	["docs/articles/license/index.mdx", "the public license overview page"],
	["docs/legal/terms/commercial-2026-10.mdx", "the checkout agreement sold until commercial-2026-11"],
	["docs/legal/terms/commercial-2026-11.mdx", "the checkout agreement sold until commercial-2026-12"],
	["docs/legal/terms/commercial-2026-12.mdx", "the checkout agreement sold until commercial-2027-01"],
	["docs/legal/terms/commercial-2027-01.mdx", "the checkout agreement sold until commercial-2027-02"],
	["docs/legal/terms/commercial-2027-02.mdx", "the versioned checkout agreement"],
	["docs/legal/terms/commercial-training-2026-11.mdx", "the earlier written training agreement's published terms"],
	["docs/legal/terms/commercial-training-2026-12.mdx", "the written training agreement's published terms"],
]

/**
 * The `rights-chain` check.
 *
 * It reports one error for each rights document that's unreadable or lacks the licensor's name.
 */
export const rightsChainCheck: RepoCheck = {
	id: "rights-chain",
	description: "Every document granting first-party rights names the licensor.",
	async run(context) {
		const diagnostics: Diagnostic[] = []

		for (const [path, role] of RIGHTS_DOCUMENTS) {
			let text: string

			try {
				text = await readLocalTextFile(resolvePath(context.repoRoot, path))
			} catch {
				diagnostics.push({
					severity: DiagnosticSeverity.Error,
					message: `${path} is ${role} and could not be read, so the rights chain cannot be traced through it`,
					file: path,
					line: null,
					details: null,
				})

				continue
			}

			if (text.includes(LICENSOR)) continue

			diagnostics.push({
				severity: DiagnosticSeverity.Error,
				message: `${path} is ${role} and never names ${LICENSOR} — a licensee reading it alone cannot tell who grants the rights`,
				file: path,
				line: null,
				details: null,
			})
		}

		return diagnostics
	},
}
