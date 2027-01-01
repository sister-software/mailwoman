// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   Reads the artifacts, license and source attribution of each weights package
 *   from its manifest and model card.
 *
 *   A license obligation comes from the package's own SPDX expression.
 *   A provenance obligation comes from an artifact's sources and survives
 *   redistribution under either license branch.
 *   The record keeps the two apart.
 *
 *   The record reports a gap as a gap.
 *   A card without attribution entries yields an empty list, a missing digest reads
 *   `unrecorded`, and an overlay's inherited attribution stays labeled as the base's.
 *
 *   The cross-package pass also finds artifacts whose attribution sits in another package's card.
 */

import { attributionEntries, licenseNamedIn } from "@mailwoman/license/record"
import { readLocalJSONFile } from "@mailwoman/platform-node/fs/readers"
import { pathExists } from "@mailwoman/platform-node/fs/readers/stat"
import { readPackageJSON } from "@mailwoman/platform-node/module/resolve-from"
import type { EffectiveTrainingManifest, RequiredAttribution, TrainingManifest } from "@mailwoman/source-register"
import { type PathBuilderLike, resolvePath } from "path-ts"

import { literalFilesEntries } from "#release-kit/pack/verify-tarball"
import { MODEL_GRAPH_FILE, type ModelGraphRecord, readModelGraph } from "#release-kit/weights/rights/model-graph"

/**
 * The meaning of the `version` field in a package's `model-card.json`.
 *
 * A graph package's card version identifies the trained model.
 * `mwops release verify-metadata` keys its checks on that version.
 *
 * An overlay's card version identifies the overlay's own artifacts.
 * The npm version is a separate field shared by every workspace.
 */
export const VersionSeries = {
	Model: "model",
	Overlay: "overlay",
} as const

/**
 * One value of {@link VersionSeries}.
 */
export type VersionSeries = (typeof VersionSeries)[keyof typeof VersionSeries]

/**
 * The artifact kind determines which sources it derives from.
 *
 * The files in one package have unrelated provenance: `model.onnx` derives from
 * `model.onnx` derives from the training corpus.
 * `tokenizer.model` derives from tokenizer text.
 *
 * A pair index or postcode binary derives from one selected register.
 * {@link roleForArtifact} derives the role from the file path.
 * An unrecognized file maps to `other`.
 */
export const ArtifactRole = {
	ModelGraph: "model-graph",
	Tokenizer: "tokenizer",
	CharacterVocabulary: "character-vocabulary",
	Lexicon: "lexicon",
	PlacetypePairIndex: "placetype-pair-index",
	PostcodePrefixIndex: "postcode-prefix-index",
	PostcodeBinary: "postcode-binary",
	Gazetteer: "gazetteer-fst",
	Calibration: "calibration",
	Other: "other",
} as const

/**
 * One value of {@link ArtifactRole}.
 */
export type ArtifactRole = (typeof ArtifactRole)[keyof typeof ArtifactRole]

/**
 * Returns the role of a declared file name.
 */
export function roleForArtifact(path: string): ArtifactRole {
	const exact: Readonly<Record<string, ArtifactRole>> = {
		"model.onnx": ArtifactRole.ModelGraph,
		"tokenizer.model": ArtifactRole.Tokenizer,
		"char-vocab.json": ArtifactRole.CharacterVocabulary,
	}

	// The prefix index is tested before the postcode binary, because both names open with `postcode-`.
	const byPrefix: ReadonlyArray<readonly [string, ArtifactRole]> = [
		["pair-index-", ArtifactRole.PlacetypePairIndex],
		["postcode-prefix-", ArtifactRole.PostcodePrefixIndex],
		["postcode-", ArtifactRole.PostcodeBinary],
		["fst-", ArtifactRole.Gazetteer],
		["calibration", ArtifactRole.Calibration],
	]

	const named = exact[path]

	if (named) return named

	for (const [prefix, role] of byPrefix) {
		if (path.startsWith(prefix)) return role
	}

	return path.includes("-lexicon-v") ? ArtifactRole.Lexicon : ArtifactRole.Other
}

/**
 * One declared artifact with its role and the digest that the card records for it.
 */
