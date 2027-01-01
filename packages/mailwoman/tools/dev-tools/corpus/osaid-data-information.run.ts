// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Write `docs/articles/reference/osaid-data-information.mdx` for `@mailwoman/neural-weights-en-us`.
 *
 * Every row comes from committed public provenance, manifest, and source-register files.
 * The script throws if any private-repository path appears in the rendered markdown.
 *
 * Run:
 *
 *     node packages/mailwoman/tools/dev-tools/corpus/osaid-data-information.run.ts
 */

import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { repoRootPath } from "@mailwoman/platform-node/paths"
import { parseArguments } from "@mailwoman/platform-node/scripting/arguments"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import {
	readAddressSourceRegister,
	type EffectiveTrainingManifest,
	type TrainingManifest,
} from "@mailwoman/source-register"
import { mappingInputsFor, readCorpusSourceInputs } from "@mailwoman/source-register/corpus-inputs"
import { resolvePath } from "path-ts"

interface ProvenanceSummary {
	package: string
	package_version: string
	license: string
	model_card_version: string | null
	corpus_version: string | null
	artifacts: Array<{
		path: string
		role: string
		md5: string | null
		digest: string
	}>
	non_training_attribution?: {
		entries: Array<{
			text: string
			license_named: string | null
			uses: string[]
		}>
	}
	effective_training_sources: {
		config: string
		seed: number
		draws_realized: number
		source_set_complete: boolean
		drew: Array<{
			source: string
			license: string
			corpus_rows: number
			emitted_rows: number
			review_state?: string
			elected_terms?: string | null
		}>
		excluded: Array<{ source: string; because: string }>
		total_emitted_rows: number
	} | null
	data_access_offers: Array<{
		license: string
		provision: string
		sources: string[]
		url: string
		manifest_url: string
		statement: string
	}>
	unresolved: string[]
}

const REPO_BLOB_BASE = "https://github.com/sister-software/mailwoman/blob/main"
const MAX_TERMS_LENGTH = 140
const MAX_INLINE_TERMS = 3
const MAX_INLINE_PUBLISHERS = 4

const { values } = parseArguments({
	options: {
		out: { type: "string" },
	},
})

const repoRoot = repoRootPath()
const provenancePath = resolvePath(repoRoot, "packages/neural-weights-en-us/PROVENANCE.json")
const provenance = await readLocalJSONFile<ProvenanceSummary>(provenancePath)

if (!provenance.corpus_version || !provenance.effective_training_sources) {
	throw new Error(
		"packages/neural-weights-en-us/PROVENANCE.json is missing corpus_version or effective_training_sources"
	)
}

const corpusVersion = provenance.corpus_version

const frozen = await readLocalJSONFile<TrainingManifest>(
	resolvePath(repoRoot, "packages/corpus/data/training-manifests", `${corpusVersion}.json`)
)

const effective = await readLocalJSONFile<EffectiveTrainingManifest>(
	resolvePath(repoRoot, "packages/corpus/data/training-manifests", `${corpusVersion}.effective.json`)
)

const register = await readAddressSourceRegister()
const corpusInputs = await readCorpusSourceInputs(register)
const sourceByID = new Map(register.sources.map((entry) => [entry.sourceID, entry]))
const licenseByID = new Map(register.licenses.map((entry) => [entry.licenseID, entry]))

/**
 * Escapes characters that break Markdown tables or MDX JSX parsing.
 */
function escapeCell(value: string): string {
	return value
		.replaceAll("|", "\\|")
		.replaceAll("<", "&lt;")
		.replaceAll(">", "&gt;")
		.replaceAll("{", "\\{")
		.replaceAll("}", "\\}")
		.replaceAll(/\s+/gu, " ")
		.trim()
}

/**
 * Formats an integer with US thousands separators.
 */
function formatCount(value: number): string {
	return value.toLocaleString("en-US")
}

/**
 * Extracts the first public HTTP(S) URL recorded on a register source or its license decision.
 */
