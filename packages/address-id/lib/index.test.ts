// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { describe, expect, it } from "vitest"

import { createPostalAddressConcordance, createPostalAddressID, isPostalAddressID, parsePostalAddressID } from "#index"

const AUSTIN = { latitude: 30.2672, longitude: -97.7431 }
const PARIS = { latitude: 48.8566, longitude: 2.3522 }
const TOKYO = { latitude: 35.6762, longitude: 139.6503 }
const NEW_DELHI = { latitude: 28.6139, longitude: 77.209 }
const SAO_PAULO = { latitude: -23.5505, longitude: -46.6333 }

describe("createPostalAddressID", () => {
	it("produces a well-formed `<state>.<cell>.<hash>` key", () => {
		const id = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave, Austin, TX 78701" })
		expect(isPostalAddressID(id)).toBe(true)
		const parsed = parsePostalAddressID(id)
		expect(parsed).not.toBeNull()
		expect(parsed!.state).toBe("tx") // plucked from the ZIP
		expect(parsed!.region).toBeNull()
		expect(parsed!.hash).toHaveLength(16)
	})

	it("is deterministic — same inputs, same key", () => {
		const input = { coordinate: AUSTIN, address: "100 Congress Ave, Austin, TX 78701" }
		expect(createPostalAddressID(input)).toBe(createPostalAddressID(input))
	})

	it("canonicalizes case + whitespace so trivially-different strings key identically", () => {
		const a = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave, Austin, TX 78701" })
		const b = createPostalAddressID({ coordinate: AUSTIN, address: "100  CONGRESS  AVE,  austin,  tx 78701" })
		expect(a).toBe(b)
	})

	it("is jitter-stable — the same address geocoded ~10 m apart yields the same key", () => {
		const a = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave, Austin, TX 78701" })
		const jittered = { latitude: AUSTIN.latitude + 1e-4, longitude: AUSTIN.longitude + 1e-4 } // ~14 m
		const b = createPostalAddressID({ coordinate: jittered, address: "100 Congress Ave, Austin, TX 78701" })
		expect(a).toBe(b)
	})

	it("distinguishes a different address at the same place (the content hash differs)", () => {
		const a = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave, Austin, TX 78701" })
		const b = createPostalAddressID({ coordinate: AUSTIN, address: "200 Congress Ave, Austin, TX 78701" })
		expect(a).not.toBe(b)
	})

	it("distinguishes the same address string at a far-apart place (the cell differs)", () => {
		const seattle = { latitude: 47.6062, longitude: -122.3321 }
		const a = createPostalAddressID({ coordinate: AUSTIN, address: "100 Main St" })
		const b = createPostalAddressID({ coordinate: seattle, address: "100 Main St" })
		expect(a).not.toBe(b)
	})

	it("falls back to `xx` when no state can be plucked, and honors an explicit state", () => {
		const noState = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave" })
		expect(parsePostalAddressID(noState)).toMatchObject({ country: null, region: null, state: "xx" })
		const explicit = createPostalAddressID({ coordinate: AUSTIN, address: "100 Congress Ave", state: "TX" })
		expect(parsePostalAddressID(explicit)!.state).toBe("tx")
	})

	it("round-trips international `<cc>[-<region>].<cell>.<hash>` keys across FR, US-TX, JP-13, IN-DL, and BR-SP", () => {
		const cases = [
			{
				input: { coordinate: PARIS, address: "10 Rue de Rivoli, 75001 Paris", country: "FR" },
				prefix: "fr",
				country: "fr",
				region: null,
				state: "fr",
			},
			{
				input: {
					coordinate: AUSTIN,
					address: "100 Congress Ave, Austin, TX 78701",
					country: "US",
					region: "TX",
				},
				prefix: "us-tx",
				country: "us",
				region: "tx",
				state: "tx",
			},
			{
				input: {
					coordinate: AUSTIN,
					address: "100 Congress Ave, Austin, TX 78701",
					country: "US",
					region: "US-TX",
				},
				prefix: "us-tx",
				country: "us",
				region: "tx",
				state: "tx",
			},
			{
				input: {
					coordinate: TOKYO,
					address: "東京都千代田区千代田1-1",
					country: "JP",
					region: "13",
				},
				prefix: "jp-13",
				country: "jp",
				region: "13",
				state: "13",
			},
			{
				input: {
					coordinate: NEW_DELHI,
					address: "Connaught Place, New Delhi 110001",
					country: "IN",
					region: "DL",
				},
				prefix: "in-dl",
				country: "in",
				region: "dl",
				state: "dl",
			},
			{
				input: {
					coordinate: SAO_PAULO,
					address: "Av. Paulista 1578, São Paulo - SP, 01310-200",
					country: "BR",
					region: "SP",
				},
				prefix: "br-sp",
				country: "br",
				region: "sp",
				state: "sp",
			},
		] as const

		for (const item of cases) {
			const id = createPostalAddressID(item.input)

			expect(id.startsWith(`${item.prefix}.`)).toBe(true)
			expect(isPostalAddressID(id)).toBe(true)

			const parsed = parsePostalAddressID(id)

			expect(parsed).toMatchObject({
				country: item.country,
				region: item.region,
				state: item.state,
			})

			expect(parsed!.hash).toHaveLength(16)
		}
	})

	it("throws on invalid ISO 3166-1 alpha-2 country codes or invalid subdivision codes", () => {
		expect(() => createPostalAddressID({ coordinate: PARIS, address: "10 Rue de Rivoli", country: "FRA" })).toThrow(
			/Invalid ISO 3166-1 alpha-2 country code/
		)

		expect(() =>
			createPostalAddressID({ coordinate: PARIS, address: "10 Rue de Rivoli", country: "FR", region: "Île-de-France" })
		).toThrow(/Invalid region code/)
	})
})

