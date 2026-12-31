// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { type CommandComponent, type CommandSpec, CommandTaskResult, useCommandTask } from "#cli-kit"

/**
 * Native command-line interface consumed by the filesystem command router.
 */
export const spec = {
	name: "hf",
	description: "Stage a model release on Hugging Face.",
	positionals: [{ name: "version", required: true, description: "Release version, e.g. v5.9.0" }],
	options: {
		locale: { type: "string", description: "Locale bucket, e.g. en-us" },
		label: { type: "string", description: "Human-readable release label" },
		description: { type: "string", description: "Release description" },
		model: { type: "string", description: "Candidate int8 ONNX classifier path" },
		tokenizer: { type: "string", description: "SentencePiece tokenizer path" },
		"char-vocab": {
			type: "string",
			description: "Sealed character vocabulary path — stages a character-path family (no tokenizer)",
		},
		"model-card": { type: "string", description: "Model-card JSON path" },
		fst: { type: "string", description: "FST gazetteer path" },
		"model-size": { type: "string", description: "Override the displayed model size" },
		steps: { type: "number", description: "Training steps recorded in releases.json" },
		postcodes: { type: "string", description: "Comma-separated postcode binaries" },
		"postcode-prefixes": { type: "string", description: "Comma-separated PFX1 postcode-prefix indexes" },
		"postcode-centroids": {
			type: "string",
			description: "Comma-separated postcode binaries read by the browser's postcode-only fallback alone",
		},
		"pair-indexes": { type: "string", description: "Comma-separated placetype-pair-index binaries" },
		fsts: { type: "string", description: "Comma-separated per-locale FST gazetteers" },
		"gazetteer-lexicon": { type: "string", description: "Gazetteer anchor lexicon JSON" },
		"country-lexicon": { type: "string", description: "Country-surface lexicon JSON" },
		"street-type-lexicon": { type: "string", description: "Street-type evidence lexicon JSON" },
		"locality-surface-lexicon": { type: "string", description: "Locality-surface evidence lexicon JSON" },
		"packed-model": {
			type: "string",
			description: "Pre-packed model.mwn1 override (auto-derived from --model for byte-stem releases)",
		},
		"slim-fst": {
			type: "string",
			description: "Pre-built slim v7 decoder FST override (auto-derived from --fst when omitted)",
		},
		"locality-surface-lexicon-bin": {
			type: "string",
			description: "Pre-built GLX1 binary locality lexicon override (auto-derived from --locality-surface-lexicon)",
		},
		"postcode-gb-sectors": {
			type: "string",
			description: "Pre-built GB sector postcode table override (auto-derived from postcode-gb.bin in --postcodes)",
		},
		"crf-transitions": { type: "string", description: "Linear-chain CRF transitions JSON" },
		"semi-crf-transitions": { type: "string", description: "Semi-Markov CRF transitions JSON" },
		"grammar-families": { type: "string", description: "Grammar families JSON" },
		polygons: { type: "string", description: "Crisp-polygon DB" },
		fisher: { type: "string", description: "Comma-separated Fisher consolidation artifacts" },
		"split-embeddings": {
			type: "string",
			description: "split-embeddings output directory (encoder.onnx, embeddings-hot.bin, embeddings.rows)",
		},
		"set-default": { type: "boolean", default: false, description: "Set releases.json defaultVersion" },
		"sync-hub": {
			type: "boolean",
			default: false,
			description: "Also publish staged artifacts and card to the public Hugging Face Hub model repository",
		},
		"hub-repo": { type: "string", description: "Override target Hugging Face Hub model repository ID" },
		"hub-readme": { type: "string", description: "Hugging Face model card README.md path for --sync-hub" },
		"hub-license": { type: "string", description: "License text path uploaded as LICENSE for --sync-hub" },
		"hub-provenance": { type: "string", description: "PROVENANCE.json path for --sync-hub" },
		"hub-tag": { type: "string", description: "Git tag created on the Hub model repository for --sync-hub" },
		"wof-hot": { type: "string", description: "Retired compatibility option; accepted and ignored" },
	},
} as const satisfies CommandSpec

const ReleaseHF: CommandComponent<typeof spec> = ({ options, args }) => {
	const state = useCommandTask(async () => {
		const { publishReleaseToHF } = await import("#tools/release-tools/publish/hf")

		return publishReleaseToHF({
			...options,
			slimFST: options.slimFst,
			postcodeGBSectors: options.postcodeGbSectors,
			semiCRFTransitions: options.semiCrfTransitions,
			version: args[0],
		})
	})

	if (state.status !== "done") return <CommandTaskResult state={state} />

	return null
}

export default ReleaseHF
