// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Public programmatic surface for `create-mailwoman`.
 */

import { parseArgs } from "node:util"

import {
	isProxyAdapter,
	isTemplateID,
	PROXY_ADAPTERS,
	type ProxyAdapter,
	TEMPLATE_IDS,
	type TemplateID,
} from "#templates"

/**
 * Supported JavaScript package managers for dependency installation.
 */
export const PACKAGE_MANAGERS = ["npm", "yarn", "pnpm", "bun"] as const

export type PackageManager = (typeof PACKAGE_MANAGERS)[number]

export interface ParsedCLIArgs {
	readonly targetDir?: string
	readonly template?: TemplateID
	readonly adapter?: ProxyAdapter
	readonly packageManager?: PackageManager
	readonly mailwomanVersion?: string
	readonly withOS: boolean
	readonly yes: boolean
	readonly install?: boolean
	readonly force: boolean
	readonly list: boolean
	readonly help: boolean
	readonly version: boolean
}

export function isPackageManager(value: string): value is PackageManager {
	return (PACKAGE_MANAGERS as readonly string[]).includes(value)
}

/**
 * Detects the invoking package manager from `npm_config_user_agent`.
 */
export function detectPackageManager(userAgent: string | undefined): PackageManager {
	if (!userAgent) return "npm"

	if (userAgent.startsWith("pnpm/")) return "pnpm"

	if (userAgent.startsWith("yarn/")) return "yarn"

	if (userAgent.startsWith("bun/")) return "bun"

	return "npm"
}

/**
 * Parses CLI arguments using `node:util` `parseArgs`.
 */
export function parseCLIArgs(argv: readonly string[]): ParsedCLIArgs {
	const { values, positionals } = parseArgs({
		args: [...argv],
		allowPositionals: true,
		options: {
			template: { type: "string", short: "t" },
			adapter: { type: "string" },
			pm: { type: "string" },
			"mailwoman-version": { type: "string" },
			"with-os": { type: "boolean", default: false },
			yes: { type: "boolean", short: "y", default: false },
			install: { type: "boolean" },
			"no-install": { type: "boolean" },
			force: { type: "boolean", default: false },
			list: { type: "boolean", default: false },
			help: { type: "boolean", short: "h", default: false },
			version: { type: "boolean", short: "v", default: false },
		},
	})

	let template: TemplateID | undefined

	if (values.template != null) {
		if (!isTemplateID(values.template)) {
			throw new Error(`Unknown template "${values.template}". Valid templates: ${TEMPLATE_IDS.join(", ")}`)
		}

		template = values.template
	}

	let adapter: ProxyAdapter | undefined

	if (values.adapter != null) {
		if (!isProxyAdapter(values.adapter)) {
			throw new Error(`Unknown adapter "${values.adapter}". Valid adapters: ${PROXY_ADAPTERS.join(", ")}`)
		}

		adapter = values.adapter
	}

	let packageManager: PackageManager | undefined

	if (values.pm != null) {
		if (!isPackageManager(values.pm)) {
			throw new Error(`Unknown package manager "${values.pm}". Valid values: ${PACKAGE_MANAGERS.join(", ")}`)
		}

		packageManager = values.pm
	}

	let install: boolean | undefined

	if (values["no-install"]) {
		install = false
	} else if (values.install) {
		install = true
	}

	return {
		targetDir: positionals[0],
		template,
		adapter,
		packageManager,
		mailwomanVersion: values["mailwoman-version"],
		withOS: Boolean(values["with-os"]),
		yes: Boolean(values.yes),
		install,
		force: Boolean(values.force),
		list: Boolean(values.list),
		help: Boolean(values.help),
		version: Boolean(values.version),
	}
}

export {
	isProxyAdapter,
	isTemplateID,
	PROXY_ADAPTERS,
	type ProxyAdapter,
	scaffoldProject,
	type ScaffoldOptions,
	type ScaffoldResult,
	TEMPLATE_IDS,
	TEMPLATES,
	type TemplateID,
	type TemplateMeta,
} from "#templates"

export { DEFAULT_MODEL_VERSION, readOwnVersion, TEMPLATE_DEV_VERSIONS } from "#versions"
