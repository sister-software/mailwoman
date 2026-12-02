// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { expect, test } from "@playwright/test"
import type { MapInstance } from "react-map-gl/maplibre"

test.use({ serviceWorkers: "block" })

// A one-pixel Terrarium tile encoding sea level.
const FLAT_TILE = Buffer.from(
	"iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAIAAACQd1PeAAAADElEQVR4nGNoYGAAAAGEAIH5/mWIAAAAAElFTkSuQmCC",
	"base64"
)

test("the viewport card shows the current summary before news and discards broad fallback headlines", async ({
	page,
}) => {
	const firstNews = Promise.withResolvers<void>()
	const secondSummary = Promise.withResolvers<void>()
	const secondSummaryRequested = Promise.withResolvers<void>()
	const corsHeaders = { "access-control-allow-origin": "*" }
	const emptyFeatures = { type: "FeatureCollection", features: [] }

	const places = [
		{ name: "Hawaii", coordinates: [-157.0999098, 20.6583618] as [number, number] },
		{ name: "California", coordinates: [-119.4, 36.8] as [number, number] },
	]

	await page.addInitScript(() => {
		document.addEventListener("transitionrun", (event) => {
			const element = event.target

			if (event.propertyName !== "opacity" || !(element instanceof HTMLElement)) return

			if (element.ariaLabel !== "Viewport highlights") return

			element.dataset["opacityTransitions"] = String(Number(element.dataset["opacityTransitions"] ?? 0) + 1)
		})
	})

	await page.route("https://tiles.mailwoman.post/**", (route) => {
		const { pathname } = new URL(route.request().url())

		if (pathname.endsWith(".png")) {
			return route.fulfill({ headers: corsHeaders, contentType: "image/png", body: FLAT_TILE })
		}

		if (pathname.endsWith(".json")) {
			const tileJSON = { tilejson: "3.0.0", tiles: ["https://tiles.mailwoman.post/test/{z}/{x}/{y}.pbf"] }

			return route.fulfill({ headers: corsHeaders, json: tileJSON })
		}

		return route.fulfill({ status: 404, headers: corsHeaders })
	})

	await page.route("https://public.mailwoman.post/**", (route) => {
		const { pathname } = new URL(route.request().url())

		if (pathname.endsWith(".png")) {
			return route.fulfill({ headers: corsHeaders, contentType: "image/png", body: FLAT_TILE })
		}

		return route.fulfill({ headers: corsHeaders, json: pathname.includes("/sprites/") ? {} : emptyFeatures })
	})

	await page.route("https://places.mailwoman.post/v1/place-summary?*", async (route) => {
		const title = new URL(route.request().url()).searchParams.get("title")

		if (title === "California") {
			secondSummaryRequested.resolve()
			await secondSummary.promise
		}

		await route.fulfill({ headers: corsHeaders, json: { title, description: "U.S. state" } })
	})

	await page.route("https://places.mailwoman.post/v1/highlights?*", async (route) => {
		const name = new URL(route.request().url()).searchParams.get("q")
		const local = name === "Hawaii"

		if (local) {
			await firstNews.promise
		}

		await route.fulfill({
			headers: corsHeaders,
			json: {
				scope: local ? "country" : "region",
				regionLabel: local ? name : "Americas",
				items: [
					{
						title: local ? "Ferry service resumes in Hawaiʻi" : "Mass trial begins in El Salvador",
						source: "Fixture News",
						url: "https://example.org/news",
						publishedAt: null,
					},
				],
			},
		})
	})

	await page.goto("/@20.6583618,-157.0999098,7.17z?no-model")
	await page.waitForFunction(() => Reflect.has(globalThis, "__mailwomanMapCanvas"), undefined, { timeout: 60_000 })

	await page.evaluate((regions) => {
		const map = Reflect.get(globalThis, "__mailwomanMapCanvas") as MapInstance

		if (map.getLayer("places_region")) {
			map.removeLayer("places_region")
		}

		map.addSource("test-regions", {
			type: "geojson",
			data: {
				type: "FeatureCollection",
				features: regions.map(({ name, coordinates }) => ({
					type: "Feature",
					geometry: { type: "Point", coordinates },
					properties: { name },
				})),
			},
		})

		map.addLayer({ id: "places_region", type: "circle", source: "test-regions" })
	}, places)

	const card = page.getByRole("complementary", { name: "Viewport highlights" })
	await expect(card.getByRole("heading", { name: "Hawaii", exact: true })).toBeVisible()
	await expect(card).toHaveAttribute("data-opacity-transitions", "1")
	await expect(card.getByRole("heading", { name: "Local headlines" })).toHaveCount(0)
	firstNews.resolve()
	await expect(card.getByText("Ferry service resumes in Hawaiʻi")).toBeVisible()

	const legacyNews = page.waitForResponse(
		(response) => response.url().includes("/v1/highlights?") && response.url().includes("q=California")
	)

	await page.evaluate((center) => {
		const map = Reflect.get(globalThis, "__mailwomanMapCanvas") as MapInstance

		map.jumpTo({ center })
	}, places[1]!.coordinates)

	await expect(card).toBeHidden()
	await expect(page.locator('aside[aria-label="Viewport highlights"]')).toHaveAttribute("data-opacity-transitions", "2")
	await secondSummaryRequested.promise
	await expect(card).toBeHidden()
	await legacyNews
	secondSummary.resolve()
	await expect(card.getByRole("heading", { name: "California" })).toBeVisible()
	await expect(card.getByText("Mass trial begins in El Salvador")).toHaveCount(0)

	await card.getByRole("button", { name: "Hide viewport highlights" }).click()
	await expect(card).toBeHidden()
})
