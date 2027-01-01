// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Checks the Node sampler binding against an encoder-parity record,
 *   and measures its memory over a long stream.
 *
 *   `verify --name <record>` re-draws a record under
 *   `$MAILWOMAN_DATA_ROOT/audits/encoder-parity/<record>/` through `mtf-node`: the sampler's
 *   rows, the row encoder's arrays and each row's locale and address-system ids.
 *   It compares the emitted row count, the batch sizes, each row's identity,
 *   the tensor set with its dtypes and shapes, and the SHA-256 of every row of every
 *   tensor with the record's, and prints the first difference it finds.
 *
 *   `stream --config <yaml> --rows <n>` reads `n` rows of a split a chunk at a time,
 *   counting rows only, and prints the resident set every `--every` rows and the peak,
 *   so a reader can see whether memory grows with the rows read.
 *
 *   `profile --config <yaml>` times the host side of a training step: the encoder build
 *   and the sampler's first batch, then sampling and encoding per batch over
 *   `--batches` (40) batches of `--batch-size` (128) rows.
 *
 *   `--set data.key=value` applies after the record's own overrides, and `--ignore <tensor>`
 *   counts a tensor's differing rows without letting them fail the record.
 *   A record captured under the retired `shaped` anchor verifies the rest of its tensors
 *   with `--set data.anchor_paint_mode=postal --ignore anchor_features --ignore anchor_confidence`.
 *
 *   `capture --name <record> --config <yaml> --records-dir <directory>` writes a record in the
 *   format `verify` reads, from the current sampler and encoder, and never under the data root.
 *   `--records-dir` also tells `verify` where to read a record.
 *
 *   Usage:
 *     node packages/mailwoman/tools/training/sampler/parity.run.ts verify --name c6-train-2k [--report <json>] \
 *       [--set data.key=value] [--ignore <tensor>] [--records-dir <directory>]
 *     node packages/mailwoman/tools/training/sampler/parity.run.ts capture --name <record> --config <yaml> \
 *       --records-dir <directory> [--split train] [--seed 43] [--rows 5000] [--batch-size 128] [--set data.key=value]
 *     node packages/mailwoman/tools/training/sampler/parity.run.ts stream --config <yaml> --rows 100000 \
 *       [--split train] [--seed 43] [--set data.key=value]
 *     node packages/mailwoman/tools/training/sampler/parity.run.ts profile --config <yaml> [--batches 40] \
 *       [--batch-size 128] [--seed 43] [--set data.key=value] [--report <json>]
 */