interface ArtifactRecord {
	path: string
	role: ArtifactRole
	md5: string | null
	/**
	 * `recorded` when the card's `files_md5` lists this artifact.
	 * The value is `unrecorded` when that list omits it.
	 */
	digest: "recorded" | "unrecorded"
}

/**
 * The ways a source contributed, as its attribution entry states them.
 *
 * Some entries describe evaluation sets or tokenizer text instead of training rows.
 * One entry may state several uses.
 */
export const SourceUse = {
	Training: "training",
	Tokenizer: "tokenizer",
	Evaluation: "evaluation",
	/**
	 * The entry doesn't say how the source was used.
	 */
	Unstated: "unstated",
} as const

/**
 * One value of {@link SourceUse}.
 */
export type SourceUse = (typeof SourceUse)[keyof typeof SourceUse]

/**
 * Returns the uses that one attribution entry states in its prose, or `unstated` when no pattern matches.
 *
 * It never defaults to `training`, which would claim the model learned from every unrecognized source.
 */
export function usesStatedIn(entry: string): SourceUse[] {
	const uses: SourceUse[] = []
	const text = entry.toLowerCase()

	if (/tokenizer[- ](?:splice|training)/u.test(text)) {
		uses.push(SourceUse.Tokenizer)
	}

	if (/\beval\b|\beval set|evaluation|validation\b/u.test(text)) {
		uses.push(SourceUse.Evaluation)
	}

	if (/training extract|training rows|\btrained on\b|training corpus/u.test(text)) {
		uses.push(SourceUse.Training)
	}

	return uses.length ? uses : [SourceUse.Unstated]
}

/**
 * One attribution entry from a card, with the license and uses it states.
 */
export interface AttributionRecord {
	/**
	 * The verbatim entry.
	 * A paraphrased rights statement is a different statement.
	 */
	text: string
	/**
	 * The license that the entry states in a parenthetical, or `null` when the reader finds none.
	 */
	licenseNamed: string | null
	/**
	 * The uses that the entry states, or `["unstated"]` when it states none.
	 */
	uses: SourceUse[]
}

/**
 * A published copy of training data that its license requires be offered to the recipients
 * of a work produced from it, such as the ODbL's section 4.6 offer of a Derivative Database.
 *
 * The card records it under `training.data_access_offers`.
 */
export interface DataAccessOffer {
	/**
	 * The offered data's license applies to the rows it describes.
	 */
	license: string
	/**
	 * The clause of that license the offer satisfies, such as `ODbL 1.0 section 4.6(a)`.
	 */
	provision: string
	/**
	 * The corpus sources whose rows the offer publishes.
	 */
	sources: string[]
	/**
	 * Where a recipient obtains the data.
	 */
	url: string
	/**
	 * A machine-readable list of the offered files with their row counts and digests.
	 */
	manifestURL: string
	statement: string
}

/**
 * Reads the card's data-access offers.
 *
 * An absent field reads as no recorded offer.
 *
 * @throws When the field is present and an entry lacks a field, so a malformed
 * offer cannot render as no offer.
 */
function readDataAccessOffers(value: unknown, cardPath: string): DataAccessOffer[] {
	if (value == null) return []

	if (!Array.isArray(value)) throw new TypeError(`${cardPath}: training.data_access_offers must be an array`)

	return value.map((entry: Record<string, unknown>, index) => {
		const field = (name: string): string => {
			const text = stringOrNull(entry?.[name])

			if (!text)
				throw new Error(`${cardPath}: training.data_access_offers[${index}].${name} must be a non-empty string`)

			return text
		}

		const sources = entry?.sources

		if (!Array.isArray(sources) || !sources.length || !sources.every((source) => typeof source === "string")) {
			throw new Error(`${cardPath}: training.data_access_offers[${index}].sources must list the offered sources`)
		}

		return {
			license: field("license"),
			provision: field("provision"),
			sources: [...sources],
			url: field("url"),
			manifestURL: field("manifest_url"),
			statement: field("statement"),
		}
	})
}

/**
 * The attribution that an overlay inherits from the package that owns its model graph,
 * repeated so a consumer of the overlay by itself can read it and labeled as the base's
 * because the overlay's own artifacts didn't contribute to that model.
 */
