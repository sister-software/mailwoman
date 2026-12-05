// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   The lockstep pin: dev-mcp's effective defaults are production's, field by field.
 */

import { createGeocodeSessionOptions, GEOCODE_SWITCH_DEFAULTS } from "mailwoman/geocode"
import { describe, expect, it } from "vitest"

import { resolveConfig } from "#dev-mcp/engine/registry"

describe("resolveConfig — production lockstep (#1732)", () => {
	it("matches the geocode command's own defaults on every shared pin", () => {
		const production = createGeocodeSessionOptions()
		const resolved = resolveConfig({})

		expect(resolved.locale).toBe(production.locale)
		expect(resolved.countryScope).toBe(production.countryScope)
		expect(resolved.placeCountry).toBe(production.placeCountry)
		expect(resolved.forkEntity).toBe(production.forkEntity)
		expect(resolved.placeCountryThreshold).toBe(production.placeCountryThreshold)
		expect(resolved.gazetteerPrior).toBe(production.gazetteerPrior)
		expect(resolved.countyDesignatorFallback).toBe(production.countyDesignatorFallback)
		expect(resolved.formerDivisions).toBe(production.formerDivisions)
		expect(resolved.scopeCountryRetrieval).toBe(production.scopeCountryRetrieval)
		expect(resolved.extentAdminWinner).toBe(production.extentAdminWinner)
		expect(resolved.pairPriorWordPieces).toBe(production.pairPriorWordPieces)
		expect(resolved.pairPriorChildPostcodeStrip).toBe(production.pairPriorChildPostcodeStrip)
	})

	it("passes channel pins through as the session's channelPins and omits the key when none is set", () => {
		expect(resolveConfig({}).channelPins).toBeUndefined()
		expect(resolveConfig({ channels: {} }).channelPins).toBeUndefined()

		expect(resolveConfig({ channels: { locality_surface: "off" } }).channelPins).toEqual({
			locality_surface: "off",
		})
	})

	it("still lets every pin override the production default", () => {
		const resolved = resolveConfig({
			gazetteer_prior: "off",
			place_country_threshold: 0.5,
			county_designator_fallback: "on",
		})

		expect(resolved.gazetteerPrior).toBe(false)
		expect(resolved.placeCountryThreshold).toBe(0.5)
		expect(resolved.countyDesignatorFallback).toBe(true)
	})

	it("resolves scope_country_retrieval to an explicit value in both directions", () => {
		expect(resolveConfig({}).scopeCountryRetrieval).toBe(GEOCODE_SWITCH_DEFAULTS.scopeCountryRetrieval)
		expect(resolveConfig({ scope_country_retrieval: "on" }).scopeCountryRetrieval).toBe(true)
		expect(resolveConfig({ scope_country_retrieval: "off" }).scopeCountryRetrieval).toBe(false)
	})

	it("resolves extent_admin_winner to an explicit value in both directions", () => {
		expect(resolveConfig({}).extentAdminWinner).toBe(GEOCODE_SWITCH_DEFAULTS.extentAdminWinner)
		expect(resolveConfig({ extent_admin_winner: "on" }).extentAdminWinner).toBe(true)
		expect(resolveConfig({ extent_admin_winner: "off" }).extentAdminWinner).toBe(false)
	})
})
