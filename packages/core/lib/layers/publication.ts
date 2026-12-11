// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Whether a layer may cross the boundary from built to published.
 *
 *   `LayerTier` already states the answer. `shipped` is defined as a permissive-license artifact this
 *   project publishes. `build-local` means the sources impose share-alike, data-residency,
 *   confidentiality, or deletion-on-termination obligations. The builder ships the build tool. The
 *   user builds the data. `private` means the user's own data. A source carrying
 *   `third_party_software_restriction` cannot be built or loaded in any tier without explicit
 *   written authorization from the upstream licensor. Every reader consulted the field for a purpose
 *   beyond publication. One result was `candidate.db` shipping as a bundle while its own manifest
 *   recorded `tier = build-local` and
 *   `license = ODbL-1.0 AND CDLA-Permissive-2.0 AND CC-BY-4.0`.
 *
 *   The tier is the assertion and the license expression is the evidence for it, so this reads both and
 *   reports every way they disagree with publishing. A layer whose tier permits publication while its
 *   license requires share-alike, data-residency, confidentiality, deletion-on-termination, or
 *   third-party-software-restriction is as much a finding as a `build-local` layer in a
 *   bundle: one of the two fields is wrong and the artifact cannot say which.
 *
 *   This takes manifests a caller has already read, so it holds no opinion about where they came from
 *   and needs no database to exercise. The caller reading them decides what to do with a refusal.
 */

import { LicenseObligation, summarizeLicense } from "@mailwoman/license/obligations"
import {
	carriesConfidentiality,
	carriesDataResidency,
	carriesDeletionOnTermination,
	carriesShareAlike,
	carriesThirdPartySoftwareRestriction,
	LicenseResolution,
	readLicenseRecord,
} from "@mailwoman/license/record"

import { LayerTier } from "#layers/schema"
import { stringifyJSON } from "#values/json"

/**
 * Throws when a manifest's tier contradicts what its license expression establishes.
 *
 * `shipped` requires a resolved expression carrying none of share-alike, data-residency,
 * confidentiality, deletion-on-termination, or third-party-software-restriction.
 * `build-local` is the tier for a source that cannot be published.
 *
 * It refuses a resolved expression carrying none of share-alike, data-residency,
 * confidentiality, or deletion-on-termination.
 *
 * An unresolved expression is accepted at `build-local`, because unknown obligations
 * are a reason to withhold publication.
 * A license carrying `third_party_software_restriction` is refused at every tier
 * (`shipped`, `build-local`, and `private`), because the upstream contract prohibits
 * processing the dataset in third-party software without explicit written authorization.
 * `private` makes no other claim about the license.
 *
 * @param subject The tier and license expression about to be stamped.
 * @param context The build the error message identifies.
 * @param detail Appended to the message where the caller knows why the license reads as it does.
 * @throws When the tier and the license disagree.
 */
export function assertTierMatchesLicense(
	subject: { tier: string; license: string },
	context: string,
	detail?: string
): void {
	const record = readLicenseRecord(subject.license)
	const suffix = detail ? ` ${detail}` : ""

	if (subject.tier === LayerTier.Shipped) {
		if (record.resolution === LicenseResolution.Unresolved) {
			throw new Error(
				`${context}: tier "shipped" was asked for while the license reads ${stringifyJSON(subject.license)}, ` +
					`whose obligations are not recorded. An unrecognized license carries unknown obligations rather than none.${suffix}`
			)
		}

		const blocking = [
			carriesShareAlike(record) ? "share-alike" : null,
			carriesDataResidency(record) ? "data-residency" : null,
			carriesConfidentiality(record) ? "confidentiality" : null,
			carriesDeletionOnTermination(record) ? "deletion-on-termination" : null,
			carriesThirdPartySoftwareRestriction(record) ? "third-party-software-restriction" : null,
		].filter((label): label is string => label !== null)

		if (blocking.length) {
			throw new Error(
				`${context}: license ${subject.license} carries ${blocking.join(", ")}, so the layer cannot be tier "shipped".${suffix}`
			)
		}

		return
	}

	if (carriesThirdPartySoftwareRestriction(record)) {
		const deletionClause = carriesDeletionOnTermination(record) ? " and deletion-on-termination" : ""

		throw new Error(
			`${context}: license ${subject.license} carries third-party-software-restriction${deletionClause}, ` +
				`which prohibits loading or processing the dataset in third-party software without explicit ` +
				`written authorization from the upstream licensor, so the layer cannot be tier ${stringifyJSON(subject.tier)}.${suffix}`
		)
	}

	if (
		subject.tier === LayerTier.BuildLocal &&
		record.resolution === LicenseResolution.Resolved &&
		!carriesShareAlike(record) &&
		!carriesDataResidency(record) &&
		!carriesConfidentiality(record) &&
		!carriesDeletionOnTermination(record)
	) {
		throw new Error(
			`${context}: tier "build-local" was asked for while license ${subject.license} carries no share-alike, ` +
				`data-residency, confidentiality, or deletion-on-termination obligation. The tier is reserved for a source that cannot be published, and this one can be.${suffix}`
		)
	}
}

