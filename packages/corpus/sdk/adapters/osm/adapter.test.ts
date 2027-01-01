// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { formatAddressRow } from "@mailwoman/codex/address/format"
import { LicensePolicy, LicenseRefusalKind, licenseVerdict } from "@mailwoman/license/policy"
import { sha256Hex } from "@mailwoman/platform-node/crypto/hash"
import { writeLocalJSONLFile } from "@mailwoman/platform-node/fs/writers"
import { OSM_LICENSE } from "@mailwoman/source-register/sources/osm"
import type { PathBuilder } from "path-ts"
import { describe, expect, it } from "vitest"

import { runAdapter } from "#runner"
import {
	componentsForOSMRow,
	createOSMAdapter,
	housenumberIsDesignator,
	isStreetName,
	OSM_ADAPTER_ID,
	OSM_TRAILING_COUNTRY_SHARE,
	sameName,
	splitCityValue,
	withTrailingCountry,
} from "#sdk/adapters/osm/adapter"
import { readCanonicalRows, useScratchDir } from "#tools/test-kit"

const scratch = useScratchDir("osm")

const loadRows = () => readCanonicalRows(scratch.path, OSM_ADAPTER_ID)

async function writeFixture(name: string, rows: Record<string, unknown>[]): Promise<PathBuilder> {
	const p = scratch.path(name)
	await writeLocalJSONLFile(rows, p)

	return p
}

describe("housenumberIsDesignator", () => {
	it("keeps the designator shapes and refuses a mapper's line", () => {
		for (const ok of [
			"12",
			"188a",
			"14/E",
			"1/1146",
			"167-c",
			"B-77",
			"L58",
			"R 948",
			"A 90",
			"129504",
			"1020-1022",
			"239/240/275",
			"12-4-56/A",
			"1-2-3/4",
		]) {
			expect(housenumberIsDesignator(ok), ok).toBe(true)
		}

		for (const no of [
			"House 34, Road 4, Sector 9",
			"Plot #27",
			"-",
			"Near Askari Towers 2",
			"B-S-1",
			"Shehzad Town",
			"22796800",
			"07505156040",
			"105/55118422",
			"2024-01-15",
			"080-2222-3333",
		]) {
			expect(housenumberIsDesignator(no), no).toBe(false)
		}
	})
})

describe("isStreetName", () => {
	it("refuses a comma-carrying line and a nine-word sentence", () => {
		expect(isStreetName("Đường Nguyễn Văn Cừ")).toBe(true)
		expect(isStreetName("North Nazimabad Block H")).toBe(true)
		expect(isStreetName("UN Compound, Diplomatic Enclave-II, Sector G-4, Islamabad")).toBe(false)
		expect(isStreetName("one two three four five six seven eight nine")).toBe(false)
		expect(isStreetName("Near Cozy Water Park")).toBe(false)
		expect(isStreetName("Nearing Lane")).toBe(true)
	})
})

describe("splitCityValue", () => {
	it("takes the tail as the locality and the head as the neighborhood", () => {
		expect(splitCityValue("Mirpur 10, Dhaka")).toEqual({ locality: "Dhaka", head: "Mirpur 10" })
		expect(splitCityValue("Dhaka")).toEqual({ locality: "Dhaka", head: null })
	})
})

describe("sameName", () => {
	it("folds case, diacritics and a leading admin generic", () => {
		expect(sameName("Bắc Ninh", "Bac Ninh")).toBe(true)
		expect(sameName("Hà Nội", "Thành phố Hà Nội")).toBe(true)
		expect(sameName("Đà Nẵng", "Da Nang")).toBe(true)
		expect(sameName("Hà Nội", "Hà Nam")).toBe(false)
	})
})

