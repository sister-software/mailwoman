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

import type { CorpusRecipe } from "#recipes/scaffold"
import { cnOrganizationalUnitsRecipe } from "#tools/cn/recipes/organizational-units"
import { czPcFirstPrepositionRecipe } from "#tools/cz/recipes/pcfirst-preposition"
import { germanRecipe } from "#tools/de/recipes/locale"
import { frAdminSplitRecipe } from "#tools/fr/recipes/admin-split"
import { frBareStreetRecipe } from "#tools/fr/recipes/bare-street"
import { frFragmentRecipe } from "#tools/fr/recipes/fragment"
import { frLieuditRecipe } from "#tools/fr/recipes/lieudit"
import { frOrderRecipe } from "#tools/fr/recipes/order"
import { localeRecipe } from "#tools/international/recipes/locale"
import { nlPostcodeRecipe } from "#tools/nl/recipes/postcode"
import { noFragmentRecipe } from "#tools/no/recipes/fragment"
import { noStreetRecipe } from "#tools/no/recipes/street"
import { noStreetLedRecipe } from "#tools/no/recipes/street/led"
import { anchorAbsorptionRecipe } from "#tools/recipes/anchor-absorption"
import { bareCountryRecipe } from "#tools/recipes/bare/country"
import { barePostcodeRecipe } from "#tools/recipes/bare/postcode"
import { boundaryStressRecipe } from "#tools/recipes/boundary-stress"
import { countryBalancedRecipe } from "#tools/recipes/country-balanced"
import { formerDivisionsRecipe } from "#tools/recipes/former-divisions"
import { houseVenueRecipe } from "#tools/recipes/house/venue"
import { intersectionRecipe } from "#tools/recipes/intersection"
import { poBoxRecipe } from "#tools/recipes/po/box"
import { poBoxCedexRecipe } from "#tools/recipes/po/box/cedex"
import { postalGuidelineRecipe } from "#tools/recipes/postal/guideline"
import { postalUnitGuidelineRecipe } from "#tools/recipes/postal/unit-guideline"
import { prominentPlacesRecipe } from "#tools/recipes/prominent/places"
import { streetRecipe } from "#tools/recipes/street"
import { streetAffixRecipe, suffixBoundaryRecipe } from "#tools/recipes/street/affix"
import { streetBareRecipe } from "#tools/recipes/street/bare"
import { streetLocalityRecipe } from "#tools/recipes/street/locality"
import { subVenueRecipe } from "#tools/recipes/sub-venue"
import { trailingRegionRecipe } from "#tools/recipes/trailing-region"
import { unitRecipe } from "#tools/recipes/unit"
import { venueRecipe } from "#tools/recipes/venue"
import { sgRegisterRecipe } from "#tools/sg/recipes/register"
import { siBareVillageRecipe } from "#tools/si/recipes/bare-village"
import { bdRegisterRecipe, inRegisterRecipe, pkRegisterRecipe } from "#tools/south-asia/recipes/register"
import { usCountyRecipe } from "#tools/us/recipes/county"
import { reviewedPostcodeTailRecipe } from "#tools/ve/recipes/reviewed-postcode-tail"
import { vnRegisterRecipe } from "#tools/vn/recipes/register"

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