interface InheritedLineage {
	package: string
	packageVersion: string
	modelCardVersion: string | null
	attribution: AttributionRecord[]
	/**
	 * The attributions the base's effective training manifest records as owed, repeated here
	 * because a consumer who installs only the overlay receives rows decoded through that graph.
	 *
	 * This field is empty when the base has no effective training manifest.
	 * The manifest's availability describes the checkout.
	 * The graph's inputs are a separate fact.
	 */
	requiredAttributions: RequiredAttribution[]
	/**
	 * The base's data-access offers, repeated for the same reason as {@linkcode requiredAttributions}.
	 */
	dataAccessOffers: DataAccessOffer[]
	/**
	 * The package names from this package to the graph package, in walk order.
	 */
	chain: string[]
	/**
	 * The reason the walk stopped early, such as a cycle or a base outside the set.
	 * It is `null` when the walk reached a graph package.
	 */
	unresolved: string | null
}

/**
 * An artifact that this package ships whose attribution appears in another package's card.
 */
interface ForeignAttribution {
	artifact: string
	recordedIn: string
	text: string
}

/**
 * The rights record of one weights package.
 */
export interface WeightsRightsRecord {
	workspace: string
	packageName: string
	packageVersion: string
	/**
	 * The SPDX expression that the manifest declares.
	 *
	 * The `package-license` repository check keeps it equal to the root's.
	 */
	license: string
	/**
	 * The card's own version, or `null` when the package ships no card.
	 */
	modelCardVersion: string | null
	versionSeries: VersionSeries
	/**
	 * The package that owns the model graph this package uses, or `null` for a graph package.
	 */
	baseWeights: string | null
	artifacts: ArtifactRecord[]
	/**
	 * The card's attribution entries under either field spelling.
	 * It is empty when the card records none.
	 */
	attribution: AttributionRecord[]
	/**
	 * Attribution entries for evaluation sets, tokenizer text, or other non-training inputs.
	 *
	 * Keeps non-training credit separate from the model-weight training list.
	 */
	nonTrainingAttribution: AttributionRecord[]
	foreignAttribution: ForeignAttribution[]
	/**
	 * The lineage inherited from the base package's model graph, or `null` for a graph package.
	 */
	inherited: InheritedLineage | null
	/**
	 * The corpus version that the card states.
	 *
	 * It doesn't prove which records reached the model, because no frozen per-release corpus manifest exists.
	 */
	corpusVersion: string | null
	/**
	 * The frozen training manifest committed for {@linkcode corpusVersion}, or `null` when absent.
	 */
	frozenTraining: TrainingManifest | null
	/**
	 * The effective training manifest committed for {@linkcode corpusVersion},
	 * or `null` when the repository holds none for it.
	 *
	 * The corpus manifest states what a corpus holds and this states what one config's audited
	 * epoch drew from it, so the rights files report the second rather than the first.
	 * `null` is a statement about the checkout: no such record was committed,
	 * rather than that the epoch drew from no source.
	 */
	effectiveTraining: EffectiveTrainingManifest | null
	/**
	 * The published copies of training data the card records offering, empty when it records none.
	 */
	dataAccessOffers: DataAccessOffer[]
	tokenizerVersion: string | null
	/**
	 * What the package's own model graph can emit, read from the `.onnx` file.
	 *
	 * `null` for a package that ships no graph of its own, such as an overlay that reuses its base's.
	 * The record describes outputs from running the model.
	 *
	 * A white-box extraction attack over the weights requires a separate assessment.
	 */
	modelGraph: ModelGraphRecord | null
}

interface ModelCard {
	version?: unknown
	files_md5?: unknown
	/**
	 * The attribution field spelling that the `cjk` card uses.
	 */
	attribution?: unknown
	training?: {
		/**
		 * The attribution field spelling that the `en-us` card uses.
		 */
		data_attribution?: unknown
		/**
		 * Attribution for evaluation sets or tokenizer inputs that didn't train the model weights.
		 */
		non_training_attribution?: unknown
		data_access_offers?: unknown
		corpus_version?: unknown
		tokenizer_version?: unknown
	}
}

