// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file oxlint configuration for the Mailwoman monorepo.
 */

import { SPDX_FILE_COPYRIGHT_TEXT, SPDX_LICENSE_EXPRESSION } from "@mailwoman/core/repo/spdx-header"
import { oxlintSPDXOverrides } from "@mailwoman/core/repo/workspace-license-policy"
import { createOxlintConfig, DefaultIgnorePatterns } from "@sister.software/oxlint-config"

import { JSON_PARSE, JSON_STRINGIFY, restrictedPropertiesExcept } from "./config/oxlint/restricted-properties.ts"

const config = createOxlintConfig({
	// Mailwoman ships Ink UIs, so the React rules stay on.
	react: true,
	copyrightText: SPDX_FILE_COPYRIGHT_TEXT,
	spdxLicenseIdentifier: SPDX_LICENSE_EXPRESSION,
	// Vale fixtures assert alerts by line number.
	// Docs code blocks and snippets render directly to readers.
	headerExemptPatterns: ["config/vale/fixtures/**", ".cache/code-blocks/**", "docs/**/*.snippet.{ts,mts,tsx}"],
	restrictProcessGlobals: true,
	// A number used as a comparison threshold needs a name.
	// `no-magic-numbers` stays off so that data tables remain unchanged.
	unnamedThresholds: true,
	// Only exported constants need a JSDoc block.
	// A local constant's name provides enough context.
	constantDocs: {
		scope: "exported",
		// Command modules export these as framework metadata.
		// `description` supplies the `--help` text.
		ignoreNames: ["description", "args", "options", "alias"],
	},
	// An acronym is capitalized as a whole camelCase component, as in `parseJSON` and `POILookup`.
	// These entries extend the shipped list with this project's acronyms.
	acronymCasing: {
		extraAcronyms: [
			"BIO",
			"CRF",
			"DMS",
			"FST",
			"GBT",
			"GERS",
			"MCP",
			"MGRS",
			"NUTS",
			"NZ",
			"ONNX",
			"OSM",
			"POI",
			"WOF",
			"ZCTA",
		],
		// An entry here exempts every future declaration of the name.
		// Prefer a scoped disable comment.
		ignoreNames: [
			// These classes implement Kysely's interfaces and match its `Sqlite*` class names.
			"SqliteAdapter",
			"SqliteDialect",
			"SqliteDialectConfig",
			"SqliteDriver",
			// `LedgerAppendOptions` receives the CLI options unchanged, so its field matches the `--run-id` flag.
			"runId",
		],
	},
	ignorePatterns: [
		// The default `**/coverage` pattern would also ignore source directories whose
		// basename is `coverage`, so only the root coverage directory is ignored.
		...DefaultIgnorePatterns.filter((pattern) => pattern !== "**/coverage"),
		"/coverage/",
		".pi",
		"**/scratchpad",
		"docs/build",
		"docs/.docusaurus",
		"**/.agents/**",
		"**/.claude/**",
		// Python virtual environments can contain third-party JavaScript.
		"**/.venv/**",
		"**/*.egg-info/**",
		// Starter template files contain `{{PLACEHOLDER}}` tokens rendered by `create-mailwoman` at scaffold time.
		"packages/create-mailwoman/templates/**",
	],
})

/**
 * Files in `@mailwoman/neural` that the docs demo bundles for the browser.
 *
 * The set is the package minus its Node tier, because the Node tier is the shorter, stable list.
 * A value import of a Node-only module from these files breaks the webpack build.
 *
 * `import type` stays legal because it is erased before bundling.
 * Only the docs build bundles this package, so the lint rule is the earliest check.
 */
const BROWSER_REACHABLE_NEURAL_FILES = ["packages/neural/lib/**/*.ts"]

/**
 * Node-tier files of `@mailwoman/neural`, which are exempt from the browser import rule.
 *
 * `index.ts` is the Node entry.
 */
const NODE_TIER_NEURAL_FILES = [
	"packages/neural/lib/index.ts",
	"packages/neural/lib/env.ts",
	"packages/neural/lib/onnx/runner.ts",
	"packages/neural/lib/classifier/scorer.ts",
	"packages/neural/lib/weights.ts",
	"packages/neural/lib/**/*.test.ts",
	"packages/neural/vitest.config.ts",
]