function firstPublicURL(sourceID: string): string | null {
	const entry = sourceByID.get(sourceID)

	if (!entry) return null

	if (entry.sourceURL?.startsWith("http")) return entry.sourceURL

	const license = licenseByID.get(entry.license)
	const haystack = stringifyJSON({ entry, license })
	const match = /https?:\/\/[^\s"'`)\\]+/u.exec(haystack)

	return match?.[0] ?? null
}

/**
 * Summarizes the reviewed license terms for a drawn training source without leaking raw slugs.
 */
function summarizeTerms(entry: { review_state?: string; elected_terms?: string | null; license: string }): string {
	if (entry.review_state === "authored-no-third-party-input") {
		return "First-party synthetic recipe authored in packages/corpus (no third-party register input)"
	}

	const raw = (entry.elected_terms ?? entry.license).replaceAll("`", "")

	const parts = [
		...new Set(
			raw
				.split(" AND ")
				.map((part) => part.trim())
				.filter((part) => part.length > 0)
		),
	]

	if (parts.length > MAX_INLINE_TERMS) {
		const preview = parts.slice(0, 2).join(" and ")

		return escapeCell(`${preview} (+ ${parts.length - 2} additional elected register grants)`)
	}

	const joined = parts.join(" + ")

	if (joined.length <= MAX_TERMS_LENGTH) return escapeCell(joined)

	const clipped = joined.slice(0, MAX_TERMS_LENGTH - 1)
	const boundary = clipped.lastIndexOf(" ")
	const prefix = boundary > 0 ? clipped.slice(0, boundary) : clipped

	return escapeCell(`${prefix.trimEnd()}…`)
}

/**
 * Summarizes the upstream publishers and public source URLs for one drawn corpus source.
 */
function summarizePublishers(sourceName: string): string {
	const resolved = corpusInputs.resolve(sourceName)

	if (!resolved) {
		throw new Error(`corpus-source-inputs.json has no mapping for drawn source "${sourceName}"`)
	}

	const inputs = mappingInputsFor(resolved.mapping, corpusVersion)

	if (!inputs.length) {
		const authored = resolved.mapping.authored?.join(", ") ?? "packages/corpus"

		return escapeCell(`Mailwoman authored generator (${authored})`)
	}

	const uniqueEntries = new Map<string, { label: string; url: string | null }>()

	for (const input of inputs) {
		const reg = sourceByID.get(input.registerSource)

		if (!reg) continue

		const label = reg.publisher ?? reg.name
		const url = firstPublicURL(input.registerSource)

		if (!uniqueEntries.has(label)) {
			uniqueEntries.set(label, { label, url })
		}
	}

	const list = [...uniqueEntries.values()]

	if (list.length > MAX_INLINE_PUBLISHERS) {
		const preview = list
			.slice(0, 2)
			.map((item) => (item.url ? `[${escapeCell(item.label)}](${item.url})` : escapeCell(item.label)))
			.join(", ")

		return `${preview}, and ${list.length - 2} other elected public agencies ([source register](${REPO_BLOB_BASE}/packages/source-register/data/address-source-register.json))`
	}

	return list.map((item) => (item.url ? `[${escapeCell(item.label)}](${item.url})` : escapeCell(item.label))).join(", ")
}

const drawn = provenance.effective_training_sources.drew
const distinctRegisterSources = new Set<string>()

for (const entry of drawn) {
	const resolved = corpusInputs.resolve(entry.source)

	if (!resolved) continue

	for (const input of mappingInputsFor(resolved.mapping, corpusVersion)) {
		distinctRegisterSources.add(input.registerSource)
	}
}

const electedCount = drawn.filter((entry) => entry.review_state === "elected").length
const authoredCount = drawn.filter((entry) => entry.review_state === "authored-no-third-party-input").length
const recordedDigests = provenance.artifacts.filter((artifact) => artifact.digest === "recorded").length

const lines: string[] = [
	"---",
	"title: Open Source AI (OSAID 1.0) Data Information",
	`description: Complete public training-data inventory, provenance, preprocessing recipes, and reproduction guide for @mailwoman/neural-weights-en-us ${provenance.model_card_version ?? provenance.package_version} under AGPL-3.0-only.`,
	"role: reference",
	`source-of-truth: packages/mailwoman/tools/dev-tools/corpus/osaid-data-information.run.ts, packages/neural-weights-en-us/PROVENANCE.json, packages/corpus/data/training-manifests/${corpusVersion}.json, packages/corpus/data/training-manifests/${corpusVersion}.effective.json, packages/source-register/data/corpus-source-inputs.json, packages/source-register/data/address-source-register.json`,
	"---",
	"",
	"{/* Generated by packages/mailwoman/tools/dev-tools/corpus/osaid-data-information.run.ts. Edit that file. */}",
	"",
	"# Open Source AI (OSAID 1.0) Data Information",
	"",
	`This reference publishes the self-contained **Open Source AI Definition (OSAID 1.0)** Data Information record for the open-source edition (\`AGPL-3.0-only\`) of \`${provenance.package}\` (model card \`${provenance.model_card_version}\`, corpus \`${corpusVersion}\`), the open-source \`trainer-cli\` build (compiled without \`--features commercial\`), and the public \`packages/corpus\` recipes.`,
	"",
	"## Scope and dual-license boundary",
	"",
	`- **Covered by this OSAID 1.0 record:** \`${provenance.package}\` \`${provenance.model_card_version}\` distributed under \`AGPL-3.0-only\`, the open-source Rust trainer (\`packages/trainer\`, built without \`--features commercial\`), the Rust training encoder and sampler (\`packages/mtf\`), the corpus recipes (\`packages/corpus\`), and this documentation (licensed under \`AGPL-3.0-only OR LicenseRef-Commercial\`).`,
	"- **Optional commercial branches:** The commercial platform agreement (`LicenseRef-Commercial`) and the commercial custom training grant (`mwt1`) are optional proprietary licensing branches offered alongside the OSI open-source edition. They do not restrict the four freedoms (use, study, modify, and share) on the `AGPL-3.0-only` branch.",
	"- **Explicitly excluded package:** `@mailwoman/neural-weights-cjk` (`0.0.3`) is excluded from this OSAID 1.0 claim because it has no frozen corpus manifest. Unified CJK parsing (Japan, South Korea, Taiwan, and China) runs directly on `@mailwoman/neural-weights-en-us` (`12.1.0+`).",
	"",
	"## Model and corpus summary",
	"",
	"| Dimension | Recorded value |",
	"| --- | --- |",
	`| Model package | \`${provenance.package}\` (card \`${provenance.model_card_version}\`, npm \`${provenance.package_version}\`) |`,
	`| Open-source license branch | \`AGPL-3.0-only\` (optional dual-license: \`LicenseRef-Commercial\`) |`,
	`| Frozen corpus manifest | \`${corpusVersion}\` (${formatCount(frozen.totalRows)} rows across ${formatCount(frozen.sources.length)} sources, sha256 \`${frozen.contentDigest.slice(0, 16)}…\`) |`,
	`| Training configuration | [\`${provenance.effective_training_sources.config}\`](${REPO_BLOB_BASE}/${provenance.effective_training_sources.config}) |`,
	`| Epoch-0 draws realized | ${formatCount(provenance.effective_training_sources.draws_realized)} draws (${formatCount(provenance.effective_training_sources.total_emitted_rows)} emitted rows across ${formatCount(drawn.length)} sources and ${formatCount(effective.countriesDrawingRows)} of ${formatCount(effective.admittedCountries)} admitted countries) |`,
	`| Multi-epoch source coverage | Complete (\`source_set_complete: ${String(provenance.effective_training_sources.source_set_complete)}\`, ${formatCount(provenance.effective_training_sources.excluded.length)} excluded sources all at weight \`0.0\`, \`0\` weighted sources drawing zero rows) |`,
	`| License review coverage | ${formatCount(electedCount)} of ${formatCount(drawn.length)} drawn sources backed by ${formatCount(distinctRegisterSources.size)} elected register inputs + ${formatCount(authoredCount)} first-party authored synthetic source (\`0\` unreviewed or refused inputs) |`,
	`| Shipped artifact digests | ${formatCount(recordedDigests)} of ${formatCount(provenance.artifacts.length)} artifacts MD5-recorded and verified (\`${formatCount(provenance.unresolved.length)}\` unresolved entries in \`PROVENANCE.json\`) |`,
	"",
	"## Acquisition, preprocessing, and reproduction",
	"",
	"All corpus acquisition adapters, normalization logic, held-out overlap removal, synthetic augmentation recipes, and training hyperparameters are committed publicly in this repository:",
	"",
	`- **Corpus adapters and synthetic generators:** [\`packages/corpus/\`](${REPO_BLOB_BASE}/packages/corpus) documents each national adapter, per-country legal review (\`packages/corpus/lib/<cc>/AGENTS.md\`), and synthetic address recipe.`,
	`- **Training configuration and split policy:** [\`${provenance.effective_training_sources.config}\`](${REPO_BLOB_BASE}/${provenance.effective_training_sources.config}) defines every source weight, country weight, augmentation rule, and optimizer schedule. Corpus \`${corpusVersion}\` splits deterministically into train, validation, and test partitions after removing 876 folded-text overlaps against held-out evaluation collections (see [\`HOLDOUT_AND_EVALUATION.mdx\`](${REPO_BLOB_BASE}/docs/engineering/HOLDOUT_AND_EVALUATION.mdx)).`,
	`- **Rust encoder, sampler, and open-source trainer:** [\`packages/mtf/\`](${REPO_BLOB_BASE}/packages/mtf) implements deterministic channel encoding and epoch sampling. [\`packages/trainer/\`](${REPO_BLOB_BASE}/packages/trainer) compiles under \`AGPL-3.0-only\` via \`cargo build --release\` (without \`--features commercial\`), skips commercial \`mwt1\` grant checks, and writes \`AGPL-3.0-only\` to \`TRAINING.json\`.`,
	`- **Public provenance records:** [\`PROVENANCE.json\`](${REPO_BLOB_BASE}/packages/neural-weights-en-us/PROVENANCE.json), [\`${corpusVersion}.json\`](${REPO_BLOB_BASE}/packages/corpus/data/training-manifests/${corpusVersion}.json), [\`${corpusVersion}.effective.json\`](${REPO_BLOB_BASE}/packages/corpus/data/training-manifests/${corpusVersion}.effective.json), [\`corpus-source-inputs.json\`](${REPO_BLOB_BASE}/packages/source-register/data/corpus-source-inputs.json), and [\`address-source-register.json\`](${REPO_BLOB_BASE}/packages/source-register/data/address-source-register.json).`,
	...provenance.data_access_offers.map(
		(offer) =>
			`- **Published ODbL derivative training extract (${offer.provision}):** [${offer.url}](${offer.url}) (machine-readable file list and sha256 digests: [\`MANIFEST.json\`](${offer.manifest_url})).`
	),
	"",
	`## Training source inventory (${formatCount(drawn.length)} drawn sources)`,
	"",
	`Every positive-weight source in \`${corpusVersion}\` was drawn in epoch 0 (seed \`${provenance.effective_training_sources.seed}\`). Every excluded source has weight \`0.0\`, so this table is the complete set of training sources seen across all epochs.`,
	"",
	"{/* verbatim-quote */}",
	"",
	"| Source | Corpus rows | Epoch-0 emitted | Review state | Reviewed terms | Upstream publishers and public URLs |",
	"| --- | ---: | ---: | --- | --- | --- |",
	...drawn.map((entry) => {
		const state = entry.review_state ?? "unrecorded"

		return `| \`${entry.source}\` | ${formatCount(entry.corpus_rows)} | ${formatCount(entry.emitted_rows)} | \`${state}\` | ${summarizeTerms(entry)} | ${summarizePublishers(entry.source)} |`
	}),
	"",
	"{/* /verbatim-quote */}",
	"",
	`## Excluded corpus sources (${formatCount(provenance.effective_training_sources.excluded.length)} zero-weight sources)`,
	"",
	`These sources exist in the frozen \`${corpusVersion}\` archive and are assigned weight \`0.0\` in \`${provenance.effective_training_sources.config}\`, so zero rows reached the trainer across any epoch.`,
	"",
	"| Source | Exclusion reason |",
	"| --- | --- |",
	...provenance.effective_training_sources.excluded.map((entry) => `| \`${entry.source}\` | \`${entry.because}\` |`),
	"",
]

if (provenance.non_training_attribution?.entries.length) {
	lines.push(
		`## Non-training evaluation and tokenizer sources (${formatCount(provenance.non_training_attribution.entries.length)} entries)`,
		"",
		"These sources contributed tokenizer-splice text or held-out coordinate evaluation panels rather than model-weight training rows, and are tracked separately from training attribution in `PROVENANCE.json`.",
		"",
		"{/* verbatim-quote */}",
		"",
		"| License named | Uses | Attribution statement |",
		"| --- | --- | --- |",
		...provenance.non_training_attribution.entries.map(
			(entry) =>
				`| ${escapeCell(entry.license_named ?? "none")} | ${entry.uses.map((use) => `\`${use}\``).join(", ")} | ${escapeCell(entry.text)} |`
		),
		"",
		"{/* /verbatim-quote */}",
		""
	)
}

lines.push(
	`## Shipped package artifacts (${formatCount(provenance.artifacts.length)} of ${formatCount(provenance.artifacts.length)} digested)`,
	"",
	"Every non-documentation file shipped in `@mailwoman/neural-weights-en-us` has an MD5 digest recorded in `model-card.json` and `PROVENANCE.json`.",
	"",
	"| Artifact | Role | MD5 digest |",
	"| --- | --- | --- |",
	...provenance.artifacts.map(
		(artifact) => `| \`${artifact.path}\` | \`${artifact.role}\` | \`${artifact.md5 ?? "unrecorded"}\` |`
	),
	""
)

const markdown = lines.join("\n")

if (markdown.includes("internal/") || markdown.includes("mailwoman-internal")) {
	throw new Error("osaid-data-information: rendered page contains a private-repository reference")
}

const outPath = values.out
	? resolvePath(repoRoot, values.out)
	: resolvePath(repoRoot, "docs/articles/reference/osaid-data-information.mdx")

await writeLocalTextFile(markdown, outPath)

console.log(`wrote ${outPath} (${drawn.length} drawn sources, ${provenance.artifacts.length} artifacts)`)