describe("createPostalAddressConcordance", () => {
	it("pairs the content-addressed PostalAddressID with nullable authoritative external ID provenance", () => {
		const baseInput = {
			coordinate: PARIS,
			address: "10 Avenue de la Liberté, 75001 Paris",
			country: "FR",
			region: "75",
		}

		const withoutExternal = createPostalAddressConcordance(baseInput)

		const withExternal = createPostalAddressConcordance({
			...baseInput,
			externalID: "75101_a_1",
			externalSource: "ban:fr",
		})

		expect(withExternal.id).toBe(withoutExternal.id)

		expect(withoutExternal).toMatchObject({
			country: "fr",
			region: "75",
			externalID: null,
			externalSource: null,
		})

		expect(withExternal).toMatchObject({
			country: "fr",
			region: "75",
			externalID: "75101_a_1",
			externalSource: "ban:fr",
		})
	})

	it("omits externalSource when externalID is absent or blank", () => {
		const record = createPostalAddressConcordance({
			coordinate: AUSTIN,
			address: "100 Congress Ave, Austin, TX 78701",
			country: "US",
			region: "TX",
			externalID: "   ",
			externalSource: "usgov-nad",
		})

		expect(record.externalID).toBeNull()
		expect(record.externalSource).toBeNull()
	})
})

describe("parsePostalAddressID / isPostalAddressID", () => {
	it("rejects malformed strings", () => {
		for (const bad of [
			"",
			"not-an-id",
			"tx.cell",
			"texas.aabb.0011223344556677",
			"tx..0011223344556677",
			"us-.89489e34677ffff.0011223344556677",
			"us-texas.89489e34677ffff.0011223344556677",
			"US-TX.89489e34677ffff.0011223344556677",
			"12-ab.89489e34677ffff.0011223344556677",
		]) {
			expect(isPostalAddressID(bad)).toBe(false)
			expect(parsePostalAddressID(bad)).toBeNull()
		}
	})
})
