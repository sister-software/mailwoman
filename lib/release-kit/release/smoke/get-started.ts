// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file The cold trial of the first-parse tutorial and related CLI commands against a real consumer install rather than the
 *   monorepo's hoisted `node_modules`. A workspace-linked dev tree resolves things a stranger's `npm install` never
 *   would (a sibling package, a locale overlay), which is the trap `smoke-clean-install` exists for too.
 *
 *   Method: pack the closure the three seeds pull in (`mailwoman`, `@mailwoman/neural`,
 *   `@mailwoman/neural-weights-en-us` — every `workspace:` dependency, walked from the manifests), `npm install` the
 *   tarballs into a project outside the repo tree, then run the pages' commands verbatim and assert their claims.
 *
 *   The smoke test has two legs, split by whether a step needs network access beyond npm's registry fetch.
 *   The default leg runs the first-parse script and runs `mailwoman doctor` against an absent
 *   data root. It also checks the shell parse. The `full` leg runs `mailwoman data pull candidate` (~2.88 GB)
 *   and two `mailwoman geocode` calls. The caller may supply a
 *   data root to avoid repeating the pull.
 *
 *   The first script is `docs/articles/start.snippet.mts`, the file `start.mdx` includes. The CLI and geocode legs check package behavior
 *   independently of that tutorial.
 */

import { readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { makeDirectories, writeLocalJSONFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { runFileSync } from "@mailwoman/platform-node/scripting/process"
import { wofDatabaseRoot } from "@mailwoman/resolver-wof-sqlite/paths"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { type PathBuilderLike, resolvePath } from "path-ts"

import { installedMailwomanBin } from "#release-kit/release/smoke/installed-bin"
import { packWorkspaces, walkWorkspaceClosure } from "#release-kit/release/workspace-closure"

/**
 * The packages the first-parse tutorial tells a reader to install.
 *
 * Their closure is computed, never listed.
 */
export const GET_STARTED_SEEDS = ["mailwoman", "@mailwoman/neural", "@mailwoman/neural-weights-en-us"] as const

/**
 * The tutorial's script, relative to the repository root.
 *
 * `docs/articles/start.mdx` includes this file with a `file=` fence, so the page
 * and the smoke test run one copy.
 */
const FIRST_PARSE_SNIPPET = "docs/articles/start.snippet.mts"

const FIRST_PARSE_NEEDLES = [
	"locale: en-US",
	"kind: structured_address",
	'locality [19, 27): "New York"',
	'postcode [31, 36): "10118"',
	'house_number [7, 10): "350"',
]

const DOCTOR_NEEDLES = [
	"Model weights (en-us)",
	"Node runtime",
	"ONNX runtime",
	"mailwoman data pull candidate",
	"mailwoman data pull poi",
	"not installed",
	"PASS",
]

const SHELL_PARSE_INPUT = "350 5th Ave, New York, NY 10118"
const SHELL_PARSE_NEEDLES = ['"locality": "New York"', '"postcode": "10118"', '"house_number": "350"']

export interface SmokeGetStartedOptions {
	repoRoot: string
	log: (line: string) => void
	/**
	 * Run the heavy leg: a real `data pull candidate` and the two geocodes.
	 */
	full?: boolean
	/**
	 * A persistent data root for the heavy leg, so the ~2.88 GB pull isn't repeated.
	 *
	 * @defaultValue a scratch directory.
	 */
	dataRoot?: string
}

export interface SmokeGetStartedReport {
	packed: number
	legs: string[]
}

function run(cmd: string, args: PathBuilderLike[], cwd: PathBuilderLike, env: Record<string, string> = {}): string {
	return runFileSync(cmd, args, {
		cwd,
		stdio: ["ignore", "pipe", "pipe"],
		encoding: "utf8",
		// oxlint-disable-next-line sister-software/no-process-globals -- the child must inherit path and the rest. only the data root is added
		env: { ...process.env, ...env },
	})
}

function assertNeedles(output: string, needles: readonly string[], page: string): void {
	for (const needle of needles) {
		if (!output.includes(needle)) {
			throw new Error(
				`${page}: output is missing ${stringifyJSON(needle)}; the page's transcript no longer matches:\n${output.slice(0, 1200)}`
			)
		}
	}
}

/**
 * Pack the seeds' closure and install it into a throwaway project.
 * Then run the tutorial's parser script and the CLI probes.
 *
 * @throws On the first claim that no longer holds, naming the page.
 */
export async function smokeGetStarted(options: SmokeGetStartedOptions): Promise<SmokeGetStartedReport> {
	const { repoRoot, log } = options
	const legs: string[] = []

	await using tmp = await temporaryDirectory("mw-get-started-")
	const tarDir = tmp.path("tarballs")
	const project = tmp.path("project")
	// doctor's own "data root doesn't exist" branch needs the directory to be missing rather than empty.
	const doctorRoot = tmp.path("doctor-root-absent").toString()

	await makeDirectories(tarDir, project)

	const closure = await walkWorkspaceClosure(repoRoot, GET_STARTED_SEEDS)

	log(`[get-started] packing the ${closure.size}-workspace closure of ${GET_STARTED_SEEDS.join(", ")}…`)

	const dependencies = await packWorkspaces(repoRoot, closure, tarDir)

	await writeLocalJSONFile(
		{ name: "mw-get-started-trial", private: true, type: "module", dependencies },
		project("package.json")
	)

	log("[get-started] npm install (tarballs only — no hoisting)…")
	run("npm", ["install", "--no-audit", "--no-fund", "--no-package-lock"], project)

	const cli = await installedMailwomanBin(project)

	log("[get-started] start.mdx: the parse script…")
	await writeLocalTextFile(await readLocalTextFile(resolvePath(repoRoot, FIRST_PARSE_SNIPPET)), project("parse.ts"))
	assertNeedles(run("node", ["parse.ts"], project), FIRST_PARSE_NEEDLES, "start.mdx")
	legs.push("first-parse")

	log("[get-started] mailwoman doctor, cold, against an absent data root…")

	let doctor: string

	try {
		doctor = run("node", [cli, "doctor"], project, { MAILWOMAN_DATA_ROOT: doctorRoot })
	} catch (error) {
		// doctor exits non-zero when a check fails.
		// That's the cold state the page shows.
		// The transcript is what counts.
		doctor = error instanceof Error && "stdout" in error ? String((error as { stdout: unknown }).stdout) : String(error)
	}

	assertNeedles(doctor, DOCTOR_NEEDLES, "mailwoman doctor")

	if (doctor.includes("export MAILWOMAN_CANDIDATE_DB")) {
		throw new Error(
			"mailwoman doctor prints an export line, but the data reference teaches the bare pull as the whole fix"
		)
	}

	legs.push("doctor")

	log("[get-started] mailwoman parse (shell)…")

	assertNeedles(run("node", [cli, "parse", SHELL_PARSE_INPUT], project), SHELL_PARSE_NEEDLES, "mailwoman parse")

	legs.push("shell-parse")

	if (!options.full) {
		log("[get-started] full leg off — skipping the candidate.db pull and the two geocodes")

		return { packed: closure.size, legs }
	}

	// A string, because the child processes receive it as an environment variable.
	const dataRoot = (options.dataRoot ?? tmp.path("data-root")).toString()

	await makeDirectories(dataRoot)

	const candidateDB = wofDatabaseRoot(dataRoot)("candidate.db")

	if (await pathExists(candidateDB)) {
		log(`[get-started] candidate.db already at ${candidateDB} — skipping the pull`)
	} else {
		log("[get-started] mailwoman data pull candidate (~2.88 GB — the heavy leg)…")

		const pull = run("node", [cli, "data", "pull", "candidate"], project, { MAILWOMAN_DATA_ROOT: dataRoot })

		if (!pull.includes("PASS") || !(await pathExists(candidateDB))) {
			throw new Error(`data pull candidate did not land ${candidateDB}:\n${pull.slice(0, 1200)}`)
		}
	}

	log("[get-started] mailwoman geocode, US…")

	assertNeedles(
		run("node", [cli, "geocode", SHELL_PARSE_INPUT], project, { MAILWOMAN_DATA_ROOT: dataRoot }),
		['"locality": "New York"', '"region": "NY"', '"countryCode": "US"'],
		"mailwoman geocode US"
	)

	log("[get-started] mailwoman geocode, FR — the ledgered routing case…")

	assertNeedles(
		run("node", [cli, "geocode", "12 Rue de Rivoli, 75001 Paris"], project, { MAILWOMAN_DATA_ROOT: dataRoot }),
		['"countryCode": "FR"'],
		"mailwoman geocode FR (a US answer here is the candidate backend's Paris-Texas misroute)"
	)

	legs.push("geocode-us", "geocode-fr")

	return { packed: closure.size, legs }
}
