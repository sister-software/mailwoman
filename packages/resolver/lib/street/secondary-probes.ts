// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Secondary address-point recovery probes executed after primary `(street, house_number)` misses.
 */

import type { AddressPointLookup, AddressPositionPreference, WorkBudgetTracker } from "@mailwoman/core/resolver"
import type { TranscriptionCandidate } from "@mailwoman/evidence"
import type { AddressNode } from "@mailwoman/sdk/wire/geocode"

import { stripCommaSecondaryUnit } from "#street/centroid-scope"
import { probeAdjacentStreetTail, probeTrimmedStreetTailLocality } from "#street/locality-recovery"
import type { StreetNumberPair } from "#street/pairs"
import { hasKatakana, proposeNarrowedTranscriptions } from "#transcription"

export interface AddressPointLookupPair {
	target: AddressNode
	surface: string
	numberSurface: string
	houseNumber: AddressNode
	streetPair: StreetNumberPair | null
}

export interface SecondaryAddressPointContext {
	directionalUnit: AddressNode | undefined
	localityNode: AddressNode | null
	unit: string | undefined
	postcode: string | undefined
	locality: string | undefined
	localities: readonly string[]
	placeIDs: readonly number[]
	near: { lat: number; lon: number } | null
	effectiveRegion: string | null
	effectiveSubregion: string | null
	queryPositionOpts: {
		positionPreference?: AddressPositionPreference
		includePositions?: boolean
		includeRecord?: boolean
		budget?: WorkBudgetTracker
	}
}

export interface SecondaryAddressPointMatch {
	pair: AddressPointLookupPair
	hit: NonNullable<Awaited<ReturnType<AddressPointLookup["find"]>>>
	transcription?: TranscriptionCandidate
}

async function probeCommaSecondaryUnitPairs(
	lookup: AddressPointLookup,
	lookupPairs: readonly AddressPointLookupPair[],
	scope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number">,
	admitFallbackPass: () => boolean
): Promise<SecondaryAddressPointMatch | null> {
	for (const pair of lookupPairs) {
		if (scope.budget?.isSpent()) return null

		const strippedStreet = stripCommaSecondaryUnit(pair.surface)
		const strippedNumber = stripCommaSecondaryUnit(pair.numberSurface)

		if (!strippedStreet && !strippedNumber) continue

		if (!admitFallbackPass()) return null

		const cleanedUnit = scope.unit ?? strippedNumber?.unit ?? strippedStreet?.unit

		const hit = await lookup.find({
			...scope,
			street: strippedStreet?.base ?? pair.surface,
			number: strippedNumber?.base ?? pair.numberSurface,
			...(cleanedUnit ? { unit: cleanedUnit } : {}),
			fallbackPassOwned: true,
		})

		if (hit) return { pair, hit }
	}

	return null
}

async function probeKatakanaTranscriptionPairs(
	lookup: AddressPointLookup,
	lookupPairs: readonly AddressPointLookupPair[],
	scope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number">,
	localityNode: AddressNode | null,
	postcode: string | undefined,
	locality: string | undefined,
	admitFallbackPass: () => boolean
): Promise<SecondaryAddressPointMatch | null> {
	if (!lookup.listStreets || (!postcode && !locality)) return null

	if (!lookupPairs.some((pair) => hasKatakana(pair.surface))) return null

	const searchedWithin = postcode
		? `postcode:${postcode}`
		: localityNode?.placeID
			? `locality:${localityNode.placeID}`
			: `locality:${locality}`

	const areaNames = await lookup.listStreets({
		...(postcode ? { postcode } : {}),
		...(locality ? { locality } : {}),
	})

	if (!areaNames.length) return null

	for (const pair of lookupPairs) {
		if (!hasKatakana(pair.surface)) continue

		const proposals = proposeNarrowedTranscriptions({
			original: pair.surface,
			script: "Kana",
			targetScript: "Latn",
			searchedWithin,
			areaNames,
		})

		for (const proposed of proposals) {
			if (scope.budget?.isSpent()) return null

			if (!admitFallbackPass()) return null

			const candidate = await lookup.find({
				...scope,
				street: proposed.candidate,
				number: pair.numberSurface,
				locality: locality ?? null,
				fallbackPassOwned: true,
			})

			if (candidate) return { pair, hit: candidate, transcription: proposed }
		}
	}

	return null
}

/**
 * Runs comma-unit stripping, adjacent street-tail probing, trimmed locality-tail probing,
 * and narrowed Katakana transcription while honoring any active {@link WorkBudgetTracker}.
 *
 * Admits at most one fallback pass on `budget` lazily on the first applicable secondary probe
 * and shares that ownership across all nested `lookup.find()` calls.
 */
export async function probeSecondaryAddressPointPairs(
	roots: AddressNode[],
	lookup: AddressPointLookup,
	lookupPairs: readonly AddressPointLookupPair[],
	baseScope: Omit<Parameters<AddressPointLookup["find"]>[0], "street" | "number">,
	ctx: SecondaryAddressPointContext
): Promise<SecondaryAddressPointMatch | null> {
	const budget = ctx.queryPositionOpts.budget

	if (budget?.isSpent()) return null

	let fallbackAdmitted = false

	const admitFallbackPass = (): boolean => {
		if (fallbackAdmitted) return true

		if (budget && !budget.allowFallbackPass()) return false

		fallbackAdmitted = true

		return true
	}

	const cleaned = await probeCommaSecondaryUnitPairs(lookup, lookupPairs, baseScope, admitFallbackPass)

	if (cleaned) return cleaned

	for (const pair of lookupPairs) {
		if (budget?.isSpent()) return null

		const candidate = await probeAdjacentStreetTail(roots, lookup, pair, {
			directionalUnit: ctx.directionalUnit,
			unit: ctx.unit,
			postcode: ctx.postcode,
			locality: ctx.locality,
			localities: ctx.localities,
			placeIDs: ctx.placeIDs,
			near: ctx.near,
			region: ctx.effectiveRegion,
			subregion: ctx.effectiveSubregion ?? undefined,
			...ctx.queryPositionOpts,
			fallbackPassOwned: true,
			admitFallbackPass,
		})

		if (candidate) return { pair, hit: candidate }
	}

	if (ctx.postcode && !ctx.localityNode?.placeID) {
		for (const pair of lookupPairs) {
			if (budget?.isSpent()) return null

			const candidate = await probeTrimmedStreetTailLocality(lookup, pair, {
				unit: ctx.unit,
				postcode: ctx.postcode,
				region: ctx.effectiveRegion,
				subregion: ctx.effectiveSubregion ?? undefined,
				...ctx.queryPositionOpts,
				fallbackPassOwned: true,
				admitFallbackPass,
			})

			if (candidate) return { pair, hit: candidate }
		}
	}

	if (budget?.isSpent()) return null

	return probeKatakanaTranscriptionPairs(
		lookup,
		lookupPairs,
		baseScope,
		ctx.localityNode,
		ctx.postcode,
		ctx.locality,
		admitFallbackPass
	)
}
