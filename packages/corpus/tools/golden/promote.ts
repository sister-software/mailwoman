// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Promote LLM-synthesized golden-set candidates into a versioned golden dir,
 *   with human-typed-likelihood filters + dedup.
 *   Companion to `golden-expand.ts`.
 *
 *   ## What it does
 *
 *   1. Reads a candidates jsonl from `data/eval/golden/candidates/`
 *   2. Reads the previous-version golden dir for forward-copy + dedup base
 *   3. Applies filters that drop candidates unlikely to be human-typed:
 *
 *        - Components-glued-without-commas (5+ components but <2 separators → freeform jumble)
 *        - Postcode-at-start with several other components (US/UK conventions put postcode last. FR puts it
 *                 before locality only)
 *        - Suspicious-token signals (unmatched brackets, control chars, etc.)
 *   4. Dedupes by normalized raw (case-insensitive, whitespace-collapsed)
 *   5. Splits by country (US/FR/other) and writes `data/eval/golden/v<X.Y.Z>/{us,fr,other}.jsonl`
 *   6. Forward-copies the prior version's adversarial.jsonl + readme as-is
 *   7. Writes manifest.json with sha256 of each output file
 *
 *   ## Usage
 *
 *   ```sh
 *   mailwoman corpus golden promote \
 *   --input data/eval/golden/candidates/expand-20260518-162627.jsonl \
 *   --bump-to v0.1.1 \
 *   --prior v0.1.0
 *   ```
 */

