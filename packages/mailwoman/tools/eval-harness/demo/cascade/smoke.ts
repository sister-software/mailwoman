// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Demo-cascade smoke eval, the whole-stack lens the per-layer eval battery lacks.
 *
 *   Runs each row of `data/eval/external/demo-cascade-smoke.jsonl` through the full stack
 *   exactly the way the demo and real consumers compose it: neural parse with the ship
 *   config (gazetteer lexicon, postcode anchor, conventions mask, span bridge and FST),
 *   then `runPipeline` and grouper audit, then the demo's `runCascade`
 *   (the shared `resolveTree` over the lookup, with the demo's pin extraction)
 *   against the slim `wof-hot.db` the demo serves.
 *   Each row asserts the resolved WOF place ID of the top hit.
 *
 *   The row readme (`data/eval/external/demo-cascade-smoke.readme.md`) documents the convention.
 *
 *   Usage (after `yarn compile`):
 *
 *   ```
 *   node packages/mailwoman/tools/dev-tools/smoke/demo-cascade.run.ts \
 *   [--stage-dir <release-dir>] [--db <wof-hot.db>] [--model <onnx>] \
 *   [--tokenizer <tokenizer.model>] [--card <model-card.json>] [--fst <fst.bin>] \
 *   [--gazetteer-lexicon <lexicon.json>] [--file <rows.jsonl>] [--json <sidecar.json>] \
 *   [--explain]
 *   ```
 *
 *   Defaults point at the staged demo release dir (`--stage-dir`, the byte-copies of what the live demo serves).
 *   `MAILWOMAN_WOF_HOT_DB` overrides the database path, as in integration tests.
 *
 *   Exit 0 means the run completed.
 *   Row failures appear in the table and sidecar.
 *
 *   The promotion-eval verdict enforces configured floors.
 *   Exit 2 means artifacts are missing or rows are malformed.
 *
 *   Measurement only: this script changes no pipeline or resolver behavior.
 *
 *   `runCascade` comes from `@mailwoman/resolver-wof-wasm/browser-cascade`
 *   and `flattenTreeNodes` from `@mailwoman/core/decoder`: the same functions the
 *   browser runtime calls, so this measures the real cascade.
 */

import { CountryISO2 } from "@mailwoman/codex/country/codes"
import { allKeyed } from "@mailwoman/core/async/promises"
import { flattenTreeNodes } from "@mailwoman/core/decoder"
import { readLocalBuffer, readLocalJSONFile, readLocalTextFile } from "@mailwoman/core/fs/readers"
import { pathExists } from "@mailwoman/core/fs/readers/stat"
import { writeLocalJSONFile } from "@mailwoman/core/fs/writers"
import { runPipeline } from "@mailwoman/core/pipeline"
import { stringifyJSON } from "@mailwoman/core/values/json"
import { NeuralAddressClassifier, parseGazetteerLexicon } from "@mailwoman/neural"
import { anchorLookupFromPostcodes, mergeAnchorLookups } from "@mailwoman/neural/channels/anchor-inference"
import { MailwomanTokenizer } from "@mailwoman/neural/input/tokenizer"
import { ONNXRunner } from "@mailwoman/neural/onnx-runner"
import { groupPhrases } from "@mailwoman/phrase-grouper"
import { PostcodeBinaryLookup } from "@mailwoman/postcode/binary-resolver"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"
import { deserializeFST } from "@mailwoman/resolver-wof-sqlite/fst"
import { PathBuilder, type PathBuilderLike } from "path-ts"

import { parseSmokeRows, type SmokeRow } from "#tools/eval-harness/demo/cascade/rows"
import { resolveWOFHotDB, wofHotStageDir } from "#tools/eval-harness/rig/wof-hot-db"

/**
 * Options for {@linkcode demoCascadeSmoke}, one field per flag the check used to serialize into argv.
 */
export interface DemoCascadeSmokeOptions {
	/**
	 * Staged demo release directory.
	 *
	 * Defaults beneath `$MAILWOMAN_TEMP_ROOT`.
	 * Every artifact below defaults to a sibling of it.
	 */
	stageDir?: string
	/**
	 * Hot DB path.
	 *
	 * Falls back to `$MAILWOMAN_WOF_HOT_DB`, then `<stageDir>/wof-hot.db`.
	 */
	db?: string
	model?: string
	tokenizer?: PathBuilderLike
	card?: string
	fst?: string
	/**
	 * @defaultValue `data/gazetteer/anchor-lexicon-v1.json`
	 */
	gazetteerLexicon?: string
	/**
	 * Smoke rows jsonl.
	 *
	 * @defaultValue `data/eval/external/demo-cascade-smoke.jsonl`
	 */
	file?: string
	/**
	 * Write the sidecar here, where the check verdict reads `summary.pass_rate_pct` for `cascade.demo_smoke`.
	 */
	json?: string
	/**
	 * Per-row parse + hit narration on the error sink.
	 */
	explain?: boolean
}

/**
 * What {@linkcode demoCascadeSmoke} returns.
 *
 * `exitCode` records what the script signaled with `process.exit`: 0 = the run completed
 * (row failures are in the table + sidecar. The check verdict enforces any floor),
 * 2 = missing artifacts or malformed rows.
 * The check reports a non-zero code and continues, exactly as it did with the child.
 */
export interface DemoCascadeSmokeResult {
	exitCode: number
	total: number
	pass: number
	passRatePct: number
}

/**
 * One graded row records the cascade's top hit and whether it matched the asserted WOF place ID.
 */
interface RowResult {
	input: string
	expected: SmokeRow["expect"]
	actual: { id: number; name: string; placetype: string; anchorCentroid: boolean } | null
	pass: boolean
	note: string | null
}

/**
 * Run every smoke row through the full stack (neural parse with the ship config,
 * `runPipeline` and grouper audit, then the demo's `runCascade` over the slim hot DB)
 * and assert the resolved WOF place ID of the top hit.
 *
 * The table goes to `report`, which the runner captures into `cascade-smoke.md`.
 * Preflight refusals and `explain` narration go to `reportError`, captured and dropped.
 *
 * A preflight refusal therefore leaves an empty `cascade-smoke.md` and a non-zero
 * {@linkcode DemoCascadeSmokeResult.exitCode}, which is exactly what the child process produced.
 */
export async function demoCascadeSmoke(
	options: DemoCascadeSmokeOptions = {},
	report: (line: string) => void = console.log,
	reportError: (line: string) => void = console.error
): Promise<DemoCascadeSmokeResult> {
	// Lazy, deliberately: `mailwoman` doesn't depend on `@mailwoman/resolver-wof-wasm`,
	// and the CLI's module walk (`mailwoman --help`) loads this file in every clean install.
	// The cascade leg is dev-only (it needs a local wof-hot.db), so the dependency
	// loads only when the leg runs.
	// In a clean install without the package the leg fails here, loudly, with the import in the message.
	const {
		wasm: { loadSlimWOFDatabase, WOFWasmPlaceLookup },
		cascade: { runCascade },
	} = await allKeyed({
		wasm: import("@mailwoman/resolver-wof-wasm"),
		cascade: import("@mailwoman/resolver-wof-wasm/browser-cascade"),
	})

	const STAGE = PathBuilder.from(options.stageDir || wofHotStageDir())
	const DB = options.db || resolveWOFHotDB(STAGE)
	const MODEL = options.model || STAGE("model.onnx")
	const TOK = options.tokenizer || STAGE("tokenizer.model")
	const CARD = options.card || STAGE("model-card.json")
	const FST = options.fst || STAGE("fst-en-US.bin")
	const GAZ = options.gazetteerLexicon || "data/gazetteer/anchor-lexicon-v1.json"
	const FILE = options.file || "data/eval/external/demo-cascade-smoke.jsonl"
	const JSON_OUT = options.json || ""
	const EXPLAIN = options.explain ?? false

	const refused: DemoCascadeSmokeResult = { exitCode: 2, total: 0, pass: 0, passRatePct: 0 }

	const artifacts = Object.entries({
		db: DB,
		model: MODEL,
		tokenizer: TOK,
		"model-card": CARD,
		fst: FST,
		gazetteer: GAZ,
		rows: FILE,
	})

	const missing = (await Promise.all(artifacts.map(async ([k, p]) => ({ k, p, exists: await pathExists(p) }))))
		.filter((entry) => !entry.exists)
		.map(({ k, p }) => `  ${k}: ${p}`)

	if (missing.length) {
		reportError(
			`✗ demo-cascade smoke: missing artifacts —\n${missing.join("\n")}\n` +
				"  Stage a demo release (yarn start/build in docs/ — the demo-assets plugin stages the artifacts) or point --stage-dir / MAILWOMAN_WOF_HOT_DB at one."
		)

		return refused
	}

	let rows: SmokeRow[]

	try {
		rows = parseSmokeRows(await readLocalTextFile(FILE), FILE)
	} catch (error) {
		reportError(`✗ ${(error as Error).message}`)

		return refused
	}

	const card = await readLocalJSONFile<{ labels?: readonly string[] }>(CARD)

	const postcodeBinaries = (
		await Promise.all(
			Object.values(CountryISO2).map(async (cc) => {
				const f = `postcode-${cc.toLowerCase()}.bin`
				const p = STAGE(f)

				return { p, exists: await pathExists(p) }
			})
		)
	)
		.filter((entry) => entry.exists)
		.map((entry) => entry.p)

	if (!postcodeBinaries.length) {
		reportError(`⚠ no postcode-*.bin under ${STAGE} — anchor channel unfed (anchor-trained models will degrade)`)
	}

	const anchorLookup = postcodeBinaries.length
		? mergeAnchorLookups(
				await Promise.all(
					postcodeBinaries.map(async (p) =>
						anchorLookupFromPostcodes(new PostcodeBinaryLookup(await readLocalBuffer(p)).groups())
					)
				)
			)
		: null

	const [tokenizer, runner] = await Promise.all([MailwomanTokenizer.loadFromFile(TOK), ONNXRunner.create(MODEL)])

	const classifier = new NeuralAddressClassifier({
		tokenizer,
		runner,
		labels: card.labels,
		...(anchorLookup ? { postcodeAnchorLookup: anchorLookup } : {}),
		gazetteerLexicon: parseGazetteerLexicon(await readLocalJSONFile(GAZ)),
		suppressGazetteerNearPostcode: "on",
		addressSystemConventions: "auto",
		bridgePunctuationGaps: "on",
	})

	const fst = deserializeFST(await readLocalBuffer(FST))
	const { db } = await loadSlimWOFDatabase({ source: await readLocalBuffer(DB) })
	const lookup = new WOFWasmPlaceLookup({ db })

	const results: RowResult[] = []

	for (const row of rows) {
		const { tree } = await runPipeline(row.input, {
			computeQueryShape,
			groupPhrases,
			classifier: classifier as Parameters<typeof runPipeline>[1]["classifier"],
			fst: fst as Parameters<typeof runPipeline>[1]["fst"],
		})

		// Node selection mirrors the demo page (docs/src/pages/demo/_runtime.ts),
		// with the same locality filter, highest-confidence region pick and postcode find.
		// `city`, `state` and `postal_code` are libpostal vocabulary and are not `ComponentTag`s.
		const nodes = flattenTreeNodes(tree)
		const localityNodes = nodes.filter((n) => n.tag === "locality")

		const stateNode = nodes
			.filter((n) => n.tag === "region")
			.toSorted((a, b) => (b.confidence ?? 0) - (a.confidence ?? 0))[0]

		const postcodeNode = nodes.find((n) => n.tag === "postcode")

		// runCascade takes the tree and runs the shared resolveTree (greedy walk, coherence passes
		// and span-rescore) over the lookup, exactly as the browser composes it.
		// The node extraction above stays for the explain output and the anchor-centroid fallback below.
		const hits = await runCascade(lookup as Parameters<typeof runCascade>[0], tree, row.input)

		// The demo's anchor-centroid fallback for postcode-only dead ends
		// (WOF placeholder zeros / the slim DB's absent postalcode rows): synthesize
		// the approximate hit from the anchor channel.
		let anchorCentroid = false

		if (!hits.length && postcodeNode?.value && anchorLookup) {
			const anchorHit = anchorLookup.get(String(postcodeNode.value).toUpperCase())

			if (anchorHit && (anchorHit.lat !== 0 || anchorHit.lon !== 0)) {
				anchorCentroid = true
			}
		}

		const top = hits[0]

		const actual = top
			? { id: top.id, name: top.name, placetype: String(top.placetype), anchorCentroid: false }
			: anchorCentroid
				? { id: 0, name: `${postcodeNode?.value} (anchor centroid)`, placetype: "postcode", anchorCentroid: true }
				: null

		const pass = row.expect.anchor_centroid === true ? anchorCentroid : top?.id === row.expect.id
		results.push({ input: row.input, expected: row.expect, actual, pass, note: row.note })

		if (EXPLAIN) {
			reportError(`\n-- ${stringifyJSON(row.input)}`)

			reportError(
				`   parse: postcode=${stringifyJSON(postcodeNode?.value)} localities=${stringifyJSON(localityNodes.map((n) => n.value))} region=${stringifyJSON(stateNode?.value)}`
			)

			for (const h of hits.slice(0, 3)) {
				reportError(`   hit: id=${h.id} ${h.name} (${h.placetype}) score=${h.score?.toFixed?.(2)}`)
			}
		}
	}

	lookup[Symbol.dispose]()

	const passCount = results.filter((r) => r.pass).length
	const passRate = Number(((100 * passCount) / results.length).toFixed(1))

	report(`# Demo-cascade smoke (#524) — whole-stack parse→reconcile→resolve`)
	report(`model: ${MODEL}`)
	report(`db: ${DB}`)
	report("")
	report("| # | input | expected | actual | result |")
	report("| - | ----- | -------- | ------ | ------ |")

	results.forEach((r, i) => {
		const exp = r.expected.anchor_centroid
			? "anchor centroid"
			: `${r.expected.id} (${r.expected.name ?? "?"}${r.expected.placetype ? `, ${r.expected.placetype}` : ""})`

		const act = r.actual
			? r.actual.anchorCentroid
				? "anchor centroid"
				: `${r.actual.id} (${r.actual.name}, ${r.actual.placetype})`
			: "NO HIT"

		report(`| ${i + 1} | ${r.input} | ${exp} | ${act} | ${r.pass ? "PASS" : "FAIL"} |`)
	})

	report("")
	report(`**${passCount}/${results.length} pass (${passRate}%)**`)

	if (JSON_OUT) {
		const sidecar = {
			label: "demo-cascade-smoke",
			issue: 524,
			generated: new Date().toISOString(),
			db: DB,
			model: MODEL,
			rows: results,
			summary: { total: results.length, pass: passCount, fail: results.length - passCount, pass_rate_pct: passRate },
		}

		await writeLocalJSONFile(sidecar, JSON_OUT)

		report(`\nsidecar: ${JSON_OUT}`)
	}

	return { exitCode: 0, total: results.length, pass: passCount, passRatePct: passRate }
}
