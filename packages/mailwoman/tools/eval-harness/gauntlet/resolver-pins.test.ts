// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 *   A dropped resolver pin doesn't throw: it produces a check log identical to the
 *   unpinned one, so every hop from run options to the geocode session's options
 *   is pinned here rather than by running the check.
 */

import { describe, expect, it } from "vitest"

import {
	describeResolverPins,
	gauntletBatchConfig,
	type GauntletResolverPins,
	PRODUCTION_RESOLVER_PINS,
	resolverPinSessionOptions,
} from "#tools/eval-harness/gauntlet/harness"
import { layerDepsOptions } from "#tools/eval-harness/gauntlet/regression"
import { OVERLAY_LOCALE_BY_COUNTRY } from "#tools/eval-harness/gauntlet/routing"
import { runLayerOptions, runResolverPins } from "#tools/eval-harness/gauntlet/run"

/**
 * A full pin set that pins only the given switches.
 */
function pinned(pins: Partial<GauntletResolverPins>): GauntletResolverPins {
	return { ...PRODUCTION_RESOLVER_PINS, ...pins }
}

/**
 * The geocode deps a run's options reach after every hop.
 */
function depsFromRun(options: Parameters<typeof runLayerOptions>[0]): ReturnType<typeof resolverPinSessionOptions> {
	return resolverPinSessionOptions(layerDepsOptions(runLayerOptions(options)).pins ?? PRODUCTION_RESOLVER_PINS)
}

describe("resolverPinSessionOptions — the pin set → geocode session options", () => {
	it("maps an ON pin onto the session option of the same name", () => {
		expect(resolverPinSessionOptions(pinned({ countyDesignatorFallback: "on" }))).toEqual({
			countyDesignatorFallback: true,
		})
	})

	it("maps an OFF pin, so a caller can force the library default's opposite", () => {
		expect(resolverPinSessionOptions(pinned({ gazetteerPrior: "off" }))).toEqual({
			gazetteerPrior: false,
		})
	})

	it("carries the scope-country-retrieval pin, ON and OFF", () => {
		expect(resolverPinSessionOptions(pinned({ scopeCountryRetrieval: "on" }))).toEqual({
			scopeCountryRetrieval: true,
		})

		expect(resolverPinSessionOptions(pinned({ scopeCountryRetrieval: "off" }))).toEqual({
			scopeCountryRetrieval: false,
		})
	})

	it("carries the extent-admin-winner pin, ON and OFF", () => {
		expect(resolverPinSessionOptions(pinned({ extentAdminWinner: "on" }))).toEqual({
			extentAdminWinner: true,
		})

		expect(resolverPinSessionOptions(pinned({ extentAdminWinner: "off" }))).toEqual({
			extentAdminWinner: false,
		})
	})

	it("emits no dep for the production pin set — production defaults stay in force", () => {
		expect(resolverPinSessionOptions(PRODUCTION_RESOLVER_PINS)).toEqual({})
	})
})

describe("gauntletBatchConfig — the options → the sessions' configuration", () => {
	it("scopes no row by the locale's country and carries the pins as session options", () => {
		const config = gauntletBatchConfig({ weightsCacheRoot: "/tmp/cache", pins: pinned({ formerDivisions: "off" }) })

		expect(config.session).toEqual({ weightsCacheRoot: "/tmp/cache", countryScope: "none", formerDivisions: false })
		expect(config.localeByCountry).toBe(OVERLAY_LOCALE_BY_COUNTRY)
	})

	it("routes no row to an overlay when the candidate is a model given by path", () => {
		expect(gauntletBatchConfig({ modelPath: "./out/v9/model.onnx" }).localeByCountry).toEqual({})
	})
})

describe("describeResolverPins — the run banner", () => {
	it("names the pinned pin and its state", () => {
		expect(describeResolverPins(pinned({ countyDesignatorFallback: "on" }))).toBe(
			"resolver pins: countyDesignatorFallback=ON"
		)

		expect(describeResolverPins(pinned({ gazetteerPrior: "off" }))).toBe("resolver pins: gazetteerPrior=OFF")
	})

	it("says so when nothing is pinned — an unlabeled log is not evidence about a pin", () => {
		expect(describeResolverPins(PRODUCTION_RESOLVER_PINS)).toBe("resolver pins: (none pinned — production defaults)")
	})
})

describe("runResolverPins — CLI options → pin set", () => {
	it("carries an ON pin", () => {
		expect(runResolverPins({ countyDesignatorFallback: "on" })).toEqual(pinned({ countyDesignatorFallback: "on" }))
	})

	it("carries an OFF pin", () => {
		expect(runResolverPins({ gazetteerPrior: "off" })).toEqual(pinned({ gazetteerPrior: "off" }))
	})

	it("is the production pin set when no flag is set", () => {
		expect(runResolverPins({})).toEqual(PRODUCTION_RESOLVER_PINS)
		expect(runResolverPins({ candidate: "./out/model.onnx" })).toEqual(PRODUCTION_RESOLVER_PINS)
	})
})