/**
 * Node-only modules that the browser tier must not import as values.
 *
 * Each entry is the specifier the package's own modules write, since the rule compares specifiers as text.
 * `#onnx-runner` is absent because its `browser` condition resolves to a browser build.
 */
const NODE_ONLY_NEURAL_MODULES = [
	"#weights",
	"#classifier/scorer",
	"onnxruntime-node",
	// `@mailwoman/core/env` imports Node builtins.
	// The `node:*` pattern cannot detect that import.
	// `./env.ts` and `#env` extend it.
	"@mailwoman/core/env",
	"./env.ts",
	"#env",
]

/**
 * Specifier pattern that matches every Node builtin.
 */
const NODE_BUILTIN_PATTERN = "node:*"

/**
 * Oxlint config for the monorepo.
 *
 * It adds the repo-local plugin and Mailwoman rules to the shared config.
 *
 * The shared factory's `overrides` option spreads shallowly, so this object
 * merges `overrides` and `rules` itself.
 */
export default {
	...config,
	jsPlugins: [...((config.jsPlugins as string[] | null) ?? []), "./oxlint.plugin.ts"],
	overrides: [
		...((config.overrides as unknown[] | null) ?? []),
		...oxlintSPDXOverrides(SPDX_FILE_COPYRIGHT_TEXT),
		{
			files: BROWSER_REACHABLE_NEURAL_FILES,
			excludeFiles: NODE_TIER_NEURAL_FILES,
			rules: {
				"typescript/no-restricted-imports": [
					"error",
					{
						patterns: [
							{
								group: [NODE_BUILTIN_PATTERN],
								allowTypeImports: true,
								message:
									"A Node builtin cannot be imported from the browser tier of @mailwoman/neural — the bundler " +
									"follows it into the client graph. Use `import type` (erased), or reach it through an " +
									"`import(/* webpackIgnore: true */ …)` inside the Node-only code path.",
							},
						],
						paths: NODE_ONLY_NEURAL_MODULES.map((name) => ({
							name,
							allowTypeImports: true,
							message:
								`${name} is Node-only and this file is in the browser tier of @mailwoman/neural. A value import ` +
								`pulls it into the client bundle. Use \`import type\` (erased), or reach it through a ` +
								`\`import(/* webpackIgnore: true */ …)\` inside the Node-only code path.`,
						})),
					},
				],
			},
		},
		{
			// The files the Node-builtin restriction points at, and the call sites using
			// builtins core doesn't wrap yet — each may import its builtin directly.
			files: [
				// `@mailwoman/sqlite` opens connections, so it may import `node:sqlite`.
				"packages/sqlite/**/*.ts",
				// `sqlite-rows.ts` imports `node:sqlite` types only so `@mailwoman/core` doesn't reference `@mailwoman/sqlite`.
				"packages/core/lib/utils/sqlite-rows.ts",
				// The import rule redirects `node:fs` to these wrappers, so they may import it.
				"packages/core/lib/fs/**/*.ts",
				// `identical.ts` wraps `isDeepStrictEqual` from `node:util`, `process.ts` wraps
				// `node:child_process`, and `scripting/arguments.ts` wraps `parseArgs` from `node:util`.
				"packages/core/lib/values/identical.ts",
				"packages/core/lib/scripting/process.ts",
				"packages/core/lib/scripting/arguments.ts",
				// These core modules wrap `node:os`, `node:timers/promises`, `node:events`,
				// `node:crypto` and `node:module`.
				"packages/core/lib/utils/system.ts",
				"packages/core/lib/utils/sleep.ts",
				"packages/core/lib/utils/events.ts",
				"packages/core/lib/scripting/workers.ts",
				"packages/core/lib/crypto/hash.ts",
				"packages/core/lib/module/runtime.ts",
				"packages/core/lib/crypto/**/*.ts",
				// Corpus tests sit beside their modules and start local HTTP and TCP servers.
				"packages/corpus/lib/**/*.test.ts",
				"packages/corpus/lib/**/*.test.tsx",
				"packages/corpus/sdk/**/*.test.ts",
				// Ordnance Survey API compatibility tests start local `node:http` mock servers.
				"packages/geocoder-service/lib/os/**/*.test.ts",
				// These files use builtins that core doesn't wrap yet, such as readline,
				// worker_threads, cluster, http and https.
				"packages/filer/sdk/form499.ts",
				"packages/filer/sdk/provider-list.ts",
				"packages/mailwoman/cli/native/commands/geocode.ts",
				"packages/mailwoman/cli/commands/gazetteer/importance.tsx",
				"packages/mailwoman/cli/commands/serve.tsx",
				"packages/mailwoman/cli/kit/cluster/reload.ts",
				"packages/api-kit/test/fixtures/cluster-serve.ts",
				"packages/mailwoman/cli/commands/situs/interpolation/index.tsx",
				"packages/mailwoman/lib/geocode/batch/worker.ts",
				"packages/mailwoman/lib/test-fixtures/fake-geocode-worker.js",
				"packages/mailwoman/lib/test-kit/fixture-registry.ts",
				"packages/map-tui/lib/tile-source.test.ts",
				"packages/neural/lib/web/browser-slo.integration.test.ts",
				"packages/tiger/tools/serve-range.ts",
				// The GET client checks address ranges with `node:net`, its test starts a `node:http` server,
				// and the probe's fixture server is a `node:http` server started as a child process.
				"lib/check-kit/http-get.ts",
				"lib/dev-mcp/tools/http-get.test.ts",
				"test/fixtures/check-kit/probe-server.ts",
			],
			rules: {
				"typescript/no-restricted-imports": "off",
			},
		},
		{
			// The docs pages' code blocks are a reader's script rather than repository code: the inline
			// blocks `mwops code-blocks` writes here, and the `*.snippet.*` files a page includes.
			// A reader may import Node builtins, read `process`, print with `JSON.stringify`,
			// split text, and type a literal limit, and the file starts without a license header.
			// Correctness and layout rules still apply.
			files: [".cache/code-blocks/**", "docs/**/*.snippet.{ts,mts,tsx}"],
			rules: {
				"mailwoman/comment-reflow": "off",
				"mailwoman/prefer-home": "off",
				"mailwoman/prefer-spliterator": "off",
				"no-restricted-properties": "off",
				"sister-software/no-process-globals": "off",
				"sister-software/no-unnamed-threshold": "off",
				"typescript/no-restricted-imports": "off",
			},
		},
		{
			// `create-mailwoman` is a standalone zero-dependency npm initializer CLI and cannot depend on `@mailwoman/core`.
			files: ["packages/create-mailwoman/lib/**/*.ts", "packages/create-mailwoman/cli/**/*.ts"],
			rules: {
				"mailwoman/no-import-meta-dirname-walk": "off",
				"mailwoman/prefer-home": "off",
				"mailwoman/prefer-spliterator": "off",
				"no-restricted-properties": "off",
				"sister-software/no-process-globals": "off",
				"typescript/no-restricted-imports": "off",
			},
		},
		{
			// `@mailwoman/maplibre-geocoder` is an `Apache-2.0` SDK and cannot depend on `@mailwoman/core`.
			files: ["packages/maplibre-geocoder/lib/**/*.ts"],
			rules: {
				"no-restricted-properties": restrictedPropertiesExcept(JSON_PARSE, JSON_STRINGIFY),
			},
		},
		{
			// A test may import modules in a set order, as when one evaluates only after an earlier one sets up a mock.
			files: ["**/*.test.ts", "**/*.test.tsx"],
			rules: {
				"mailwoman/no-serial-dynamic-imports": "off",
			},
		},
		{
			// This file holds the JSON wrappers that the rule recommends.
			files: ["packages/core/lib/values/json.ts"],
			rules: {
				"no-restricted-properties": restrictedPropertiesExcept(JSON_PARSE, JSON_STRINGIFY),
			},
		},
		{
			// These files cannot depend on `@mailwoman/core`.
			// The `docs/static` scripts run without a monorepo install.
			// The leaf packages also avoid pulling in core's shipped data.
			// Only `JSON.stringify` is allowed here.
			// Each `JSON.parse` site keeps its own disable comment.
			files: [
				"docs/static/**/*.mjs",
				"packages/ancestrie/**/*.ts",
				"packages/annotations/**/*.ts",
				"packages/license/**/*.ts",
				"packages/un-locode-lookup/**/*.ts",
			],
			rules: {
				"no-restricted-properties": restrictedPropertiesExcept(JSON_STRINGIFY),
			},
		},
		{
			// The root entry lists each core and codex declaration that a public `mailwoman`
			// signature uses, so a consumer who installed only `mailwoman` can import it.
			files: ["packages/mailwoman/lib/index.ts"],
			rules: {
				"mailwoman/no-cross-package-reexport": "off",
			},
		},
		{
			// `@mailwoman/core/repo/git` is the module the raw-git rule points at.
			files: ["packages/core/lib/repo/git.ts"],
			rules: {
				"mailwoman/no-raw-git-spawn": "off",
			},
		},
		{
			// These modules resolve package directories and convert `file:` URLs with `node:url`.
			files: ["packages/core/lib/module/**/*.ts"],
			rules: {
				"typescript/no-restricted-imports": "off",
				"mailwoman/no-import-meta-resolve": "off",
			},
		},
		{
			// `prefer-home` points at these files.
			// The plugin and its test spell out the same shapes.
			files: [
				"packages/core/lib/utils/time.ts",
				"packages/core/lib/math/random.ts",
				"packages/core/lib/repo/git.ts",
				"packages/spatial/**/*.ts",
				"oxlint.plugin.ts",
				"oxlint.plugin.test.ts",
			],
			rules: {
				"mailwoman/prefer-home": "off",
			},
		},
		{
			// `@mailwoman/logger` is a leaf package below `@mailwoman/core`, so it uses Node builtins directly.
			files: ["packages/logger/lib/**/*.ts"],
			rules: {
				"typescript/no-restricted-imports": "off",
			},
		},
		{
			// Library code uses `@mailwoman/logger` instead of writing directly to `console.*`.
			files: ["packages/*/lib/**/*.{ts,tsx}"],
			rules: {
				"no-console": "error",
			},
		},
		{
			// Exempt tests, the logger's own console sink, the CLI command error boundary,
			// the standalone staged SQLite worker (which permits type-only imports),
			// and the four bulk-builder / browser packages queued for follow-up logger migration.
			files: [
				"packages/*/lib/**/*.test.{ts,tsx}",
				"packages/logger/lib/shared.ts",
				"packages/core/lib/scripting/command.ts",
				"packages/sqlite/lib/ingest-chunk-script.ts",
				"packages/resolver-wof-wasm/lib/httpvfs/range-worker.ts",
				"packages/corpus/lib/**/*.{ts,tsx}",
				"packages/resolver-wof-sqlite/lib/**/*.{ts,tsx}",
				"packages/neural/lib/**/*.{ts,tsx}",
				"packages/earth/lib/**/*.{ts,tsx}",
			],
			rules: {
				"no-console": "off",
			},
		},
	],
	rules: {
		...(config.rules as Record<string, unknown>),
		// The reflow puts each sentence on its own line and wraps only sentences longer than 90 columns.
		// A line may reach 120 columns to avoid splitting a parenthetical.
		// `tabWidth` matches oxfmt's two-column tab.
		"mailwoman/comment-reflow": ["warn", { printWidth: 120, targetWidth: 90, tabWidth: 2, paragraphSentences: 2 }],
		"guard-for-in": "error",
		// Type-aware adoption (oxlint-config v14): `return-await` is enforced and fixed.
		// The remaining type-aware rules that the correctness category now activates are
		// grandfathered off pending a measured adoption pass — 894 sites across 11 rules
		// on adoption day, more than one change could sweep without review.
		"typescript/restrict-template-expressions": "off",
		"typescript/no-base-to-string": "off",
		"typescript/no-floating-promises": "off",
		"typescript/unbound-method": "off",
		"typescript/require-array-sort-compare": "off",
		"typescript/no-redundant-type-constituents": "off",
		"typescript/no-misused-spread": "off",
		"typescript/no-meaningless-void-operator": "off",
		"typescript/no-duplicate-type-constituents": "off",
		"typescript/await-thenable": "off",
		"typescript/no-useless-default-assignment": "off",
		// The shared base only warns.
		// The shared tsconfig disables `noUnusedLocals`, so this rule is an error here.
		// The local override repeats the base options because a severity-only entry would drop them.
		// Prefix a deliberately unused binding with `_`.
		"no-unused-vars": [
			"error",
			{
				args: "all",
				argsIgnorePattern: "^_",
				caughtErrors: "all",
				caughtErrorsIgnorePattern: "^_",
				destructuredArrayIgnorePattern: "^_",
				varsIgnorePattern: "^_",
				ignoreRestSiblings: true,
			},
		],
		"mailwoman/no-await-using-sync-disposable": "error",
		"mailwoman/no-cross-package-reexport": "error",
		"mailwoman/no-database-boundary-cast": "error",
		"mailwoman/no-database-handle-cast": "error",
		"mailwoman/no-import-meta-dirname-walk": "error",
		"mailwoman/no-import-meta-resolve": "error",
		"mailwoman/no-raw-git-spawn": "error",
		"mailwoman/no-redundant-path-builder-from": "error",
		"mailwoman/no-relative-dynamic-import": "error",
		"mailwoman/no-serial-dynamic-imports": "error",
		"mailwoman/no-sync-fs-in-async": "error",
		"mailwoman/require-database-schema-argument": "error",
		"mailwoman/require-disable-reason": "error",
		"typescript/no-restricted-imports": [
			"error",
			{
				patterns: [
					{
						group: [NODE_BUILTIN_PATTERN],
						message:
							"`@mailwoman/core` is the only package that reaches a Node builtin, and each has a home there: `node:fs` → " +
							"`@mailwoman/core/fs/*` (`/temporary` for a scratch directory), `node:path` → `path-ts`, `node:url` → " +
							"`import.meta.dirname` / `@mailwoman/core/module/file-url`, `node:child_process` → `@mailwoman/core/scripting/process`, " +
							"`parseArgs` → `@mailwoman/core/scripting/arguments`, `node:crypto` → `@mailwoman/core/crypto/hash`, `node:os` → " +
							"`@mailwoman/core/utils/system`, `node:timers/promises` → `@mailwoman/core/utils/sleep`, `node:events` → " +
							"`@mailwoman/core/utils/events`, `node:stream` → `@mailwoman/core/fs/streams`, `node:zlib` → " +
							"`@mailwoman/core/fs/compression`, `node:sqlite` → `@mailwoman/sqlite`.",
					},
					{
						group: ["node:sqlite"],
						message:
							"A caller says WHICH FILE and WHICH SCHEMA; opening the connection is the library's job. Use " +
							"`new DatabaseClient<Schema>(path)` (@mailwoman/sqlite/client), or `openBuiltClient` " +
							"(@mailwoman/sqlite/sealed) for a sealed artifact. Handing construction to callers is what let one " +
							"database be described by two schemas with nothing making them agree, and split ownership so the " +
							"first `destroy()` closed the connection under the other holder. `exec`, `prepare` and `function` " +
							"reach the same connection for the statements Kysely does not model.",
					},
					{
						group: ["zx", "zx/*", "execa", "simple-git"],
						message:
							"Child processes go through `@mailwoman/core/scripting/process`: `runProcess` (pass `reject: false` to read a " +
							"non-zero exit), `ProcessTask` for line and progress events, and the `*Sync` functions for a synchronous " +
							"caller. Git goes through `@mailwoman/core/repo/git`.",
					},
				],
			},
		],

		// `split("\n")` builds the whole array before the first segment is read.
		// A site with bounded input may keep `split` behind a scoped disable that explains the bound.
		"mailwoman/prefer-spliterator": "error",
		// This rule reports a copy of a helper listed in `HELPER_HOMES` in `oxlint.plugin.ts`.
		"mailwoman/prefer-home": "error",
		// Direct `JSON.parse` calls should use `tryParsingJSON<T>` from
		// `@mailwoman/core/values/objects`, which returns a typed result or a fallback.
		// A site that must throw on corrupt input keeps `JSON.parse` behind a scoped disable.
		// The wrapper returns the fallback for non-string input, so convert a buffer with `.toString()` first.
		//
		// An override lifts one entry by calling `restrictedPropertiesExcept` with that entry.
		// An `"off"` value would lift every entry.
		"no-restricted-properties": restrictedPropertiesExcept(),
	},
}