import { layoutForCountry, layoutPrintsPostcodeBeforeLocality } from "@mailwoman/codex/address/layouts"
import { matchCountry } from "@mailwoman/codex/country"
import { foldCaseWhitespace } from "@mailwoman/normalize/fold"
import { sha256File } from "@mailwoman/platform-node/crypto/hash"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { copyFileTo, makeDirectories, writeLocalJSONFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { PathBuilder, type PathBuilderLike } from "path-ts"
import { createNewlineWriter, JSONSpliterator } from "spliterator"
import { Globerator } from "spliterator/node/fs"

import type { GoldenCandidateEntry as GoldenEntry } from "#utils/golden"

// ── Types ──────────────────────────────────────────────────────────────────

/**
 * Components a candidate needs before it qualifies for a golden-set slot.
 */
const MIN_GOLDEN_COMPONENTS = 5

/**
 * Components an existing entry must still include to survive promotion.
 */
const MIN_PROMOTABLE_COMPONENTS = 4

/**
 * Quote-delimited segments above which the raw line is malformed rather than merely quoted.
 */
const MAX_QUOTE_SEGMENTS = 3

export interface PromoteStats {
	candidatesIn: number
	filteredOut: { glued: number; postcodeLeading: number; suspicious: number; duplicate: number; forwardDup: number }
	kept: number
	perCountry: Record<string, number>
}

export interface PromoteGoldenOptions {
	/**
	 * Candidates jsonl (required).
	 */
	input: string
	/**
	 * Target golden version dir (required, e.g. `v0.1.1`).
	 */
	bumpTo: string
	/**
	 * Previous version to forward-copy + dedup against.
	 *
	 * @defaultValue `v0.1.0`
	 */
	prior?: string
	/**
	 * Golden dir root.
	 *
	 * @defaultValue `data/eval/golden`
	 */
	goldenRoot?: PathBuilderLike
	/**
	 * Skip the human-typed-likelihood filters (keep everything that passed expand-golden's validator).
	 */
	noFilters?: boolean
	/**
	 * Report what would be written but don't touch disk.
	 */
	dryRun?: boolean
}

// ── Filters ───────────────────────────────────────────────────────────────

/**
 * Heuristic: an address with 5+ components but fewer than 2 separators (commas/newlines/dashes)
 * is most likely glued together rather than human-typed.
 */
function isComponentsGlued(entry: GoldenEntry): boolean {
	const componentCount = Object.keys(entry.components).length

	if (componentCount < MIN_GOLDEN_COMPONENTS) return false
	const separators = (entry.raw.match(/[,\n;]/g) ?? []).length

	return separators < 2
}

/**
 * Heuristic: where the country's layout prints the postcode after the locality, a postcode in the
 * first third of a multi-component raw with 4+ components means the LLM reordered the address.
 *
 * A country whose layout prints the postcode before the locality (FR, DE) is exempt,
 * as is a country with no layout or a layout that prints one of the two.
 */
function isPostcodeBadlyLeading(entry: GoldenEntry): boolean {
	if (Object.keys(entry.components).length < MIN_PROMOTABLE_COMPONENTS) return false

	const layout = layoutForCountry(matchCountry(entry.country)?.iso2 ?? entry.country)

	if (!layout || layoutPrintsPostcodeBeforeLocality(layout) !== false) return false
	const postcode = entry.components.postcode

	if (!postcode) return false
	const postcodeIdx = entry.raw.indexOf(postcode)

	if (postcodeIdx === -1) return false

	return postcodeIdx < entry.raw.length / 3
}

/**
 * Heuristic: catch-all for visually-bad outputs — unmatched brackets, control chars,
 * suspicious punctuation that suggests the LLM emitted markup instead of an address.
 */
function isSuspicious(entry: GoldenEntry): boolean {
	const raw = entry.raw

	// eslint-disable-next-line no-control-regex
	if (/[\u0000-\u001F\u007F]/.test(raw)) return true
	const openBrackets = (raw.match(/[[({<]/g) ?? []).length
	const closeBrackets = (raw.match(/[\])}>]/g) ?? []).length

	if (openBrackets !== closeBrackets) return true

	if (raw.split('"').length > MAX_QUOTE_SEGMENTS) return true

	// more quote marks than MAX_QUOTE_SEGMENTS admits
	return false
}

// ── Main ───────────────────────────────────────────────────────────────────

export async function promoteGolden(
	options: PromoteGoldenOptions,
	report?: (line: string) => void
): Promise<PromoteStats> {
	const prior = options.prior ?? "v0.1.0"
	const goldenRoot = PathBuilder.from(options.goldenRoot ?? "data/eval/golden")
	const applyFilters = !options.noFilters
	const dryRun = options.dryRun ?? false

	report?.(`reading candidates: ${options.input}`)

	// The candidates file is the required input, so its absence must not read as "zero candidates".
	// That promotes the prior version unchanged and reports success.
	// `JSONSpliterator.fromAsync` reports a missing path as a bare `TypeError`
	// naming its own internals, so name the path here.
	if (!(await pathExists(options.input))) {
		throw new Error(`Candidates file not found: ${options.input}`)
	}

	// Forward-copy base: existing entries from the prior golden version go forward verbatim.
	// and we dedupe new candidates against them so v_new = v_old ∪ accepted_candidates.
	const priorDir = goldenRoot(prior)
	const priorEntries: { country: string; entries: GoldenEntry[] }[] = []
	const seenNormalized = new Set<string>()

	if (await pathExists(priorDir)) {
		for await (const f of Globerator.files("jsonl", { cwd: priorDir, absolute: false, recursive: false })) {
			const country = f.replace(".jsonl", "").toUpperCase()
			const entries = await JSONSpliterator.fromAsync<GoldenEntry>(priorDir(f)).toArray()

			priorEntries.push({ country, entries })

			for (const e of entries) {
				seenNormalized.add(foldCaseWhitespace(e.raw))
			}

			report?.(`  prior ${country}: ${entries.length} entries (forward-copy base)`)
		}
	} else {
		report?.(`  ⚠ prior dir ${priorDir} not found — starting fresh`)
	}

	// Filter pass
	const stats: PromoteStats = {
		candidatesIn: 0,
		filteredOut: { glued: 0, postcodeLeading: 0, suspicious: 0, duplicate: 0, forwardDup: 0 },
		kept: 0,
		perCountry: {},
	}

	const accepted: GoldenEntry[] = []
	const seenInBatch = new Set<string>()

	for await (const cand of JSONSpliterator.fromAsync<GoldenEntry>(options.input)) {
		stats.candidatesIn++
		const norm = foldCaseWhitespace(cand.raw)

		// Dedup pass 1: against prior versioned golden
		if (seenNormalized.has(norm)) {
			stats.filteredOut.forwardDup++

			continue
		}

		// Dedup pass 2: against this batch
		if (seenInBatch.has(norm)) {
			stats.filteredOut.duplicate++

			continue
		}

		if (applyFilters) {
			if (isComponentsGlued(cand)) {
				stats.filteredOut.glued++

				continue
			}

			if (isPostcodeBadlyLeading(cand)) {
				stats.filteredOut.postcodeLeading++

				continue
			}

			if (isSuspicious(cand)) {
				stats.filteredOut.suspicious++

				continue
			}
		}

		accepted.push(cand)
		seenInBatch.add(norm)

		stats.kept++
		const country = cand.country || "OTHER"
		stats.perCountry[country] = (stats.perCountry[country] ?? 0) + 1
	}

	report?.(`  ${stats.candidatesIn} candidates loaded`)

	// Bucket per country, including forward-copied entries
	const buckets = new Map<string, GoldenEntry[]>()

	for (const { country, entries } of priorEntries) {
		// The filename supplies the key for existing files after uppercasing
		// (us.jsonl → US, adversarial.jsonl → adversarial)
		buckets.set(country, [...entries])
	}

	for (const cand of accepted) {
		const key = (cand.country || "OTHER").toUpperCase()

		if (!buckets.has(key)) {
			buckets.set(key, [])
		}

		buckets.get(key)!.push(cand)
	}

	// Output
	const outDir = goldenRoot(options.bumpTo)
	report?.(`=== plan ===`)
	report?.(`output dir: ${outDir}${dryRun ? " (dry-run)" : ""}`)

	for (const [key, entries] of buckets) {
		report?.(`  ${key.toLowerCase()}.jsonl: ${entries.length} entries`)
	}

	report?.(`=== filter stats ===`)
	report?.(`candidates in:        ${stats.candidatesIn}`)
	report?.(`  filtered (glued):           ${stats.filteredOut.glued}`)
	report?.(`  filtered (postcode-lead):   ${stats.filteredOut.postcodeLeading}`)
	report?.(`  filtered (suspicious):      ${stats.filteredOut.suspicious}`)
	report?.(`  filtered (dup-in-batch):    ${stats.filteredOut.duplicate}`)
	report?.(`  filtered (dup-vs-prior):    ${stats.filteredOut.forwardDup}`)
	report?.(`  kept:                       ${stats.kept}`)
	report?.(`per-country (kept):`)

	for (const [c, n] of Object.entries(stats.perCountry).toSorted((a, b) => b[1] - a[1])) {
		report?.(`  ${c}: ${n}`)
	}

	if (dryRun) {
		report?.(`(dry-run: no files written)`)

		return stats
	}

	await makeDirectories(outDir)

	const manifest: {
		promoted_at: string
		from: string
		from_sha256: string
		files: Record<string, { entries: number; sha256: string }>
	} = {
		promoted_at: new Date().toISOString(),
		from: options.input,
		from_sha256: await sha256File(options.input),
		files: {},
	}

	for (const [key, entries] of buckets) {
		const filename = `${key.toLowerCase()}.jsonl`
		const path = outDir(filename)

		{
			await using out = createNewlineWriter(path)

			for (const entry of entries) {
				await out.write(stringifyJSON(entry))
			}
		}

		manifest.files[filename] = { entries: entries.length, sha256: await sha256File(path) }
	}

	// Forward-copy non-.jsonl files (readme.md, etc.) from prior
	if (await pathExists(priorDir)) {
		for await (const f of Globerator.from("*", { cwd: priorDir, absolute: false })) {
			if (f.endsWith(".jsonl")) continue
			await copyFileTo(priorDir(f), outDir(f))
			report?.(`  forward-copied: ${f}`)
		}
	}

	await writeLocalJSONFile(manifest, outDir("MANIFEST.json"))
	report?.(`✓ promoted to ${outDir}`)

	return stats
}