describe("runLayerOptions — the pin reaches every layer", () => {
	it("carries the pins alongside the model selection", () => {
		const options = runLayerOptions({ candidate: "./out/v9/model.onnx", countyDesignatorFallback: "on" })

		expect(options.model).toBe("./out/v9/model.onnx")
		expect(options.pins).toEqual(pinned({ countyDesignatorFallback: "on" }))
	})

	it("carries the production pin set when unpinned", () => {
		expect(runLayerOptions({}).pins).toEqual(PRODUCTION_RESOLVER_PINS)
	})
})

describe("layerDepsOptions — layer options → buildGauntletDeps argument", () => {
	const pins = pinned({ countyDesignatorFallback: "on" })

	it("carries the pin on the shipped-default ladder (no candidate model)", () => {
		expect(layerDepsOptions({ pins })).toEqual({ pins })
	})

	it("carries the pin on the modelPath ladder", () => {
		expect(layerDepsOptions({ model: "./out/v9/model.onnx", pins })).toEqual({
			modelPath: "./out/v9/model.onnx",
			pins,
		})
	})

	it("carries the pin on the tokenizer-splice ladder", () => {
		const deps = layerDepsOptions({
			model: "./out/v9/model.onnx",
			tokenizer: "./out/v9/tokenizer.model",
			card: "./out/v9/model-card.json",
			pins,
		})

		expect(deps).toEqual({
			modelPath: "./out/v9/model.onnx",
			tokenizerPath: "./out/v9/tokenizer.model",
			modelCardPath: "./out/v9/model-card.json",
			pins,
		})
	})

	it("carries the pin on the weights-cache ladder, which takes precedence over the model", () => {
		const deps = layerDepsOptions({ weightsCacheRoot: "/tmp/cache", model: "./out/v9/model.onnx", pins })

		expect(deps).toEqual({ weightsCacheRoot: "/tmp/cache", pins })
	})

	it("leaves the argument pin-free when the layer carries no pins, on every ladder", () => {
		expect(layerDepsOptions({})).toEqual({})
		expect(layerDepsOptions({ model: "./out/v9/model.onnx" })).toEqual({ modelPath: "./out/v9/model.onnx" })
		expect(layerDepsOptions({ weightsCacheRoot: "/tmp/cache" })).toEqual({ weightsCacheRoot: "/tmp/cache" })
	})
})

describe("end-to-end plumbing: a CLI flag becomes a geocode dep", () => {
	it("survives every hop from run options to the resolve", () => {
		expect(depsFromRun({ countyDesignatorFallback: "on" })).toEqual({ countyDesignatorFallback: true })
	})

	it("survives every hop for the OFF pin too", () => {
		expect(depsFromRun({ gazetteerPrior: "off" })).toEqual({ gazetteerPrior: false })
	})

	it("stays empty across the same hops when no flag is set", () => {
		expect(depsFromRun({})).toEqual({})
	})
})

describe("gazetteerPrior pin (#1497)", () => {
	// The session loads the artifact the option selects, so the pin travels as the session option.
	it("is announced and carried as the session option, both ways", () => {
		expect(describeResolverPins(pinned({ gazetteerPrior: "on" }))).toContain("gazetteerPrior=ON")
		expect(resolverPinSessionOptions(pinned({ gazetteerPrior: "on" }))).toEqual({ gazetteerPrior: true })
		expect(resolverPinSessionOptions(pinned({ gazetteerPrior: "off" }))).toEqual({ gazetteerPrior: false })
	})

	it("announces alongside a switch pin rather than replacing it", () => {
		const described = describeResolverPins(pinned({ gazetteerPrior: "on", formerDivisions: "on" }))

		expect(described).toContain("gazetteerPrior=ON")
		expect(described).toContain("formerDivisions=ON")
	})

	it("announces an OFF pin, now that the production default is ON", () => {
		expect(describeResolverPins(pinned({ gazetteerPrior: "off" }))).toContain("gazetteerPrior=OFF")
	})

	it("prints nothing for the pin when it is production, so 'no flag' still reads as production", () => {
		expect(describeResolverPins(pinned({ formerDivisions: "on" }))).not.toContain("gazetteerPrior")
	})

	// A one-sided forward that handles only the on half silently discards
	// `--gazetteer-prior off`, grading the default arm under an off label.
	it("is forwarded both ways by runResolverPins", () => {
		expect(runResolverPins({ gazetteerPrior: "off" }).gazetteerPrior).toBe("off")
		expect(runResolverPins({ gazetteerPrior: "on" }).gazetteerPrior).toBe("on")
		expect(runResolverPins({}).gazetteerPrior).toBe("production")
	})
})

describe("composing kept pins", () => {
	it("composes sibling pins rather than replacing them", () => {
		expect(resolverPinSessionOptions(pinned({ countyDesignatorFallback: "on", pairPriorWordPieces: "on" }))).toEqual({
			countyDesignatorFallback: true,
			pairPriorWordPieces: true,
		})
	})
})
