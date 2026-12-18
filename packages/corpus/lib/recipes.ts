// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The recipe registry.
 *
 *   A recipe derives rows from attested data; `recipes/sources.ts` records which operation each
 *   one performs, and only the `invented-*` recipes compose a row with no real record behind it.
 *   Each recipe ({@link CorpusRecipe}) is what one root-level build script used to be.
 *   the `mailwoman corpus recipe <recipe>` command dispatches to them.
 *   A new recipe is a new entry here rather than a new script.
 */

import { cnOrganizationalUnitsRecipe } from "#cn/recipes/organizational-units"
import { czPcFirstPrepositionRecipe } from "#cz/recipes/pcfirst-preposition"
import { germanRecipe } from "#de/recipes/locale"
import { frAdminSplitRecipe } from "#fr/recipes/admin-split"
import { frBareStreetRecipe } from "#fr/recipes/bare-street"
import { frFragmentRecipe } from "#fr/recipes/fragment"
import { frLieuditRecipe } from "#fr/recipes/lieudit"
import { frOrderRecipe } from "#fr/recipes/order"
import { localeRecipe } from "#international/recipes/locale"
import { nlPostcodeRecipe } from "#nl/recipes/postcode"
import { noFragmentRecipe } from "#no/recipes/fragment"
import { noStreetRecipe } from "#no/recipes/street"
import { noStreetLedRecipe } from "#no/recipes/street/led"
import { anchorAbsorptionRecipe } from "#recipes/anchor-absorption"
import { bareCountryRecipe } from "#recipes/bare/country"
import { barePostcodeRecipe } from "#recipes/bare/postcode"
import { boundaryStressRecipe } from "#recipes/boundary-stress"
import { countryBalancedRecipe } from "#recipes/country-balanced"
import { formerDivisionsRecipe } from "#recipes/former-divisions"
import { houseVenueRecipe } from "#recipes/house/venue"
import { intersectionRecipe } from "#recipes/intersection"
import { poBoxRecipe } from "#recipes/po/box"
import { poBoxCedexRecipe } from "#recipes/po/box/cedex"
import { postalGuidelineRecipe } from "#recipes/postal/guideline"
import { postalUnitGuidelineRecipe } from "#recipes/postal/unit-guideline"
import { prominentPlacesRecipe } from "#recipes/prominent/places"
import type { CorpusRecipe } from "#recipes/scaffold"
import { streetRecipe } from "#recipes/street"
import { streetAffixRecipe, suffixBoundaryRecipe } from "#recipes/street/affix"
import { streetBareRecipe } from "#recipes/street/bare"
import { streetLocalityRecipe } from "#recipes/street/locality"
import { subVenueRecipe } from "#recipes/sub-venue"
import { trailingRegionRecipe } from "#recipes/trailing-region"
import { unitRecipe } from "#recipes/unit"
import { venueRecipe } from "#recipes/venue"
import { sgRegisterRecipe } from "#sg/recipes/register"
import { siBareVillageRecipe } from "#si/recipes/bare-village"
import { bdRegisterRecipe, inRegisterRecipe, pkRegisterRecipe } from "#south-asia/recipes/register"
import { usCountyRecipe } from "#us/recipes/county"
import { reviewedPostcodeTailRecipe } from "#ve/recipes/reviewed-postcode-tail"
import { vnRegisterRecipe } from "#vn/recipes/register"

export * from "#recipes/scaffold"

/**
 * Every registered recipe, in display order.
 */
const RECIPES: readonly CorpusRecipe[] = [
	bareCountryRecipe,
	trailingRegionRecipe,
	usCountyRecipe,
	prominentPlacesRecipe,
	formerDivisionsRecipe,
	reviewedPostcodeTailRecipe,
	streetRecipe,
	streetBareRecipe,
	streetLocalityRecipe,
	streetAffixRecipe,
	suffixBoundaryRecipe,
	noStreetRecipe,
	houseVenueRecipe,
	poBoxRecipe,
	poBoxCedexRecipe,
	postalGuidelineRecipe,
	postalUnitGuidelineRecipe,
	unitRecipe,
	intersectionRecipe,
	germanRecipe,
	cnOrganizationalUnitsRecipe,
	sgRegisterRecipe,
	pkRegisterRecipe,
	bdRegisterRecipe,
	inRegisterRecipe,
	vnRegisterRecipe,
	localeRecipe,
	frOrderRecipe,
	frAdminSplitRecipe,
	frBareStreetRecipe,
	frFragmentRecipe,
	frLieuditRecipe,
	czPcFirstPrepositionRecipe,
	nlPostcodeRecipe,
	barePostcodeRecipe,
	noStreetLedRecipe,
	noFragmentRecipe,
	siBareVillageRecipe,
	countryBalancedRecipe,
	boundaryStressRecipe,
	anchorAbsorptionRecipe,
	subVenueRecipe,
	venueRecipe,
]

/**
 * Recipe name → recipe.
 */
export const RECIPES_BY_NAME: ReadonlyMap<string, CorpusRecipe> = new Map(RECIPES.map((r) => [r.name, r]))

/**
 * Look up a recipe by its `<recipe>` name.
 */
export function getRecipe(name: string): CorpusRecipe | null {
	return RECIPES_BY_NAME.get(name) ?? null
}

/**
 * All recipes (for `--list` / help).
 */
export function listRecipes(): readonly CorpusRecipe[] {
	return RECIPES
}