/**
 * One reason a layer may not be published, identified by the field that records it.
 */
export interface PublicationRefusal {
	/**
	 * The layer's name as its manifest records it.
	 */
	layer: string
	/**
	 * What the caller was about to publish it as, for a message a reader can act on.
	 */
	publishedAs: string
	/**
	 * The manifest field this refusal rests on.
	 */
	field: "tier" | "license"
	reason: string
}

/**
 * The manifest fields a publication decision reads.
 *
 * A subset of `LayerManifest` rather than the whole of it, so a caller holding
 * a partial read can still ask the question.
 */
export interface PublicationSubject {
	name: string
	tier: string
	license: string
	/**
	 * What the caller publishes this layer as, such as a bundle name or a remote path.
	 */
	publishedAs: string
}

/**
 * Every reason the given layers may not be published, in the order they were given.
 *
 * An empty array means each layer's tier permits publication and no license expression contradicts it.
 * The array doesn't state whether anyone verified the expression against the upstream terms.
 *
 * Code in this repository cannot decide whether those terms support the expression.
 */
export function refusalsForPublication(subjects: readonly PublicationSubject[]): PublicationRefusal[] {
	const refusals: PublicationRefusal[] = []

	for (const subject of subjects) {
		const summary = summarizeLicense(subject.license)

		if (subject.tier !== LayerTier.Shipped) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "tier",
				reason:
					`tier is ${subject.tier || "absent"}, and only ${LayerTier.Shipped} permits publication. ` +
					`${LayerTier.BuildLocal} means the builder ships and the user builds, which is what a ` +
					`share-alike, data-residency, confidentiality, or deletion-on-termination source requires.`,
			})

			if (summary.obligations.includes(LicenseObligation.ThirdPartySoftwareRestriction)) {
				const deletionClause = summary.obligations.includes(LicenseObligation.DeletionOnTermination)
					? " and deletion-on-termination"
					: ""

				refusals.push({
					layer: subject.name,
					publishedAs: subject.publishedAs,
					field: "license",
					reason:
						`license ${subject.license} carries third-party-software-restriction${deletionClause}, ` +
						`which prohibits loading or processing the dataset in third-party software without explicit ` +
						`written authorization from the upstream licensor, even at tier ${subject.tier || "absent"}.`,
				})
			}

			continue
		}

		if (summary.obligations.includes(LicenseObligation.ShareAlike)) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`tier is ${LayerTier.Shipped} while license ${subject.license} carries share-alike. ` +
					`One of the two fields is wrong and the manifest cannot say which.`,
			})
		}

		if (summary.obligations.includes(LicenseObligation.DataResidency)) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`tier is ${LayerTier.Shipped} while license ${subject.license} carries data-residency. ` +
					`One of the two fields is wrong and the manifest cannot say which.`,
			})
		}

		if (summary.obligations.includes(LicenseObligation.Confidentiality)) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`tier is ${LayerTier.Shipped} while license ${subject.license} carries confidentiality. ` +
					`One of the two fields is wrong and the manifest cannot say which.`,
			})
		}

		if (summary.obligations.includes(LicenseObligation.DeletionOnTermination)) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`tier is ${LayerTier.Shipped} while license ${subject.license} carries deletion-on-termination. ` +
					`One of the two fields is wrong and the manifest cannot say which.`,
			})
		}

		if (summary.obligations.includes(LicenseObligation.ThirdPartySoftwareRestriction)) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`tier is ${LayerTier.Shipped} while license ${subject.license} carries third-party-software-restriction. ` +
					`One of the two fields is wrong and the manifest cannot say which.`,
			})
		}

		if (summary.unrecognized.length) {
			refusals.push({
				layer: subject.name,
				publishedAs: subject.publishedAs,
				field: "license",
				reason:
					`license ${subject.license} holds ${summary.unrecognized.length} identifier(s) with no ` +
					`recorded obligations: ${summary.unrecognized.join(", ")}. An unrecognized identifier carries ` +
					`unknown obligations rather than none, so publication cannot rest on it.`,
			})
		}
	}

	return refusals
}

/**
 * Throws when any layer may not be published, naming every reason rather than the first.
 *
 * @throws When {@link refusalsForPublication} returns any refusal.
 */
export function assertPublishable(subjects: readonly PublicationSubject[]): void {
	const refusals = refusalsForPublication(subjects)

	if (!refusals.length) return

	const lines = refusals.map(
		(refusal) => `  ${refusal.publishedAs} (layer ${refusal.layer}, ${refusal.field}): ${refusal.reason}`
	)

	throw new Error(`${refusals.length} layer(s) may not be published:\n${lines.join("\n")}`)
}