import { mtfNode, type SampledRow } from "@mailwoman/mtf/tools/sampler/native"
import { sha256File, sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { dataRootPath } from "@mailwoman/platform-node/data-root"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { gitSync } from "@mailwoman/platform-node/repo/git"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { prettyJSON, stringifyJSON } from "@mailwoman/sdk/values/json"

import { applyOverrides, loadTrainingConfig, recordedConfigPath, rerootToHost } from "../config.ts"
import {
	createConfigByteStemEncoder,
	createConfigCharEncoder,
	encodeCharModelBatch,
	encodeModelBatch,
	openSampler,
	POSTAL_ARTIFACT_PATH,
	POSTAL_DEFINITION_PATH,
	readAddressSystemLookup,
	rowIdentity,
	sampledBatches,
	sampledRows,
	type ModelBatch,
} from "../sampler.ts"

interface ParityRecord {
	format: number
	config: { path: string; sha256: string; overrides: string[] }
	split: string
	seed: number
	requested_rows: number
	batch_size: number
	drop_spans: boolean
	emitted_rows: number
	batch_sizes: number[]
	tensors: Record<string, { dtype: string; row_shape: number[] }>
	row_identity: string[]
	digests: Record<string, string[]>
}

const { values, positionals } = parseArguments({
	allowPositionals: true,
	options: {
		name: { type: "string" },
		report: { type: "string" },
		config: { type: "string" },
		split: { type: "string", default: "train" },
		seed: { type: "string", default: "43" },
		rows: { type: "string", default: "100000" },
		every: { type: "string", default: "10000" },
		batches: { type: "string", default: "40" },
		"batch-size": { type: "string", default: "128" },
		set: { type: "string", multiple: true, default: [] },
		ignore: { type: "string", multiple: true, default: [] },
		"records-dir": { type: "string" },
	},
})

function megabytes(bytes: number): number {
	return Math.round(bytes / 1024 / 1024)
}

/**
 * Peak resident set in MB: `ru_maxrss`, which Node reports in kilobytes.
 */
function peakRSS(): number {
	return Math.round(process.resourceUsage().maxRSS / 1024)
}

function residentMegabytes(): number {
	return megabytes(process.memoryUsage().rss)
}

/**
 * Every tensor of a batch with its dtype, its row shape and its data, in the record's table order.
 */
function batchTensors(batch: ModelBatch): Array<{
	name: string
	dtype: string
	rowShape: number[]
	data: BigInt64Array | Float32Array
}> {
	const length = batch.maxLength

	const out: Array<{ name: string; dtype: string; rowShape: number[]; data: BigInt64Array | Float32Array }> = [
		{ name: "input_ids", dtype: "int64", rowShape: [length], data: batch.inputIDs },
		{ name: "attention_mask", dtype: "int64", rowShape: [length], data: batch.attentionMask },
		{ name: "labels", dtype: "int64", rowShape: [length], data: batch.labels },
		{ name: "locale_ids", dtype: "int64", rowShape: [], data: batch.localeIDs },
		{ name: "address_system_ids", dtype: "int64", rowShape: [], data: batch.addressSystemIDs },
	]

	for (const channel of batch.channels) {
		out.push(
			{ name: `${channel.name}_features`, dtype: "float32", rowShape: [length, channel.dim], data: channel.features },
			{ name: `${channel.name}_confidence`, dtype: "float32", rowShape: [length], data: channel.confidence }
		)
	}

	if (batch.byte) {
		out.push({ name: "byte_ids", dtype: "int64", rowShape: [length, batch.byte.width], data: batch.byte.ids })
	}

	if (batch.char) {
		out.push({ name: "char_ids", dtype: "int64", rowShape: [length, batch.char.width], data: batch.char.ids })
	}

	return out
}

/**
 * The SHA-256 of each row of a tensor over its little-endian bytes.
 *
 * The host is little-endian, as the typed arrays hold their elements in host order.
 */
function rowDigests(data: BigInt64Array | Float32Array, rows: number): string[] {
	const width = data.length / rows
	const bytes = width * data.BYTES_PER_ELEMENT

	return Array.from({ length: rows }, (_, row) =>
		sha256Hex(new Uint8Array(data.buffer, data.byteOffset + row * bytes, bytes))
	)
}

/**
 * The directory of one record: under `--records-dir` when given, and under the data root otherwise.
 */
function recordDirectory(name: string): (file: string) => string {
	if (values["records-dir"]) return (file) => `${values["records-dir"]}/${name}/${file}`

	const directory = dataRootPath("audits", "encoder-parity", name)

	return (file) => directory(file).toString()
}

/**
 * Draws a sample through the sampler and the row encoder, as `verify` does,
 * and writes the record `verify` reads.
 *
 * The Python capture that wrote the first fifteen records is gone, so this is
 * the capture of the postal finders' records.
 * It reads the Rust sampler and the Rust encoder, and what makes the record an
 * independent check is the cross-side agreement of `postcode-agreement.run.ts`,
 * which holds serving's finder to the encoder's on the same rows.
 *
 * It never writes under the data root: `--records-dir` names the directory, and an operator moves
 * a record into `$MAILWOMAN_DATA_ROOT/audits/encoder-parity/` when it should join the others.
 */
async function capture(name: string): Promise<void> {
	if (!values["records-dir"])
		throw new Error("capture needs --records-dir <directory>, and it never writes the data root")

	if (!values.config) throw new Error("capture needs --config <yaml>")

	const rows = Number(values.rows)
	const batchSize = Number(values["batch-size"])
	const config = rerootToHost(applyOverrides(await loadTrainingConfig(values.config), values.set))
	const mtf = await mtfNode()
	const addressSystem = await readAddressSystemLookup()

	const encode: (rows: SampledRow[]) => ModelBatch =
		config.data.char_mode === "off"
			? (
					(encoder) => (batch) =>
						encodeModelBatch(encoder, addressSystem, batch)
				)(createConfigByteStemEncoder(mtf, config.data))
			: (
					(encoder) => (batch) =>
						encodeCharModelBatch(encoder, addressSystem, batch)
				)(createConfigCharEncoder(mtf, config.data))

	const sampler = openSampler(mtf, config, values.split, Number(values.seed), { rowLimit: rows })
	const sizes: number[] = []
	const identities: string[] = []
	const digests: Record<string, string[]> = {}
	const shapes: Record<string, { dtype: string; row_shape: number[] }> = {}

	for (const batchRows of sampledBatches(sampler, batchSize)) {
		const batch = encode(batchRows)

		sizes.push(batchRows.length)
		identities.push(...batchRows.map(rowIdentity))

		for (const tensor of batchTensors(batch)) {
			shapes[tensor.name] ??= { dtype: tensor.dtype, row_shape: tensor.rowShape }
			;(digests[tensor.name] ??= []).push(...rowDigests(tensor.data, batchRows.length))
		}
	}

	const data = config.data as Record<string, unknown>
	const inputs: Record<string, { path: string; sha256: string }> = {}

	for (const key of [
		"anchor_lookup_path",
		"gazetteer_lexicon_path",
		"country_lexicon_path",
		"street_type_lexicon_path",
		"locality_surface_lexicon_path",
		"affix_relabel_lexicon_path",
	]) {
		const path = data[key]

		if (typeof path === "string" && path) {
			inputs[key] = { path, sha256: await sha256File(path) }
		}
	}

	// The shape and syntax records of the first fifteen records are the `postal` family's artifact and definition now.
	inputs["postal_artifact"] = { path: POSTAL_ARTIFACT_PATH, sha256: await sha256File(POSTAL_ARTIFACT_PATH) }
	inputs["postal_definition"] = { path: POSTAL_DEFINITION_PATH, sha256: await sha256File(POSTAL_DEFINITION_PATH) }

	const record = {
		format: 1,
		source_revision: gitSync(["rev-parse", "HEAD"]),
		captured_by: "parity.run.ts capture, from the Rust sampler and the Rust encoder",
		config: {
			path: values.config,
			sha256: await sha256File(values.config),
			overrides: values.set,
		},
		inputs,
		split: values.split,
		seed: Number(values.seed),
		requested_rows: rows,
		batch_size: batchSize,
		drop_spans: false,
		emitted_rows: sizes.reduce((a, b) => a + b, 0),
		batch_sizes: sizes,
		tensors: shapes,
		row_identity: identities,
		digests,
	}

	await writeLocalJSONFile(record, recordDirectory(name)("record.json"))

	console.log(`captured ${record.emitted_rows} rows of ${name}`)
}

async function verify(name: string, reportPath: string | undefined): Promise<boolean> {
	const directory = recordDirectory(name)
	const record = await readLocalJSONFile<ParityRecord>(directory("record.json"))

	if (record.format !== 1) throw new Error(`record format ${record.format} is not 1`)

	const configPath = await recordedConfigPath(record.config)

	const config = rerootToHost(
		applyOverrides(await loadTrainingConfig(configPath), [...record.config.overrides, ...values.set])
	)

	const started = performance.now()
	const mtf = await mtfNode()
	const addressSystem = await readAddressSystemLookup()

	// A char-mode config encodes through the char encoder, a byte-stem config through the byte-stem encoder.
	const encode: (rows: SampledRow[]) => ModelBatch =
		config.data.char_mode === "off"
			? (
					(encoder) => (rows) =>
						encodeModelBatch(encoder, addressSystem, rows)
				)(createConfigByteStemEncoder(mtf, config.data))
			: (
					(encoder) => (rows) =>
						encodeCharModelBatch(encoder, addressSystem, rows)
				)(createConfigCharEncoder(mtf, config.data))

	const sampler = openSampler(mtf, config, record.split, record.seed, {
		rowLimit: record.requested_rows,
		dropSpans: record.drop_spans,
	})

	const initSeconds = (performance.now() - started) / 1000

	const sizes: number[] = []
	const identities: string[] = []
	const digests: Record<string, string[]> = {}
	const shapes: Record<string, { dtype: string; row_shape: number[] }> = {}

	for (const rows of sampledBatches(sampler, record.batch_size)) {
		const batch = encode(rows)

		sizes.push(rows.length)
		identities.push(...rows.map(rowIdentity))

		for (const tensor of batchTensors(batch)) {
			shapes[tensor.name] ??= { dtype: tensor.dtype, row_shape: tensor.rowShape }
			;(digests[tensor.name] ??= []).push(...rowDigests(tensor.data, rows.length))
		}
	}

	const emitted = sizes.reduce((a, b) => a + b, 0)
	const structural: string[] = []

	if (emitted !== record.emitted_rows) {
		structural.push(`emitted rows ${emitted} != recorded ${record.emitted_rows}`)
	}

	if (stringifyJSON(sizes) !== stringifyJSON(record.batch_sizes)) {
		structural.push("batch sizes differ")
	}

	const firstIdentity = identities.findIndex((id, i) => id !== record.row_identity[i])

	if (firstIdentity !== -1 || identities.length !== record.row_identity.length) {
		structural.push(
			`sampled rows differ from the record, first at row ${firstIdentity === -1 ? identities.length : firstIdentity}`
		)
	}

	if (stringifyJSON(shapes) !== stringifyJSON(record.tensors)) {
		structural.push(`tensor set, dtypes or shapes differ: now ${stringifyJSON(shapes)}`)
	}

	const tensors: Record<string, { rows: number; differing_rows: number; ignored?: boolean }> = {}
	const differing = new Set<number>()
	let firstMismatch: { row: number; tensor: string } | null = null

	if (!structural.length) {
		for (const tensor of Object.keys(record.tensors)) {
			const now = digests[tensor] ?? []
			const recorded = record.digests[tensor] ?? []
			const ignored = values.ignore.includes(tensor)
			let count = 0

			for (const [row, digest] of now.entries()) {
				if (digest === recorded[row]) continue

				count++

				if (ignored) continue

				differing.add(row)
				firstMismatch ??= { row, tensor }
			}

			tensors[tensor] = { rows: now.length, differing_rows: count, ...(ignored && { ignored: true }) }
		}
	}

	const report = {
		record: name,
		emitted_rows: emitted,
		recorded_rows: record.emitted_rows,
		structural,
		tensors,
		first_mismatch: firstMismatch,
		differing_rows: !structural.length ? differing.size : null,
		equal: structural.length === 0 && differing.size === 0,
		init_seconds: Math.round(initSeconds * 10) / 10,
		total_seconds: Math.round((performance.now() - started) / 100) / 10,
		peak_rss_mb: peakRSS(),
	}

	if (reportPath) {
		await writeLocalJSONFile(report, reportPath)
	}

	console.log(prettyJSON(report, false, 1))

	return report.equal
}

async function stream(): Promise<void> {
	if (!values.config) throw new Error("stream needs --config <yaml>")

	const rows = Number(values.rows)
	const every = Number(values.every)
	const config = rerootToHost(applyOverrides(await loadTrainingConfig(values.config), values.set))
	const started = performance.now()
	const mtf = await mtfNode()
	const sampler = openSampler(mtf, config, values.split, Number(values.seed), { rowLimit: rows })
	const initSeconds = (performance.now() - started) / 1000

	console.log(`opened ${values.split} in ${initSeconds.toFixed(1)} s; rss ${residentMegabytes()} MB`)

	let read = 0
	let characters = 0
	const samples: Array<{ rows: number; rss_mb: number; seconds: number }> = []

	for (const row of sampledRows(sampler)) {
		read++
		characters += row.raw.length

		if (read % every === 0) {
			const sample = {
				rows: read,
				rss_mb: residentMegabytes(),
				seconds: Math.round((performance.now() - started) / 100) / 10,
			}

			samples.push(sample)

			console.log(`${sample.rows} rows, rss ${sample.rss_mb} MB, ${sample.seconds} s`)
		}
	}

	console.log(
		stringifyJSON({
			rows: read,
			characters,
			init_seconds: Math.round(initSeconds * 10) / 10,
			samples,
			peak_rss_mb: peakRSS(),
		})
	)
}

/**
 * Times the host side of a training step: initialization, then sampling and encoding
 * per batch over `--batches` batches of `--batch-size` rows after the first,
 * with the resident set after initialization and at its peak.
 */
async function profile(): Promise<void> {
	if (!values.config) throw new Error("profile needs --config <yaml>")

	const batches = Number(values.batches)
	const batchSize = Number(values["batch-size"])
	const config = rerootToHost(applyOverrides(await loadTrainingConfig(values.config), values.set))
	const started = performance.now()
	const mtf = await mtfNode()
	const encoder = createConfigByteStemEncoder(mtf, config.data)
	const addressSystem = await readAddressSystemLookup()
	const encoderBuilt = performance.now()
	const sampler = openSampler(mtf, config, values.split, Number(values.seed), { rowLimit: batchSize * (batches + 1) })
	const batchStream = sampledBatches(sampler, batchSize)
	const first = batchStream.next()

	if (first.done) throw new Error("the split holds no batch")

	encodeModelBatch(encoder, addressSystem, first.value)

	const initialized = performance.now()
	const rssAfterInit = residentMegabytes()
	let sampling = 0
	let encoding = 0
	let measured = 0

	for (;;) {
		const t0 = performance.now()
		const next = batchStream.next()

		if (next.done || measured === batches) break

		const t1 = performance.now()

		encodeModelBatch(encoder, addressSystem, next.value)
		sampling += t1 - t0
		encoding += performance.now() - t1

		measured++
	}

	const round = (value: number, digits: number) => Math.round(value * 10 ** digits) / 10 ** digits

	const report = {
		config: values.config,
		overrides: values.set,
		split: values.split,
		seed: Number(values.seed),
		batch_size: batchSize,
		batches: measured,
		init_seconds: round((initialized - started) / 1000, 1),
		encoder_build_seconds: round((encoderBuilt - started) / 1000, 1),
		sampler_init_seconds: round((initialized - encoderBuilt) / 1000, 1),
		sampling_ms_per_batch: round(sampling / measured, 2),
		encoding_ms_per_batch: round(encoding / measured, 2),
		host_ms_per_batch: round((sampling + encoding) / measured, 2),
		rss_after_init_mb: rssAfterInit,
		peak_rss_mb: peakRSS(),
	}

	console.log(prettyJSON(report))

	if (values.report) {
		await writeLocalJSONFile(report, values.report)
	}
}

const [command] = positionals

if (command === "profile") {
	await profile()
} else if (command === "verify") {
	if (!values.name) throw new Error("verify needs --name <record>")

	if (!(await verify(values.name, values.report))) {
		process.exitCode = 1
	}
} else if (command === "capture") {
	if (!values.name) throw new Error("capture needs --name <record>")

	await capture(values.name)
} else if (command === "stream") {
	await stream()
} else {
	throw new Error("expected the command verify, stream or profile")
}
