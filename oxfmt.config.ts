// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { sisterSoftwareOxfmtConfig } from "@sister.software/oxfmt-config"
import type { OxfmtConfig } from "oxfmt"

const inheritedIgnores = Array.isArray(sisterSoftwareOxfmtConfig.ignorePatterns)
	? sisterSoftwareOxfmtConfig.ignorePatterns
	: []

const config: OxfmtConfig = {
	...sisterSoftwareOxfmtConfig,
	// `mailwoman/comment-reflow` owns comment layout.
	// Two formatters cannot own it at once.
	jsdoc: false,
	ignorePatterns: [...inheritedIgnores, "packages/create-mailwoman/templates/**", "docs/static/csaf/**"],
}

export default config