/**
 * The documentation files that a weights package declares.
 *
 * The record excludes them from the artifact list because they contain no data with provenance.
 */
const DOCUMENTATION_FILES: ReadonlySet<string> = new Set([
	"README.md",
	"LICENSE.md",
	"LICENSE",
	"PROVENANCE.json",
	"model-card.json",
])

const LOCALIZED_README_PATTERN = /^README\.[^/]+\.md$/

function isDocumentationFile(path: string): boolean {
	return DOCUMENTATION_FILES.has(path) || LOCALIZED_README_PATTERN.test(path)
}

function stringOrNull(value: unknown): string | null {
	return typeof value === "string" && value ? value : null
}

/**
 * Where a committed effective training manifest lives, relative to the repository root.
 *
 * It sits beside the frozen manifest for the same corpus, under the corpus version plus `.effective.json`.
 */
const EFFECTIVE_MANIFESTS_DIRECTORY = "packages/corpus/data/training-manifests"

async function readFrozenTrainingManifest(
	repoRoot: PathBuilderLike,
	corpusVersion: string | null
): Promise<TrainingManifest | null> {
	if (!corpusVersion) return null

	const path = resolvePath(repoRoot, EFFECTIVE_MANIFESTS_DIRECTORY, `${corpusVersion}.json`)

	if (!(await pathExists(path))) return null

	return readLocalJSONFile<TrainingManifest>(path)
}

/**
 * The effective training manifest for the corpus a card names, or `null` when the repository holds none.
 *
 * A card naming no corpus and a corpus with no committed manifest both answer `null`.
 * The caller records that as a statement about the checkout rather than as
 * an epoch that drew from no source.
 */
async function readEffectiveTrainingManifest(
	repoRoot: PathBuilderLike,
	corpusVersion: string | null
): Promise<EffectiveTrainingManifest | null> {
	if (!corpusVersion) return null

	const path = resolvePath(repoRoot, EFFECTIVE_MANIFESTS_DIRECTORY, `${corpusVersion}.effective.json`)

	if (!(await pathExists(path))) return null

	return readLocalJSONFile<EffectiveTrainingManifest>(path)
}

/**
 * Reads the rights record of one weights workspace.
 *
 * @throws When the manifest is unreadable or lacks `name`, `version` or `license`.
 * An empty record would wrongly report that the package ships no weights.
 */
async function readWeightsRightsRecord(repoRoot: PathBuilderLike, workspace: string): Promise<WeightsRightsRecord> {
	const manifest = await readPackageJSON(resolvePath(repoRoot, workspace, "package.json"))
	const cardPath = resolvePath(repoRoot, workspace, "model-card.json")
	const card = (await pathExists(cardPath)) ? await readLocalJSONFile<ModelCard>(cardPath) : null

	const packageName = stringOrNull(manifest.name)
	const packageVersion = stringOrNull(manifest.version)
	const license = stringOrNull(manifest.license)

	if (!packageName || !packageVersion || !license) {
		throw new Error(`${workspace}/package.json is missing one of "name", "version" or "license"`)
	}

	const baseWeights = stringOrNull(manifest.mailwoman?.baseWeights)
	const digests = (card?.files_md5 ?? {}) as Record<string, unknown>

	const artifacts: ArtifactRecord[] = literalFilesEntries(manifest.files)
		.filter((path) => !isDocumentationFile(path))
		.map((path) => {
			const md5 = stringOrNull(digests[path])

			return { path, role: roleForArtifact(path), md5, digest: md5 ? "recorded" : "unrecorded" }
		})

	const attribution = attributionEntries(card?.training?.data_attribution, card?.attribution)
	const nonTrainingAttribution = attributionEntries(card?.training?.non_training_attribution)
	const corpusVersion = stringOrNull(card?.training?.corpus_version)

	return {
		workspace,
		packageName,
		packageVersion,
		license,
		modelCardVersion: stringOrNull(card?.version),
		versionSeries: baseWeights ? VersionSeries.Overlay : VersionSeries.Model,
		baseWeights,
		artifacts,
		attribution: attribution.map((text) => ({
			text,
			licenseNamed: licenseNamedIn(text),
			uses: usesStatedIn(text),
		})),
		nonTrainingAttribution: nonTrainingAttribution.map((text) => ({
			text,
			licenseNamed: licenseNamedIn(text),
			uses: usesStatedIn(text),
		})),
		foreignAttribution: [],
		// `readWeightsRightsRecords` fills `foreignAttribution` and `inherited` because both depend on the whole set.
		inherited: null,
		corpusVersion,
		frozenTraining: await readFrozenTrainingManifest(repoRoot, corpusVersion),
		effectiveTraining: await readEffectiveTrainingManifest(repoRoot, corpusVersion),
		dataAccessOffers: readDataAccessOffers(card?.training?.data_access_offers, `${workspace}/model-card.json`),
		tokenizerVersion: stringOrNull(card?.training?.tokenizer_version),
		// Read from the file rather than from the card's `num_labels`, because the
		// card is a claim about the graph.
		// The `cjk` graph has 49 labels while `en-us` has 33, so a value copied from
		// one card would misdescribe the other.
		modelGraph: artifacts.some((artifact) => artifact.path === MODEL_GRAPH_FILE)
			? await readModelGraph(resolvePath(repoRoot, workspace, MODEL_GRAPH_FILE), `${workspace}/${MODEL_GRAPH_FILE}`)
			: null,
	}
}

