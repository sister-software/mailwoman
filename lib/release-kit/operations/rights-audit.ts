// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { OperationEffect } from "@mailwoman/platform-node/scripting"
import { z } from "zod"

import { defineOperation } from "#release-kit/operation"

const trainingRightsViolation = z.object({
	package: z.string(),
	corpusVersion: z.string(),
	source: z.string(),
	registerSources: z.array(z.string()),
})

const trainingRightsAudit = z.object({
	violations: z.array(trainingRightsViolation),
	unrecorded: z.array(trainingRightsViolation),
	stale: z.array(trainingRightsViolation),
	unread: z.array(z.string()),
})

const modelReleaseOperations = z.object({ package: z.string(), operations: z.array(z.string()) })

const modelReleaseGap = z.object({
	package: z.string(),
	corpusVersion: z.string(),
	registerSource: z.string().nullable(),
	licenseID: z.string().nullable(),
	state: z.string().nullable(),
	missing: z.array(z.string()),
	because: z.string(),
	sources: z.array(z.string()),
})

const modelReleaseAudit = z.object({
	operations: z.array(modelReleaseOperations),
	gaps: z.array(modelReleaseGap),
	unread: z.array(z.string()),
})

const registerAudit = z.object({
	sources: z.number(),
	eligible: z.number(),
	refusals: z.array(z.object({ because: z.string(), sources: z.number() })),
})

const packageAudit = z.object({
	package: z.string(),
	version: z.string(),
	license: z.string(),
	versionSeries: z.string(),
	modelCardVersion: z.string().nullable(),
	artifacts: z.number(),
	digestsRecorded: z.number(),
	attributionEntries: z.number(),
	entriesNamingNoLicense: z.number(),
	entriesNotTraining: z.number(),
	entriesStatingNoUse: z.number(),
	foreignAttribution: z.number(),
	lineage: z.array(z.string()),
	lineageUnresolved: z.string().nullable(),
	shipsRightsFiles: z.boolean(),
	openQuestions: z.number(),
})

const trainingAudit = z.object({
	package: z.string(),
	corpusNamed: z.string().nullable(),
	manifest: z
		.object({
			corpusVersion: z.string(),
			profile: z.string(),
			sources: z.number(),
			totalRows: z.number(),
			problems: z.array(z.string()),
		})
		.nullable(),
	unresolved: z.string().nullable(),
})

const openStreetMapAncestry = z.object({
	package: z.string(),
	ownSources: z.array(z.string()),
	inheritedFrom: z.string().nullable(),
	inheritedEvidence: z.string().nullable(),
	declaresAttribution: z.boolean(),
	readmeCarriesNotice: z.boolean().nullable(),
})

/**
 * `release.rights-audit` — reads and makes no change.
 *
 * An empty `unresolved` list means this pass could read every item it examined.
 * Whether any artifact is cleared for use is a separate question.
 *
 * @throws After printing the report, when a package's model card records a corpus
 * and the repository holds no frozen training manifest for it.
 * The release workflow runs this operation, so that package stops the release
 * until the record is committed.
 * It also throws when a package whose model descends from OpenStreetMap data,
 * through its own effective training manifest or its `mailwoman.baseWeights` chain,
 * lacks the OpenStreetMap entry in its card's attribution or the statement in its README.
 */
export const rightsAudit = defineOperation({
	id: "release.rights-audit",
	description:
		"Read the source register, every published weights package's provenance record, and any frozen training manifest, and report what the chain from a source's terms to a published tarball establishes and what it leaves open. Fails when a model card records a corpus that has no frozen training manifest, or when a package with OpenStreetMap ancestry lacks the OpenStreetMap notice in its card or README, or when a graph package's effective training manifest holds a source lacking a transform and train permission that known-training-rights-violations.json does not record, or that file records a violation no longer measured, or when a register row behind a published model's training corpus does not permit distribute-model for commercial-use, and for sale when the package is commercially sold.",
	effect: OperationEffect.Read,
	options: {},
	inputSchema: z.object({}).strict(),
	outputSchema: z.object({
		register: registerAudit,
		trainingRights: trainingRightsAudit,
		modelRelease: modelReleaseAudit,
		packages: z.array(packageAudit),
		training: z.array(trainingAudit),
		openStreetMap: z.array(openStreetMapAncestry),
		established: z.array(z.string()),
		unresolved: z.array(z.string()),
	}),
	run: async (_input, context) => {
		const {
			auditRights,
			KNOWN_TRAINING_RIGHTS_VIOLATIONS,
			modelReleaseRefusals,
			packagesMissingOpenStreetMapAttribution,
			packagesWithoutFrozenManifest,
			renderRightsAudit,
			trainingRightsRefusals,
		} = await import("#release-kit/release/rights-audit")

		const audit = await auditRights(context.repoRoot)

		for (const line of renderRightsAudit(audit)) {
			context.log(line)
		}

		const missing = packagesWithoutFrozenManifest(audit)
		const failures: string[] = []

		if (missing.length) {
			failures.push(
				`${missing.length} package(s) record a training corpus that has no frozen training manifest under ` +
					`packages/corpus/data/training-manifests/, so which records trained the model is unrecorded: ` +
					`${missing.join(", ")}. Write the record with freeze-overlay-manifest.run.ts or commit the build's ` +
					`TRAINING_SOURCES.json under the corpus version the card records.`
			)
		}

		const rights = trainingRightsRefusals(audit)

		if (rights.length) {
			failures.push(
				`${rights.length} training-rights finding(s) differ from ${KNOWN_TRAINING_RIGHTS_VIOLATIONS}. A published ` +
					"model may train on a source lacking a transform and train permission only while the list records it " +
					`with its reason and issue:\n  ${rights.join("\n  ")}`
			)
		}

		const modelRelease = modelReleaseRefusals(audit)

		if (modelRelease.length) {
			failures.push(
				`${modelRelease.length} register row(s) behind a published model do not permit what releasing it performs: ` +
					"distribute-model for commercial-use, and for sale when its license offers it under LicenseRef-Commercial. " +
					`Record a decision permitting each, or retrain without the row:\n  ${modelRelease.join("\n  ")}`
			)
		}

		const unattributed = packagesMissingOpenStreetMapAttribution(audit)

		if (unattributed.length) {
			failures.push(
				`${unattributed.length} OpenStreetMap notice(s) are missing from packages whose model descends from ` +
					`OpenStreetMap data. Add the OpenStreetMap entry naming ODbL to the card's attribution and the ` +
					`statement to the README, then run write-rights-files: ${unattributed.join(" ")}`
			)
		}

		if (failures.length) {
			throw new Error(failures.join("\n"))
		}

		return audit
	},
})
