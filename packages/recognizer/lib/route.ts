// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The `route` family: country-scoped highway and route designators across IT, FR,
 *   DE, GB, US, ES, CA, AU, and NZ, with anti-collision readers.
 *
 *   Import `route` and pass it to `createRecognizer`, or import `findRouteSpans`
 *   from `@mailwoman/recognizer/route/find`.
 *   A bundle that imports this module holds this family's artifact and no other,
 *   and no engine until a recognizer is created.
 */

export * from "#route.generated"

export {
	isPrecededByUnitLeader,
	isRouteRecognition,
	type PostalExclusionRange,
	ROUTE_UNIT_LEADER_TOKENS,
	routeCountryCodes,
	type RouteForm,
	routeFormOf,
	type RouteRecognitionLike,
	type RouteSpan,
	routeSpans,
	type RouteSpansOptions,
} from "#route/readers"