/**
 * Reads the rights record of every listed weights workspace, then fills each record's
 * {@link WeightsRightsRecord.foreignAttribution} and {@link WeightsRightsRecord.inherited}.
 *
 * An artifact's attribution is foreign when its file name appears in another package's attribution entry.
 */
export async function readWeightsRightsRecords(
	repoRoot: PathBuilderLike,
	workspaces: readonly string[]
): Promise<WeightsRightsRecord[]> {
	const records: WeightsRightsRecord[] = []

	for (const workspace of workspaces) {
		records.push(await readWeightsRightsRecord(repoRoot, workspace))
	}

	for (const record of records) {
		for (const artifact of record.artifacts) {
			for (const other of records) {
				if (other.workspace === record.workspace) continue

				for (const entry of other.attribution) {
					if (!entry.text.includes(artifact.path)) continue

					record.foreignAttribution.push({
						artifact: artifact.path,
						recordedIn: other.packageName,
						text: entry.text,
					})
				}
			}
		}
	}

	const byName = new Map(records.map((record) => [record.packageName, record]))

	for (const record of records) {
		record.inherited = resolveInherited(record, byName)
	}

	return records
}

/**
 * Follows `mailwoman.baseWeights` from an overlay to the package that owns the
 * model graph and returns that package's attribution.
 *
 * The walk follows every hop because a base may declare its own base.
 * A cycle or a base outside the set stops it and sets `unresolved`, keeping an
 * unresolved lineage distinct from an empty one.
 */
function resolveInherited(
	record: WeightsRightsRecord,
	byName: ReadonlyMap<string, WeightsRightsRecord>
): InheritedLineage | null {
	if (!record.baseWeights) return null

	const chain: string[] = [record.packageName]
	const seen = new Set<string>([record.packageName])
	let current = record.baseWeights

	for (;;) {
		if (seen.has(current)) {
			return {
				package: current,
				packageVersion: "",
				modelCardVersion: null,
				attribution: [],
				requiredAttributions: [],
				dataAccessOffers: [],
				chain: [...chain, current],
				unresolved: `the base chain returns to ${current}, so no package in it owns a model graph`,
			}
		}

		const base = byName.get(current)

		if (!base) {
			return {
				package: current,
				packageVersion: "",
				modelCardVersion: null,
				attribution: [],
				requiredAttributions: [],
				dataAccessOffers: [],
				chain: [...chain, current],
				unresolved: `${current} is not among the packages read, so its lineage could not be resolved here`,
			}
		}

		seen.add(current)
		chain.push(current)

		if (!base.baseWeights) {
			return {
				package: base.packageName,
				packageVersion: base.packageVersion,
				modelCardVersion: base.modelCardVersion,
				attribution: base.attribution,
				requiredAttributions: base.effectiveTraining?.requiredAttributions ?? [],
				dataAccessOffers: base.dataAccessOffers,
				chain,
				unresolved: null,
			}
		}

		current = base.baseWeights
	}
}
