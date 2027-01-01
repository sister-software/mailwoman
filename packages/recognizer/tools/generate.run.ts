// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Writes each grammar family's intermediate representation to `data/ir/<family>.json`, its compiled
 *   artifact to `data/artifacts/<family>.rca1`, the build manifest to `data/manifests/artifacts.json`,
 *   each family's declarations as data to `data/declarations/<family>.json`,
 *   the compiler report to `data/reports/compiler-report.json` and the overlap witnesses
 *   to `data/fixtures/overlap-witnesses.json`, all with `crates/recognizer-build`.
 *
 *   The build binary validates and compiles every family first.
 *   A grammar that fails validation or exceeds a compiler limit prints each diagnostic
 *   with the grammar's source file and line, and this tool exits non-zero without writing.
 *
 *   The artifacts sit under `data/artifacts` beside the IR.
 *   The registry commits its artifacts beside the tool that generates them the same way.
 *   They're binary, so no formatter touches them.
 *
 *   Usage: `node packages/recognizer/tools/generate.run.ts [--check]`
 *
 *   It also writes each family's generated declarations: `crates/recognizer-core/src/declared.rs`
 *   and `declared/<family>.rs` (formatted with rustfmt), and `lib/<family>.generated.ts`
 *   and `lib/artifacts/<family>.generated.ts` (formatted with oxfmt).
 *   Edit the grammar or the generator and not these files.
 *
 *   The binary writes the IR, the manifest, the report and the witnesses with serde_json's pretty printer.
 *   This tool formats each of those files with the repository's oxfmt.
 *
 *   `--check` generates into a scratch directory and formats the same way.
 *   It exits non-zero when a committed file differs.
 */

