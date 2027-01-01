// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Native CLI command `mailwoman release hub` for synchronizing public Hugging Face
 * model repositories and pruning superseded directories from the Hugging Face staging bucket.
 */

import { allKeyed } from "@mailwoman/core/async/promises"

import { type CommandComponent, type CommandSpec, CommandTaskResult, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "hub",
	description: "Sync a model release to a public Hugging Face Hub repository or prune the staging bucket.",
	positionals: [{ name: "version", required: false, description: "Release version, e.g. v12.0.0" }],
	options: {
		locale: { type: "string", description: "Locale or family name, e.g. en-us or cjk" },
		repo: { type: "string", description: "Override target Hub repository ID (e.g. sister-software/mailwoman-en-us)" },
		model: { type: "string", description: "ONNX classifier path" },
		"model-card": { type: "string", description: "Model-card JSON path" },
		readme: { type: "string", description: "Hugging Face model-card README.md path" },
		license: { type: "string", description: "License text path uploaded as LICENSE" },
		provenance: { type: "string", description: "PROVENANCE.json path" },
		tokenizer: { type: "string", description: "SentencePiece tokenizer path (optional for byte-stem)" },
		"char-vocab": { type: "string", description: "Sealed character vocabulary path for char-encoder models" },
		"crf-transitions": { type: "string", description: "Linear-chain CRF transitions JSON path" },
		"semi-crf-transitions": { type: "string", description: "Semi-Markov CRF transitions JSON path" },
		"grammar-families": { type: "string", description: "Grammar families JSON path" },
		"gazetteer-lexicon": { type: "string", description: "Gazetteer anchor lexicon JSON path" },
		"country-lexicon": { type: "string", description: "Country-surface lexicon JSON path" },
		"street-type-lexicon": { type: "string", description: "Street-type lexicon JSON path" },
		"locality-surface-lexicon": { type: "string", description: "Locality-surface lexicon JSON path" },
		"packed-model": {
			type: "string",
			description: "Pre-packed model.mwn1 path (auto-derived from --model for byte-stem releases)",
		},
		fst: { type: "string", description: "Full FST gazetteer path used to derive slim FST when --slim-fst is omitted" },
		"slim-fst": { type: "string", description: "Pre-built slim v7 decoder FST path" },
		"street-morphology-fst": { type: "string", description: "Street-morphology FST path (fst-street-morphology.bin)" },
		"locality-surface-lexicon-bin": {
			type: "string",
			description: "Pre-built GLX1 binary locality lexicon path (auto-derived from --locality-surface-lexicon)",
		},
		"postcode-gb-sectors": {
			type: "string",
			description: "Pre-built compact GB sector postcode binary path (auto-derived from postcode-gb.bin)",
		},
		"releases-manifest": { type: "string", description: "Hub releases.json manifest path" },
		postcodes: { type: "string", description: "Comma-separated postcode binaries" },
		"postcode-prefixes": { type: "string", description: "Comma-separated PFX1 postcode-prefix indexes" },
		"pair-indexes": { type: "string", description: "Comma-separated PIX1 placetype-pair indexes" },
		"commit-message": { type: "string", description: "Commit message for the Hub upload" },
		tag: { type: "string", description: "Git tag to create on the Hub repo (defaults to version)" },
		"create-tag": {
			type: "boolean",
			default: true,
			description: "Create a git tag on the Hub repo after upload",
		},
		"delete-missing": {
			type: "boolean",
			default: true,
			description: "Remove Hub files absent from the staged upload",
		},
		"prune-bucket": {
			type: "boolean",
			default: false,
			description: "Plan or execute retention pruning on hf://buckets/sister-software/mailwoman",
		},
		"prune-legacy": {
			type: "boolean",
			default: false,
			description: "Include May 2026 top-level bucket directories and files when pruning",
		},
		pin: {
			type: "string",
			description: "Comma-separated <locale>/<version> pins excluded from bucket pruning",
		},
		"dry-run": {
			type: "boolean",
			default: false,
			description: "Preview the planned upload or bucket deletions without writing remote state",
		},
	},
} as const satisfies CommandSpec

const ReleaseHFHub: CommandComponent<typeof spec> = ({ options, args }) => {
	const state = useCommandTask(async () => {
		const { argsMod, hubMod } = await allKeyed({
			argsMod: import("@mailwoman/platform-node/scripting/arguments"),
			hubMod: import("#tools/release-tools/publish/hub"),
		})

		const { extractDelimited } = argsMod
		const { pruneHFBucket, publishModelToHFHub } = hubMod

		if (options.pruneBucket) {
			const plan = await pruneHFBucket({
				pin: extractDelimited(options.pin ?? null),
				pruneLegacy: options.pruneLegacy ?? false,
				dryRun: options.dryRun ?? false,
			})

			return `bucket retention (${options.dryRun ? "dry-run" : "applied"}): keep ${plan.keep.length}, delete ${plan.deleteDirs.length} dirs and ${plan.deleteFiles.length} files`
		}

		const version = args[0]

		if (!version) {
			throw new Error("version argument required (e.g. mailwoman release hub v12.0.0 --locale en-us …)")
		}

		if (!options.locale || !options.model || !options.modelCard || !options.readme) {
			throw new Error("--locale, --model, --model-card, and --readme are required for Hub model upload")
		}

		const plan = await publishModelToHFHub({
			version,
			locale: options.locale,
			repoID: options.repo,
			model: options.model,
			modelCard: options.modelCard,
			readme: options.readme,
			license: options.license,
			provenance: options.provenance,
			tokenizer: options.tokenizer,
			charVocab: options.charVocab,
			crfTransitions: options.crfTransitions,
			semiCRFTransitions: options.semiCrfTransitions,
			grammarFamilies: options.grammarFamilies,
			gazetteerLexicon: options.gazetteerLexicon,
			countryLexicon: options.countryLexicon,
			streetTypeLexicon: options.streetTypeLexicon,
			localitySurfaceLexicon: options.localitySurfaceLexicon,
			packedModel: options.packedModel,
			fst: options.fst,
			slimFST: options.slimFst,
			streetMorphologyFST: options.streetMorphologyFst,
			localitySurfaceLexiconBin: options.localitySurfaceLexiconBin,
			postcodeGBSectors: options.postcodeGbSectors,
			releasesManifest: options.releasesManifest,
			postcodes: options.postcodes,
			postcodePrefixes: options.postcodePrefixes,
			pairIndexes: options.pairIndexes,
			commitMessage: options.commitMessage,
			tag: options.createTag === false ? false : options.tag,
			deleteMissing: options.deleteMissing,
			dryRun: options.dryRun,
		})

		return `synced ${plan.files.length} files to ${plan.repoID} (${plan.version})`
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	return null
}

export default ReleaseHFHub