describe("componentsForOSMRow", () => {
	it("drops a province that repeats the city under a generic, a comma-joined ward, and a scheme that repeats the street", () => {
		const repeatedProvince = {
			street: "Hàng Giấy",
			number: "34",
			city: "Hà Nội",
			subdistrict: "Phường Hoàn Kiếm",
			province: "Thành phố Hà Nội",
		}

		const commaWard = {
			street: "Đường Thiên Nga 2",
			number: "82",
			city: "Hà Nội",
			subdistrict: "Phân khu Tinh Hoa, Khu đô thị Tây Nam Linh Đàm",
			suburb: "Khu đô thị Tây Nam Linh Đàm",
		}

		const schemeIsStreet = {
			street: "New Karachi Sector 5C3",
			number: "L 271",
			city: "Karachi",
			place: "New Karachi Sector 5C3",
		}

		expect(componentsForOSMRow(repeatedProvince, "VN")).toEqual({
			street: "Hàng Giấy",
			house_number: "34",
			locality: "Hà Nội",
			dependent_locality: "Phường Hoàn Kiếm",
		})

		expect(componentsForOSMRow(commaWard, "VN")).toEqual({
			street: "Đường Thiên Nga 2",
			house_number: "82",
			locality: "Hà Nội",
			dependent_locality: "Khu đô thị Tây Nam Linh Đàm",
		})

		expect(componentsForOSMRow(schemeIsStreet, "PK")).toEqual({
			street: "New Karachi Sector 5C3",
			house_number: "L 271",
			locality: "Karachi",
		})
	})

	it("reads a raion in addr:district as the subregion above the settlement, which the layout leaves off", () => {
		const raion = { street: "улица Калинина", number: "4", city: "Правдинский Поселок", district: "Пушкинский район" }

		expect(componentsForOSMRow(raion, "RU")).toEqual({
			street: "улица Калинина",
			house_number: "4",
			locality: "Правдинский Поселок",
			subregion: "Пушкинский район",
		})

		const rendered = formatAddressRow(componentsForOSMRow(raion, "RU")!, "RU", { singleLine: true })!

		expect(rendered.raw).toBe("улица Калинина, 4, Правдинский Поселок")
		expect(rendered.unplaced).toEqual(["subregion"])
	})

	it("keeps a row with a district and no city", () => {
		expect(
			componentsForOSMRow({ street: "Đường Nguyễn Văn Cừ", number: "359", district: "Thành phố Bắc Ninh" }, "VN")
		).toEqual({
			street: "Đường Nguyễn Văn Cừ",
			house_number: "359",
			dependent_locality: "Thành phố Bắc Ninh",
		})
	})

	it("maps the Vietnamese ward and province, and drops a province that repeats the city", () => {
		expect(
			componentsForOSMRow(
				{
					street: "Đường Nguyễn Khánh Toàn",
					number: "118",
					postcode: "10000",
					city: "Hà Nội",
					district: "Cau Giay",
					province: "Hà Nội",
					subdistrict: "Cầu Giấy",
				},
				"VN"
			)
		).toEqual({
			street: "Đường Nguyễn Khánh Toàn",
			house_number: "118",
			postcode: "10000",
			locality: "Hà Nội",
			dependent_locality: "Cầu Giấy",
		})
	})

	it("maps the Pakistani scheme as the dependent locality and keeps a block-lettered plot", () => {
		expect(
			componentsForOSMRow(
				{ street: "North Nazimabad Block H", number: "A 90", city: "Karachi", place: "Nazimabad 4" },
				"PK"
			)
		).toEqual({
			street: "North Nazimabad Block H",
			house_number: "A 90",
			locality: "Karachi",
			dependent_locality: "Nazimabad 4",
		})
	})

	it("drops a free-text house number, an N/A suburb, and a row that is a street alone", () => {
		expect(
			componentsForOSMRow(
				{
					street: "Sonargaon Janapath",
					number: "House 34, Road 4, Sector 9",
					postcode: "1230",
					city: "Uttara, Dhaka",
					suburb: "N/A",
				},
				"BD"
			)
		).toEqual({
			street: "Sonargaon Janapath",
			postcode: "1230",
			locality: "Dhaka",
			dependent_locality: "Uttara",
		})

		const bare = { street: "Đường Điện Biên Phủ", number: "568" }
		const floorOnly = { street: "Đường Điện Biên Phủ", number: "Tầng 8" }
		const lineAsStreet = { street: "UN Compound, Diplomatic Enclave-II", number: "5", city: "Islamabad" }

		expect(componentsForOSMRow(bare, "VN")).toEqual({ street: "Đường Điện Biên Phủ", house_number: "568" })
		expect(componentsForOSMRow(floorOnly, "VN")).toBeNull()
		expect(componentsForOSMRow(lineAsStreet, "PK")).toBeNull()
	})

	it("admits a streetless premise numbered within a named place, and counts every refusal by reason", () => {
		const dropped = new Map<string, number>()

		expect(componentsForOSMRow({ number: "12", place: "Ивановка", city: "Тула" }, "RU", { dropped })).toEqual({
			house_number: "12",
			locality: "Тула",
			dependent_locality: "Ивановка",
		})

		// A suburb maps to `dependent_locality`, so it keeps the identity as `addr:place` does.
		expect(componentsForOSMRow({ number: "21", suburb: "Rajajinagar" }, "IN", { dropped })).toEqual({
			house_number: "21",
			dependent_locality: "Rajajinagar",
		})

		expect(componentsForOSMRow({ number: "Plot 4", place: "Rampur" }, "IN", { dropped })).toBeNull()
		expect(componentsForOSMRow({ number: "7", postcode: "226001" }, "IN", { dropped })).toBeNull()

		expect(
			componentsForOSMRow({ street: "UN Compound, Diplomatic Enclave-II", number: "5" }, "PK", { dropped })
		).toBeNull()

		expect(componentsForOSMRow({ street: "Road 6", number: "House 34", postcode: "12" }, "BD", { dropped })).toBeNull()

		expect(Object.fromEntries(dropped)).toEqual({
			"row:streetless-house-number-not-designator": 1,
			"row:streetless-no-locality": 1,
			"row:street-not-a-name": 1,
			"component:house_number:not-designator": 1,
			"component:postcode:not-country-format": 1,
			"row:street-only": 1,
		})
	})

	it("keeps a postcode in the country's own format and drops one outside it", () => {
		const dropped = new Map<string, number>()
		const row = (postcode: string) => ({ street: "Calle Falsa", number: "123", city: "Ciudad", postcode })

		expect(componentsForOSMRow(row("C1425ABC"), "AR", { dropped })?.postcode).toBe("C1425ABC")
		expect(componentsForOSMRow(row("8320000"), "CL", { dropped })?.postcode).toBe("8320000")
		expect(componentsForOSMRow(row("BS8811"), "BN", { dropped })?.postcode).toBe("BS8811")
		expect(componentsForOSMRow(row("MD-2001"), "MD", { dropped })?.postcode).toBe("2001")
		expect(componentsForOSMRow(row("1234"), "KZ", { dropped })?.postcode).toBeUndefined()
		expect(componentsForOSMRow(row("00000"), "AE", { dropped })?.postcode).toBeUndefined()

		expect(Object.fromEntries(dropped)).toEqual({
			"component:postcode:not-country-format": 1,
			"component:postcode:country-has-none": 1,
		})
	})

	it("takes the containing boundary's name only where the mapper tagged no city or suburb", () => {
		const dropped = new Map<string, number>()

		expect(
			componentsForOSMRow(
				{
					street: "Улица Николе Тесле",
					number: "12",
					boundary_locality: "Бечеј",
					boundary_dependent_locality: "Центар",
				},
				"RS",
				{ dropped }
			)
		).toEqual({ street: "Улица Николе Тесле", house_number: "12", locality: "Бечеј", dependent_locality: "Центар" })

		// A tagged city wins over the boundary, and a boundary area that repeats the locality is no district.
		expect(
			componentsForOSMRow(
				{
					street: "Jalan Kiulap",
					number: "5",
					city: "Bandar Seri Begawan",
					boundary_locality: "Mukim Gadong B",
					boundary_dependent_locality: "Bandar Seri Begawan",
				},
				"BN",
				{ dropped }
			)
		).toEqual({ street: "Jalan Kiulap", house_number: "5", locality: "Bandar Seri Begawan" })

		expect(Object.fromEntries(dropped)).toEqual({ "kept:locality-from-boundary": 1 })
	})

	it("admits a streetless premise whose only locality is the containing boundary", () => {
		expect(componentsForOSMRow({ number: "14", boundary_locality: "Kampong Kiulap" }, "BN")).toEqual({
			house_number: "14",
			locality: "Kampong Kiulap",
		})
	})

	it("promotes non-city Indian state names in addr:city to region while keeping city-states as locality", () => {
		expect(
			componentsForOSMRow(
				{ street: "Medical College Road", number: "17", city: "Kozhikode, Kerala", postcode: "673008" },
				"IN"
			)
		).toEqual({
			street: "Medical College Road",
			house_number: "17",
			locality: "Kozhikode",
			region: "Kerala",
			postcode: "673008",
		})

		expect(
			componentsForOSMRow(
				{ street: "5th Main Rd", number: "4", city: "Indiranagar, Bengaluru, Karnataka", postcode: "560038" },
				"IN"
			)
		).toEqual({
			street: "5th Main Rd",
			house_number: "4",
			dependent_locality: "Indiranagar",
			locality: "Bengaluru",
			region: "Karnataka",
			postcode: "560038",
		})

		// Bare state in addr:city becomes region and uses boundary_locality when present.
		expect(
			componentsForOSMRow({ street: "MG Road", number: "10", city: "Karnataka", boundary_locality: "Bengaluru" }, "IN")
		).toEqual({
			street: "MG Road",
			house_number: "10",
			locality: "Bengaluru",
			region: "Karnataka",
		})

		// City-states stay in locality.
		expect(
			componentsForOSMRow({ street: "Sansad Marg", number: "1", city: "Delhi", postcode: "110001" }, "IN")
		).toEqual({
			street: "Sansad Marg",
			house_number: "1",
			locality: "Delhi",
			postcode: "110001",
		})
	})
})

