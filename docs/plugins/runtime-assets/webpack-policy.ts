// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Browser/SSR bundle policy for the geocoder page.
 *
 *   This module contains the Docusaurus-specific bundle policy. It defines development aliases for workspace sources,
 *   SSR externals and the wasm asset rule. It also defines a cache key derived from the alias map. Package resolution for
 *   `@mailwoman/*` stays unchanged. Client-reachable packages provide a `browser` export condition. The `bundle-graph`
 *   health check rejects Node builtins on the client's static path.
 */

import type { Plugin } from "@docusaurus/types"
import { md5Hex } from "@mailwoman/core/crypto/hash"

import { buildWorkspaceAliases } from "./workspace/aliases.ts"
import { resolvePackageFile } from "./workspace/resolution.ts"

/**
 * The webpack configuration Docusaurus passes to a plugin's `configureWebpack` hook.
 *
 * Docusaurus pins its own webpack.
 * The hook's signature types the docs against that copy.
 *
 * A direct webpack dependency resolves to a second copy as soon as the two versions differ,
 * and the plugin's hook then fails to typecheck against the Docusaurus signature.
 */
type Configuration = Parameters<NonNullable<Plugin["configureWebpack"]>>[0]

function hashAliases(alias: Record<string, string>): string {
	const entries = Object.keys(alias)
		.toSorted()
		.map((key) => `${key}=${alias[key]}`)

	return md5Hex(entries.join("\n"))
}

export async function bundleAliases(isServer: boolean): Promise<Record<string, string>> {
	const alias = await buildWorkspaceAliases()

	if (isServer) {
		// The SSR bundle resolves the `node` condition.
		// Under that condition, `@mailwoman/neural/onnx-runner` selects `onnxruntime-node`,
		// which webpack cannot bundle.
		// The page is browser-only.
		// The server bundle only has to build, so it takes the browser runner.
		const [browserRunner, nativeBrowserRunner] = await Promise.all([
			resolvePackageFile("@mailwoman/neural", "onnx/runner/browser"),
			resolvePackageFile("@mailwoman/neural", "native/runner/browser"),
		])

		if (browserRunner) {
			alias["@mailwoman/neural/onnx-runner"] = browserRunner
			alias["#onnx-runner"] = browserRunner
		}

		if (nativeBrowserRunner) {
			alias["@mailwoman/neural/native/runner"] = nativeBrowserRunner
			alias["#native-runner"] = nativeBrowserRunner
		}
	}

	return alias
}

function filesystemCache(config: Configuration, alias: Record<string, string>): Pick<Configuration, "cache"> {
	const baseCache = config.cache

	if (typeof baseCache !== "object" || baseCache?.type !== "filesystem") return {}

	return {
		cache: { type: "filesystem", version: `${baseCache.version ?? ""}-${hashAliases(alias)}` },
	}
}

/**
 * Docusaurus calls `configureWebpack` synchronously.
 *
 * The caller resolves the alias map and passes it here.
 * Docusaurus awaits the plugin factory that resolves the map.
 *
 * The function would return a promise the lifecycle never unwraps if it resolved the map here.
 */
export function configureRuntimeWebpack(
	config: Configuration,
	alias: Record<string, string>,
	isServer: boolean
): Configuration {
	return {
		...filesystemCache(config, alias),
		// isomorphic-dompurify's Node build constructs a jsdom window at import. jsdom cannot
		// be webpack-bundled (`__dirname is not defined` inside the SSR bundle).
		// The server bundle requires the real package from node_modules at render time instead,
		// so SSR sanitizes through the same jsdom-backed engine as any other Node process.
		// The client bundle keeps bundling it — the package's `browser` build, plain DOMPurify.
		...(isServer ? { externals: [{ "isomorphic-dompurify": "commonjs isomorphic-dompurify" }] } : {}),
		resolve: {
			alias,
			extensionAlias: { ".js": [".ts", ".js"] },
		},
		module: { rules: [{ test: /[.]wasm$/, type: "asset/resource" }] },
		// maplibre-gl's prebuilt bundle resolves its worker with a `require` whose argument
		// is an expression, so webpack warns that it cannot follow the dependency.
		// The site stages the worker itself (the runtime-assets plugin),
		// so the warning describes no missing module.
		ignoreWarnings: [{ module: /maplibre-gl/, message: /Critical dependency/ }],
	}
}
