// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * Per-country UPU S42 SAFD metadata for jurisdictions `MA` through `ZW`.
 *
 * `S42_LAYOUT_RECORDS` in `#address/layouts/s42` combines this half with
 * `#address/layouts/s42/records/a-l` so every file stays under the repository line limit.
 */

import type { S42LayoutRecord } from "#address/layouts/s42"

/**
 * SAFD metadata records for ISO 3166-1 alpha-2 codes `MA` through `ZW`.
 */
export const S42_LAYOUT_RECORDS_M_Z: Readonly<Record<string, S42LayoutRecord>> = {
	MA: {
		approvedAt: "2004-8",
		reviewedAt: "2014-3",
		sampleSize: 46,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "f6af23302356f99ad3c8786bdd7efa59a281fe1c635f54c6dbb3c52d4d67681a",
		unexpressed: [
			"Arabic branch (`postcode ar: town & postcode` and `building details ar`) encoded beside the French branch (`postcode fr: postcode & town`)",
			"wing and building lines printed above the street address",
		],
	},
	MD: {
		approvedAt: "2020-8",
		reviewedAt: "2020-8",
		sampleSize: 10,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "c2089b6067c98668ed550cda67d9c7c83742b9e22fd562107c3711cc02c452ef",
		unexpressed: [
			"building, stairwell, and door joined with commas on the thoroughfare line",
			"telephone number printed below country on `tel no` via `sup del data`",
		],
	},
	MK: {
		approvedAt: "2019-3",
		reviewedAt: "2019-3",
		sampleSize: 62,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "cbbc1e17369f6dd7871afd9280d836a405356a3f51c418702b805ee3c05150da",
		unexpressed: [
			"North Macedonia maps the postal delivery town beside the postcode to `delivery service qualifier` and uses `town` for the settlement line above it",
			"wing, door, and building appended to prem id with `-`, `/`, and a comma on the thoroughfare line",
		],
	},
	MM: {
		approvedAt: null,
		reviewedAt: null,
		sampleSize: 42,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "d373ff2988081295feed3377fa8892254a766254d1266186e0edffa22defee29",
		unexpressed: [
			"SAFD prints `-` for APPROVAL DATE and LAST REVIEWED DATE and defines no `country name` line",
			"Burmese-script parallel lines using the Myanmar comma separator (`၊ `)",
			"source PDF defect: `mmrEn.pdf` prints `sv , Latn` as its Section 3 language and script header",
		],
	},
	MN: {
		approvedAt: "2018-9",
		reviewedAt: "2018-9",
		sampleSize: 48,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "86e32fc2990e1aefd3f527fbbcec32f944316dc0d78c7ddf0ea172c49081f30a",
		unexpressed: [
			"Mongolia maps Ulaanbaatar or aimag beside the postcode to `region lev 1 pos 1`, with district levels 1 through 3 and region levels 2 through 3 above it",
			"source PDF discrepancy: `METADATA` declares `SAMPLE SIZE` 48 while Section 4 prints 46 examples",
		],
	},
	MW: {
		approvedAt: null,
		reviewedAt: null,
		sampleSize: 35,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "1ce0b5a411c49a87ee49b8fa7b44a0d90820fac6807a2cf201fd3b2d5dc8a8fa",
		unexpressed: [
			"SAFD prints `-` for APPROVAL DATE and LAST REVIEWED DATE, and Section 2 lists no national element mappings",
			"door-building line above the street, non-street address line with district lev 2, and supplementary delivery point line",
		],
	},
	MY: {
		approvedAt: "2012-2",
		reviewedAt: "2012-2",
		sampleSize: 51,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "9aa20086c1c723989e7ec763eec303681d2606646ac482afcb97e19dc0c79202",
		unexpressed: [
			"building-floor-door line above the street and milestone thoroughfare variant (`prem id pos 2`)",
			"two district levels printed on separate lines below the street",
		],
	},
	NA: {
		approvedAt: "2014-4",
		reviewedAt: "2013-3",
		sampleSize: 45,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "ca1565a8324a1cee8944e735723be9bfbfac2dcba09856c3be12b1bf044b03ab",
		unexpressed: [
			"building-door line above the street, supplementary mailee lines, two district lines, and post office name (`del serv qualifier`)",
			"source PDF prints `LAST REVIEWED DATE` `2013-3` earlier than `APPROVAL DATE` `2014-4`",
		],
	},
	NL: {
		approvedAt: "2002-11",
		reviewedAt: "2002-11",
		sampleSize: 36,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "0aa06b9da122bd1b50fd5421f6a8fcb52c3fc519e3f71e8422df57d63e53867c",
		unexpressed: [
			"building information line printed above the thoroughfare and extension designation on the thoroughfare line",
			"optional province (`region`) printed in 6 of 36 examples for homonymous towns, whereas PostNL's 2016-5 UPU description prints no province",
			"Section 2 lists no national element mappings",
		],
	},
	NZ: {
		approvedAt: "2004-2",
		reviewedAt: "2013-12",
		sampleSize: 68,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "8d2a30cd4ca826d20c2e2b52ddcfe5202fd357aedd35355285e501c9119b3ed2",
		unexpressed: [
			"compact (`door/prem id`) and composite street lines, plus floor/door/building lines above the street",
			"rural delivery line (`DEL-SERV-QUAL-LINE`) between the street and district",
		],
	},
	OM: {
		approvedAt: "2022-6",
		reviewedAt: "2022-6",
		sampleSize: 28,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "c6b04dda5e3284b9a3cf2b38e1cc19a0a48d8a9f799f17167e75b1486fb7f02c",
		unexpressed: [
			"Oman's SAFD defines P.O. box delivery only and includes no thoroughfare or premise line",
			"telephone number line (`tel no` via `sup del data`) printed between town and country",
		],
	},
	PL: {
		approvedAt: "2012-2",
		reviewedAt: "2015-3",
		sampleSize: 18,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "431f113577df9af90bce5005d9a576605d502f5f09c0ea65b99af4a83b9b3904",
		unexpressed: [
			"rural `town with plot` line (`town & prem id`) and alternate `postcode and post office` line (`postcode & del serv qualifier`)",
		],
	},
	PT: {
		approvedAt: "2008-10",
		reviewedAt: "2014-4",
		sampleSize: 40,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "b571668099e4bbe4b918cf4b340fd949e8dd5b04a224f0ab995737aa314e598e",
		unexpressed: [
			"station (`del serv qualifier`), letter box (`alt del serv`), extension, and sector/quinta (`district lev 2`) lines",
			"building, wing, floor, and door combined on the thoroughfare line",
		],
	},
	QA: {
		approvedAt: "2019-5",
		reviewedAt: "2019-5",
		sampleSize: 40,
		postcode: "absent",
		retrievedAt: "2026-09-30",
		sha256: "525785be77eae2db7a7b0fcfd30ff6b5b7a0205635ff4f191aaa37472f8af681",
		unexpressed: [
			"prem id, the building number, printed on its own line above the street rather than within it",
			"supp DP data, a telephone number printed as an address line",
		],
	},
	RO: {
		approvedAt: "2021-11",
		reviewedAt: "2021-11",
		sampleSize: 38,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "d47fe607c7f3c5536716fc57334ad24aeef027388701fb4035a4efb0a763ad2c",
		unexpressed: [
			"building, wing, stairwell, floor, and door printed on a separate line below the thoroughfare",
			"post office (`del serv qualifier`) line above locality",
		],
	},
	RS: {
		approvedAt: "2012-2",
		reviewedAt: "2015-3",
		sampleSize: 24,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "aec61100d5c3129d1652b035201e2b2f380975dd2bc71027e085a6f04eec5b77",
		unexpressed: [
			"Serbia places the 5-digit postcode and delivery post office inside `del serv qualifier` and puts the 6-digit `PAK` code in `postcode` on the line below",
			"door ind appended with `/` or `door type` (`stan`) on the thoroughfare line",
		],
	},
	SA: {
		approvedAt: "2012-2",
		reviewedAt: "2014-4",
		sampleSize: 31,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "0e345f83ca6ec0af6c9cfc3ad7b23f416bf80d25050c921cb99730cef39e70ee",
		unexpressed: [
			"district appended to the thoroughfare line with `' - '` and unit (`door`) on its own line below",
			"two-part postcode joined with `' - '` (`postcode pos 1 part 1 - postcode pos 1 part 2`) and Section 2 lists no national element mappings",
			"timeliness drift: this 2014-4 SAFD prints `town postcode` on one line and predates Saudi Post's 2025-4 UPU description (`12987` above `RIYADH`), which active rendering keeps",
		],
	},
	SK: {
		approvedAt: "2012-2",
		reviewedAt: "2015-3",
		sampleSize: 31,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "6ddbeaa78e7572fd9253d3f1ebe22127ae3606b98e561ef091c95fadd6f33672",
		unexpressed: [
			"Slovakia maps the postal delivery town beside the postcode to `del serv qualifier` and uses `town` for the settlement above it",
			"conscription and orientation numbers joined with `/` plus comma-separated floor and door on the thoroughfare line",
		],
	},
	TH: {
		approvedAt: "2012-2",
		reviewedAt: "2019-1",
		sampleSize: 27,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "460bc3042931d3e2a7bc253f4729c2f681b2d1f5fb4791bd79c6ca1d2a441189",
		unexpressed: [
			"sub-building, building, post office, lane (`sec thoro`), rural area, and English comma-separated parallel lines",
			"source PDF defect: Thailand's SAFD prints `TEL NO` as `surname` in Section 3 while its examples pass telephone numbers in `supp del point data`",
		],
	},
	TN: {
		approvedAt: "2017-3",
		reviewedAt: "2017-3",
		sampleSize: 44,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "495b6462630024112344964025aa6e7f39aa2618e477221fa160e34607960c90",
		unexpressed: [
			"Arabic branch (`street address AR` and `postcode AR: town & postcode`) encoded beside the French branch (`postcode: postcode & town`)",
			"building and building-details lines printed above the street address",
		],
	},
	TR: {
		approvedAt: "2015-2",
		reviewedAt: "2015-1",
		sampleSize: 35,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "0e745a6f1441070e1ff87703de38e6fd47c018fb6b8bd708051035216a5d7237",
		unexpressed: [
			"slash and non-slash variants for street building/wing/floor/door and for `region lev 2 / region lev 1` on the postcode line",
			"source PDF prints `LAST REVIEWED DATE` `2015-1` earlier than `APPROVAL DATE` `2015-2`",
		],
	},
	TT: {
		approvedAt: "2012-2",
		reviewedAt: "2018-9",
		sampleSize: 13,
		postcode: "after-locality",
		retrievedAt: "2026-09-30",
		sha256: "ade9445dfbc825ce9098d37241782823f9a9d5b657214f305885c1f1e4b68585",
		unexpressed: [
			"district lev 2 pos 1, the sub-community, which has no tag distinct from the community",
			"wing and floor, printed with the building",
		],
	},
	TZ: {
		approvedAt: "2013-4",
		reviewedAt: "2017-5",
		sampleSize: 47,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "b1aff63b6cb605436c8099bdc91eff1404d080fa479a01741e3d4607acc0e475",
		unexpressed: [
			"Tanzania maps the ward/locality beside the postcode to `region lev 3 pos 1`, with optional `region lev 2 pos 1` above `region lev 1 pos 1`",
			"building-door line above the street and two district levels (`district lev 2` on the street line, `district lev 1` below)",
		],
	},
	UA: {
		approvedAt: null,
		reviewedAt: "2015-11",
		sampleSize: 44,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "e41b54461037c098dbb8fe83edd8a56c3d275a4ea1cbd7a19046a37610590d40",
		unexpressed: [
			"SAFD prints `-` for APPROVAL DATE",
			"postcode printed after a comma on the town, post office, or region lev 1 line, plus a separate `Region level2` line",
			"timeliness drift: this 2015-11 SAFD prints `town, postcode` on one line and predates Ukrposhta's 2023-7 UPU description (`KYIV` above `01055`), which active rendering keeps",
		],
	},
	UG: {
		approvedAt: "2012-2",
		reviewedAt: "2015-3",
		sampleSize: 68,
		postcode: "before-locality",
		retrievedAt: "2026-09-30",
		sha256: "2656d3c04a4d8ece291e6b7f3b52543736eb731cb871425ac59764502da2feed",
		unexpressed: [
			"town, which Uganda maps to the village name rather than to the city; its examples print the postcode against `region`, which Uganda maps to the locality",
			"district, the zone name, printed with the premises identifier",
		],
	},
	US: {
		approvedAt: "2002-11",
		reviewedAt: "2014-3",
		sampleSize: 72,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "b4899ea2c4ef5f860e144cdb99900539f6ef0731b6cec592f245091c9d5b9321",
		unexpressed: [
			"ZIP+4 split into `postcode pos 1 part 1 - postcode pos 1 part 2` and two spaces between state and ZIP Code",
			"separate `MAILSTOP-LINE` and `RURAL-ROUTE-LINE` rules",
		],
	},
	UY: {
		approvedAt: "2018-5",
		reviewedAt: "2018-6",
		sampleSize: 22,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "34281062d7d8988202329d8620d72fb23dc520f469f3276e3f269b524b59739f",
		unexpressed: [
			"building address line above the street, supplementary data line below the street, and hyphenated `district lev 2 - district lev 1`",
		],
	},
	UZ: {
		approvedAt: "2015-4",
		reviewedAt: "2018-9",
		sampleSize: 51,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "968d2ecfeccf2d4c03159ec709d4108f49eada91e674ca6d97636077196c5979",
		unexpressed: [
			"parallel Russian and Uzbek thoroughfare and town-premises lines with reversed type/name order",
			"region lev 2 printed on its own line above region lev 1, plus standalone `postcode` line",
		],
	},
	VC: {
		approvedAt: "2021-10",
		reviewedAt: "2021-10",
		sampleSize: 7,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "6b86ec08b6fdbb521244d70dc5f51f0d579042ffc9bb2824e1f9f3509811c703",
		unexpressed: [
			"thoroughfare line defines `thoro` with no separate `prem id` element",
			"delivery service qualifier (`post office`) line printed between district and P.O. box",
		],
	},
	VE: {
		approvedAt: "2004-2",
		reviewedAt: "2004-2",
		sampleSize: 50,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "9a2b54f65372220b8b6b3f0638dfcf58ef796ed4b436326dc517cefd741a2f58",
		unexpressed: [
			"three district levels, supplementary lines, and building/wing/floor/door lines below the street",
			"Section 2 lists no national element mappings",
		],
	},
	VN: {
		approvedAt: "2012-2",
		reviewedAt: "2015-4",
		sampleSize: 32,
		postcode: "absent",
		retrievedAt: "2026-12-11",
		sha256: "ceea10188536d5c289121cd32c30ea3ff812b67fd5b772a6ba489e9fe92fdd47",
		unexpressed: [
			"timeliness drift: this 2015-4 SAFD defines no postcode element and predates Vietnam Post's 2021-5 UPU description (`HANOI 11517`), which active rendering keeps",
			"building and complex lines above the street, tertiary/secondary thoroughfares, and `region lev 3, region lev 2` above `region lev 1`",
		],
	},
	ZA: {
		approvedAt: "2008-10",
		reviewedAt: "2012-1",
		sampleSize: 63,
		postcode: "after-locality",
		retrievedAt: "2026-12-11",
		sha256: "fe142ee08601b5cb1d514b127540b5111c2980fd12a4c9dc6289e6f603a9bae3",
		unexpressed: [
			"building/construction line above the thoroughfare and post office (`del serv qualifier`) line below town",
			"Section 2 lists no national element mappings",
		],
	},
	ZM: {
		approvedAt: "2012-2",
		reviewedAt: "2012-2",
		sampleSize: 90,
		postcode: "before-locality",
		retrievedAt: "2026-12-11",
		sha256: "b5f98bdab503f3466f5644054768466ad758239e79f0d4ffbb86a138751fe20d",
		unexpressed: [
			"postal agency (`alt del serv`), door-building, non-street plot (`district lev 2`), and dual-district (`district lev 1` & `district lev 3`) lines",
		],
	},
	ZW: {
		approvedAt: "2015-4",
		reviewedAt: "2015-4",
		sampleSize: 0,
		postcode: "absent",
		retrievedAt: "2026-09-30",
		sha256: "05ae499916d9f279a4a224ac50fb6b907e21104fdf0089f6d78b48e504361f6f",
		unexpressed: [
			"district lev 1 pos 2, a second district position beneath the first",
			"street no pos 2, a rural plot number printed on its own line",
			"del serv qual, the post office name",
		],
	},
}