describe("osm adapter", () => {
	it("resolves alpha-2, alpha-3, English, and localized addr:country values via codex tables and falls back when unrecognized", async () => {
		const input = await writeFixture("osm-country-tags.corpus.jsonl", [
			{ street: "Avenida 1", number: "10", city: "Quito", country: "EC" },
			{ street: "Avenida 2", number: "11", city: "Santiago", country: "chl" },
			{ street: "Avenida 3", number: "12", city: "Cuenca", country: "Ecuador" },
			{ street: "Avenida 4", number: "13", city: "Valparaíso", country: "Chile" },
			{ street: "Đường 5", number: "14", city: "Hà Nội", country: "Vietnam" },
			{ street: "人民路", number: "15", city: "上海市", country: "中国" },
			{ street: "ถนนสุขุมวิท", number: "16", city: "กรุงเทพ", country: "ไทย" },
			{ street: "Хрещатик", number: "17", city: "Київ", country: "Україна" },
			{ street: "خیابان ولیعصر", number: "18", city: "تهران", country: "ایران" },
			{ street: "Jalan Merdeka", number: "19", city: "Surabaya", country: "East Java" },
			{ street: "Jalan Sudirman", number: "20", city: "Jakarta", country: "n/a" },
		])

		const manifest = await runAdapter({
			adapter: createOSMAdapter(),
			adapterOptions: { inputPath: input, country: "ID" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.written).toBe(11)

		expect(manifest.dropped).toEqual({
			"reassigned:country-from-tag": 9,
			"kept:country-tag-unrecognized": 1,
			"kept:country-untagged": 1,
		})

		const rows = await loadRows()

		expect(rows.map((r) => [r.components.house_number, r.country])).toEqual([
			["10", "EC"],
			["11", "CL"],
			["12", "EC"],
			["13", "CL"],
			["14", "VN"],
			["15", "CN"],
			["16", "TH"],
			["17", "UA"],
			["18", "IR"],
			["19", "ID"],
			["20", "ID"],
		])
	})

	it("prefers coordinate country over a mistyped addr:country tag when countryForPoint resolves", async () => {
		const input = await writeFixture("osm-ru-typo.corpus.jsonl", [
			{ street: "Тверская улица", number: "7", city: "Москва", country: "RE", lat: 55.75, lon: 37.61 },
		])

		const manifest = await runAdapter({
			adapter: createOSMAdapter({
				countryForPoint: (lat, lon) => (lat > 55 && lon > 37 ? "RU" : null),
			}),
			adapterOptions: { inputPath: input, country: "RU" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.written).toBe(1)
		expect(manifest.dropped).toEqual({})

		const [moscow] = await loadRows()

		expect(moscow?.country).toBe("RU")
	})

	it("stamps every row ODbL-1.0, which a share-alike-free build refuses", async () => {
		const input = await writeFixture("osm-bd.corpus.jsonl", [
			{ street: "Road 104", number: "24", city: "Dhaka", postcode: "1207" },
			{ street: "Road 6", number: "14/E", city: "Mirpur 10, Dhaka" },
			{ street: "Sonargaon Janapath", number: "House 34, Road 4, Sector 9", postcode: "1230", city: "Uttara, Dhaka" },
		])

		const manifest = await runAdapter({
			adapter: createOSMAdapter(),
			adapterOptions: { inputPath: input, country: "BD" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.yielded).toBe(3)

		expect(manifest.dropped).toEqual({
			"component:house_number:not-designator": 1,
			"kept:country-untagged": 3,
		})

		const rows = await loadRows()

		expect(rows).toHaveLength(3)
		expect(rows.every((r) => r.country === "BD")).toBe(true)
		expect(rows.every((r) => r.license === OSM_LICENSE)).toBe(true)
		expect(licenseVerdict(OSM_LICENSE, LicensePolicy.ShareAlikeFree).refusal).toBe(LicenseRefusalKind.ShareAlikeCarried)

		const road104 = rows.find((r) => r.raw.includes("Road 104"))

		// The row may take the trailing-country share, so its body is matched up to that suffix.
		expect(road104?.raw).toMatch(/^24 Road 104, Dhaka - 1207(?:, Bangladesh)?$/u)

		expect(road104?.components).toMatchObject({
			house_number: "24",
			street: "Road 104",
			locality: "Dhaka",
			postcode: "1207",
		})

		const mirpur = rows.find((r) => r.raw.includes("Road 6"))

		expect(mirpur?.components).toMatchObject({
			house_number: "14/E",
			locality: "Dhaka",
			dependent_locality: "Mirpur 10",
		})
	})

	it("assigns a record's country from its own addr:country field instead of the extract's country", async () => {
		const input = await writeFixture("osm-cn.corpus.jsonl", [
			{ street: "人民路", number: "12", city: "上海市", country: "CN" },
			{ street: "улица Ленина", number: "3", city: "Забайкальск", country: "RU" },
		])

		const manifest = await runAdapter({
			adapter: createOSMAdapter(),
			adapterOptions: { inputPath: input, country: "CN" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(manifest.written).toBe(2)
		expect(manifest.dropped).toEqual({ "reassigned:country-from-tag": 1 })

		const rows = await loadRows()
		const zabaikalsk = rows.find((r) => r.raw.includes("Забайкальск"))

		expect(zabaikalsk?.country).toBe("RU")
		expect(zabaikalsk?.raw).not.toContain("China")
	})

	it("keeps Tulcán (osm-406750bfc746) in EC when read from osm-co and Chile Chico (osm-43b5825341eb) in CL when read from osm-ar", async () => {
		const countryForPoint = (lat: number, lon: number): string | null => {
			if (Math.abs(lat - 0.834787625) < 0.001 && Math.abs(lon - -77.710650175) < 0.001) return "EC"

			if (Math.abs(lat - -46.54314521250001) < 0.001 && Math.abs(lon - -71.7226861125) < 0.001) return "CL"

			return null
		}

		// Tulcán (`osm-406750bfc746`) in the Colombia extract: country comes from its coordinate (EC), not CO.
		const coInput = await writeFixture("osm-co-tulcan.corpus.jsonl", [
			{
				street: "Pablo Neruda",
				number: "S/N",
				postcode: "040102",
				city: "TULCAN",
				country: null,
				lat: 0.834787625,
				lon: -77.710650175,
			},
		])

		const coManifest = await runAdapter({
			adapter: createOSMAdapter({ countryForPoint }),
			adapterOptions: { inputPath: coInput, country: "CO" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(coManifest.dropped).toEqual({
			"reassigned:country-from-point": 1,
			"component:house_number:not-designator": 1,
		})

		const [tulcan] = await loadRows()

		expect(tulcan?.source_id).toBe("osm-406750bfc746")
		expect(tulcan?.country).toBe("EC")
		expect(tulcan?.raw).toBe("Pablo Neruda, 040102 TULCAN, Ecuador")
		expect(tulcan?.components.country).toBe("Ecuador")

		// Chile Chico (`osm-43b5825341eb`) in the Argentina extract: country comes from its coordinate (CL), not AR.
		const arInput = await writeFixture("osm-ar-chile-chico.corpus.jsonl", [
			{
				street: "diego portales",
				number: "700",
				postcode: null,
				city: "chile chico",
				country: null,
				lat: -46.54314521250001,
				lon: -71.7226861125,
			},
		])

		const arManifest = await runAdapter({
			adapter: createOSMAdapter({ countryForPoint }),
			adapterOptions: { inputPath: arInput, country: "AR" },
			outputDir: scratch.path,
			corpusVersion: "0.1.0",
		})

		expect(arManifest.dropped).toEqual({ "reassigned:country-from-point": 1 })

		const [chileChico] = await loadRows()

		expect(chileChico?.source_id).toBe("osm-43b5825341eb")
		expect(chileChico?.country).toBe("CL")
		expect(chileChico?.raw).toBe("diego portales 700, chile chico")
	})

	it("rejects an invocation without --country", async () => {
		const input = await writeFixture("osm-vn.corpus.jsonl", [
			{ street: "Đường Tôn Đản", number: "126", city: "Đà Nẵng" },
		])

		await expect(
			runAdapter({
				adapter: createOSMAdapter(),
				adapterOptions: { inputPath: input },
				outputDir: scratch.path,
				corpusVersion: "0.1.0",
			})
		).rejects.toThrow(/--country is required/u)
	})
})

describe("withTrailingCountry", () => {
	const components = { street: "Komitas Avenue", house_number: "5", locality: "Yerevan" }
	const ids = Array.from({ length: 2000 }, (_, index) => `osm:${index}`)

	it("appends the English country name to about the configured share of rows, aligned as `country`", () => {
		const rendered = ids.map((id) => withTrailingCountry("Komitas Avenue 5, Yerevan", components, "AM", id))
		const named = rendered.filter((row) => row.components.country)

		expect(named.length / ids.length).toBeGreaterThan(OSM_TRAILING_COUNTRY_SHARE - 0.05)
		expect(named.length / ids.length).toBeLessThan(OSM_TRAILING_COUNTRY_SHARE + 0.05)

		expect(named[0]).toEqual({
			raw: "Komitas Avenue 5, Yerevan, Armenia",
			components: { ...components, country: "Armenia" },
		})
	})

	it("keeps the share on ids a lowest-hash sampler kept", () => {
		const lowest = Array.from({ length: 20_000 }, (_, index) => `osm-${index.toString(16)}`)
			.map((id) => ({ id, hash: Number.parseInt(sha256Hex(id).slice(0, 8), 16) }))
			.toSorted((left, right) => left.hash - right.hash)
			.slice(0, 2000)

		const named = lowest.filter(({ id }) => withTrailingCountry("x", components, "AM", id).components.country)

		expect(named.length / lowest.length).toBeGreaterThan(OSM_TRAILING_COUNTRY_SHARE - 0.05)
		expect(named.length / lowest.length).toBeLessThan(OSM_TRAILING_COUNTRY_SHARE + 0.05)
	})

	it("decides by the source id, so a rebuild renders the same rows", () => {
		for (const id of ids.slice(0, 50)) {
			expect(withTrailingCountry("x", components, "AM", id)).toEqual(withTrailingCountry("x", components, "AM", id))
		}
	})
})