import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { readLocalBuffer, readLocalTextFile } from "@mailwoman/platform-node/fs/readers"
import { temporaryDirectory } from "@mailwoman/platform-node/fs/temporary"
import { writeLocalFile, writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath, workspacePath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { runFile } from "@mailwoman/platform-node/scripting/process"
import { parseJSONStrict, prettyJSON } from "@mailwoman/sdk/values/json"
import { type FormatConfig, format } from "oxfmt"

import { IR_FORMAT, IR_VERSION } from "#ir"
import { ROUTE_DEFINITION_FILE, ROUTE_FAMILY_ID, routeDefinition } from "#tools/route/definition"

const { values } = parseArguments({ options: { check: { type: "boolean", default: false } } })
const recognizerPath = (...segments: string[]): string => workspacePath("recognizer", ...segments)

await runFile("cargo", ["build", "--release", "--locked", "-p", "recognizer-build"], {
	cwd: workspacePath("recognizer"),
})

await using scratch = await temporaryDirectory("recognizer-generate-")
const built = scratch.path.toString()
const binary = repoRootPath("target", "release", "recognizer-build")

// A refused grammar exits 1 and prints `file:line: kind: message` diagnostics on stderr.
const printed = await runFile(binary, [built]).catch((error: { stderr?: string }) => {
	console.error(error.stderr ?? String(error))

	throw new Error("recognizer-build refused a grammar", { cause: error })
})

let stale = 0

// effect-loads: oxfmt.config.ts
const { default: formatConfig } = (await import(repoRootPath("oxfmt.config.ts").toString())) as {
	default: FormatConfig
}

// The binary prints a JSON array of `{ family, hash, sha256 }` for each family it wrote.
// `hash` is the IR hash and `sha256` is the artifact's.
const written = parseJSONStrict<Array<{ family: string; hash: string; sha256: string }>>(printed.stdout)

if (!written.length) {
	throw new Error("recognizer-build wrote no family")
}

/**
 * Writes `bytes` to `target`.
 *
 * Under `--check` it counts the file as stale when it differs.
 */
async function settle(target: string, bytes: Buffer | string, label: string): Promise<void> {
	const wanted = Buffer.from(bytes)

	if (values.check) {
		const committed = await readLocalBuffer(target).catch(() => null)

		if (!committed || !committed.equals(wanted)) {
			console.error(`${target} differs from the generator's output`)

			stale++
		}
	} else {
		await writeLocalFile(wanted, target)

		console.log(`wrote ${target} ${label}`)
	}
}

for (const { family, hash, sha256 } of written) {
	// The artifact is binary and no formatter touches it, so the committed bytes are the binary's bytes.
	const artifact = await readLocalBuffer(`${built}/${family}.rca1`)

	if (sha256Hex(artifact) !== sha256) {
		throw new Error(`${family}: the artifact's SHA-256 is not the ${sha256} the binary printed`)
	}

	await settle(recognizerPath("data", "artifacts", `${family}.rca1`), artifact, sha256)

	const generated = await readLocalTextFile(`${built}/${family}.json`)
	const target = recognizerPath("data", "ir", `${family}.json`)
	const identity = parseJSONStrict<{ format: string; version: number; hash: string }>(generated)

	if (identity.format !== IR_FORMAT || identity.version !== IR_VERSION || identity.hash !== hash) {
		throw new Error(
			`${family}: the binary wrote ${identity.format} v${identity.version} ${identity.hash}, ` +
				`expected ${IR_FORMAT} v${IR_VERSION} ${hash}`
		)
	}

	// The committed text is the binary's text as the repository's formatter writes it, so `yarn lint:oxfmt` accepts it.
	const formatted = await format(target, generated, formatConfig)

	if (formatted.errors.length) {
		throw new Error(`oxfmt could not format ${target}: ${formatted.errors.map((error) => error.message).join("; ")}`)
	}

	await settle(target, formatted.code, hash)
}

// The generated declarations: the Rust modules `recognizer-core` compiles
// and the TypeScript the package ships.
// The binary writes them in a layout close to the formatters', and each formatter then has the last word.
const rustFiles = ["declared.rs", ...written.map(({ family }) => `declared/${family.replaceAll(".", "_")}.rs`)]

for (const file of rustFiles) {
	await runFile("rustfmt", [
		"--edition",
		"2021",
		"--config-path",
		recognizerPath("rustfmt.toml").toString(),
		`${built}/rust/${file}`,
	])
}

for (const file of rustFiles) {
	await settle(
		recognizerPath("crates", "recognizer-core", "src", file),
		await readLocalTextFile(`${built}/rust/${file}`),
		"declarations"
	)
}

// Each family's declarations as data, for the generated reference documentation.
for (const { family } of written) {
	const to = recognizerPath("data", "declarations", `${family}.json`)
	const formatted = await format(to, await readLocalTextFile(`${built}/declarations/${family}.json`), formatConfig)

	if (formatted.errors.length) {
		throw new Error(`oxfmt could not format ${to}: ${formatted.errors.map((error) => error.message).join("; ")}`)
	}

	await settle(to, formatted.code, "declarations data")
}

for (const { family } of written) {
	for (const [from, to] of [
		[`${built}/ts/${family}.generated.ts`, recognizerPath("lib", `${family}.generated.ts`)],
		[`${built}/ts/artifacts/${family}.generated.ts`, recognizerPath("lib", "artifacts", `${family}.generated.ts`)],
	] as const) {
		const formatted = await format(to, await readLocalTextFile(from), formatConfig)

		if (formatted.errors.length) {
			throw new Error(`oxfmt could not format ${to}: ${formatted.errors.map((error) => error.message).join("; ")}`)
		}

		await settle(to, formatted.code, "declarations")
	}
}

// The manifest records each artifact's byte size, backend, state count and hashes, as the registry's does.
// The compiler report states each family's shapes, unreachable shapes and overlapping pairs.
// The witness fixture holds the shortest string each declared overlapping pair shares.
const documents = [
	{ from: "artifacts.json", to: recognizerPath("data", "manifests", "artifacts.json"), label: "manifest" },
	{ from: "compiler-report.json", to: recognizerPath("data", "reports", "compiler-report.json"), label: "report" },
	{
		from: "overlap-witnesses.json",
		to: recognizerPath("data", "fixtures", "overlap-witnesses.json"),
		label: "witnesses",
	},
]

for (const { from, to, label } of documents) {
	const formatted = await format(to, await readLocalTextFile(`${built}/${from}`), formatConfig)

	if (formatted.errors.length) {
		throw new Error(`oxfmt could not format ${to}: ${formatted.errors.map((error) => error.message).join("; ")}`)
	}

	await settle(to, formatted.code, label)
}

// Compile the data-defined `route` family via `recognizer-build --definition`.
async function settleFormattedText(target: string, text: string, label: string): Promise<void> {
	const formatted = await format(target, text, formatConfig)

	if (formatted.errors.length) {
		throw new Error(`oxfmt could not format ${target}: ${formatted.errors.map((error) => error.message).join("; ")}`)
	}

	await settle(target, formatted.code, label)
}

const routeProbePath = `${built}/route_probe.definition.json`

await writeLocalTextFile(prettyJSON(routeDefinition()), routeProbePath)

const routeOverlapOutput = await runFile(binary, [
	"--definition",
	routeProbePath,
	"--list-overlaps",
	`${built}/route-overlaps`,
]).catch((error: { stderr?: string }) => {
	console.error(error.stderr ?? String(error))

	throw new Error("recognizer-build refused the route family definition during overlap listing", { cause: error })
})

const routeOverlaps = new Map<string, string[]>()

for (const pair of parseJSONStrict<
	Array<{ a: { family: string; shape: string }; b: { family: string; shape: string } }>
>(routeOverlapOutput.stdout)) {
	const [owner, other] =
		pair.a.family === ROUTE_FAMILY_ID && pair.b.family === ROUTE_FAMILY_ID
			? pair.a.shape < pair.b.shape
				? [pair.a.shape, pair.b.shape]
				: [pair.b.shape, pair.a.shape]
			: pair.a.family === ROUTE_FAMILY_ID
				? [pair.a.shape, pair.b.shape]
				: [pair.b.shape, pair.a.shape]

	const list = routeOverlaps.get(owner) ?? []

	if (!list.includes(other)) {
		list.push(other)
		routeOverlaps.set(owner, list)
	}
}

const routeDefPath = `${built}/${ROUTE_DEFINITION_FILE}`

await writeLocalTextFile(prettyJSON(routeDefinition(routeOverlaps)), routeDefPath)

const routeOut = `${built}/out-${ROUTE_FAMILY_ID}`

const routeBuiltOutput = await runFile(binary, ["--definition", routeDefPath, routeOut]).catch(
	(error: { stderr?: string }) => {
		console.error(error.stderr ?? String(error))

		throw new Error("recognizer-build refused the route family definition", { cause: error })
	}
)

const [routeWritten] = parseJSONStrict<Array<{ family: string; hash: string; sha256: string }>>(routeBuiltOutput.stdout)

if (routeWritten?.family !== ROUTE_FAMILY_ID) {
	throw new Error(`recognizer-build wrote ${routeWritten?.family ?? "no family"} and not ${ROUTE_FAMILY_ID}`)
}

const routeArtifact = await readLocalBuffer(`${routeOut}/${ROUTE_FAMILY_ID}.rca1`)

if (sha256Hex(routeArtifact) !== routeWritten.sha256) {
	throw new Error(`${ROUTE_FAMILY_ID}: the artifact's SHA-256 is not the ${routeWritten.sha256} the binary printed`)
}

await settle(recognizerPath("data", "artifacts", `${ROUTE_FAMILY_ID}.rca1`), routeArtifact, routeWritten.sha256)

await settleFormattedText(
	recognizerPath("data", "definitions", ROUTE_DEFINITION_FILE),
	await readLocalTextFile(routeDefPath),
	"definition"
)

await settleFormattedText(
	recognizerPath("data", "ir", `${ROUTE_FAMILY_ID}.json`),
	await readLocalTextFile(`${routeOut}/${ROUTE_FAMILY_ID}.json`),
	routeWritten.hash
)

await settleFormattedText(
	recognizerPath("data", "manifests", `${ROUTE_FAMILY_ID}.json`),
	await readLocalTextFile(`${routeOut}/artifacts.json`),
	"manifest"
)

await settleFormattedText(
	recognizerPath("data", "reports", `${ROUTE_FAMILY_ID}.compiler-report.json`),
	await readLocalTextFile(`${routeOut}/compiler-report.json`),
	"report"
)

const routeGeneratedTS = (await readLocalTextFile(`${routeOut}/ts/${ROUTE_FAMILY_ID}.generated.ts`))
	.replace(`from "@mailwoman/recognizer/family"`, `from "#family"`)
	.replace(`from "./artifacts/${ROUTE_FAMILY_ID}.generated.ts"`, `from "#artifacts/${ROUTE_FAMILY_ID}.generated"`)

await settleFormattedText(recognizerPath("lib", `${ROUTE_FAMILY_ID}.generated.ts`), routeGeneratedTS, "declarations")

const routeArtifactTS = (await readLocalTextFile(`${routeOut}/ts/artifacts/${ROUTE_FAMILY_ID}.generated.ts`)).replace(
	`from "@mailwoman/recognizer/hex"`,
	`from "#hex"`
)

await settleFormattedText(
	recognizerPath("lib", "artifacts", `${ROUTE_FAMILY_ID}.generated.ts`),
	routeArtifactTS,
	"artifact"
)

if (stale) {
	process.exitCode = 1
}
