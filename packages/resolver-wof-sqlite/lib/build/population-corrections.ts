// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

/**
 * @file Populations the gazetteer records at a fraction of their size, corrected against the record's own concordance.
 *
 *   This file records corrections for review. The build must not rewrite populations from a
 *   same-name-parent ratio. The detector cannot distinguish a district's mis-recorded namesake
 *   city from a small village with the district name. Both places are real.
 *
 *   Each entry identifies one row that a reviewer checked against a second source.
 *   The row's own `gn:id` must agree with the coordinates. The GeoNames record must identify the same place.
 *
 *   The correction applies to the candidate artifact rather than the admin gazetteer.
 *   `place_population` in `admin-global-priority.db` still stores the WOF figure, so a reader going
 *   there sees WOF's value and a reader going to `candidate.db` sees the corroborated number. The
 *   admin database is a transcription of its source, so correcting it there would make the
 *   transcription disagree with what it transcribes.
 */

/**
 * One corrected population, with what corroborates it.
 */
export interface PopulationCorrection {
	/**
	 * The GeoNames id from the WOF record's own `concordances` row, when present.
	 *
	 * Records without a `gn:id` concordance identify their Wikidata QID or HASC code in `note`.
	 */
	geonamesID?: string
	population: number
	/**
	 * What the gazetteer recorded, kept so a reader can see the size of the
	 * disagreement without opening the artifact.
	 */
	recorded: number
	/**
	 * The place and the reviewer's reading.
	 */
	note: string
}

/**
 * WOF id → the corrected population.
 *
 * Each entry was checked against the record's own concordance (`gn:id`, `wd:id`, or `hasc:id`)
 * and official national census figures (GeoNames, Chile Censo 2017, NSO Mongolia 2020 Census).
 * Another correction requires the same review.
 */
export const POPULATION_CORRECTIONS: Readonly<Record<number, PopulationCorrection>> = {
	101_922_341: {
		geonamesID: "284315",
		population: 29_019,
		recorded: 0,
		note:
			"Bethlehem (Beit Lahm), West Bank (`PS`). The WOF record sits at 31.706 / 35.204 with no `wof:population` " +
			"or `gn:population` (`qs:pop: 0`). GeoNames 284315 (listed in the record's own `gn:id` concordance) " +
			"sits at 31.705 / 35.204, about 146 m away, classed `PPLA2`, with population 29,019.",
	},
	102_030_887: {
		geonamesID: "1278149",
		population: 1_175_116,
		recorded: 19_172,
		note:
			"Aurangabad (Chhatrapati Sambhaji Nagar), Maharashtra. The WOF record sits at 19.870 / 75.349 and GeoNames " +
			"1278149 (listed in the record's own concordance) sits at 19.878 / 75.342, about 1 km apart, classed " +
			"`PPLA2`. WOF's 19,172 against its parent district's 3,701,282 is the 193x ratio that surfaced it. The " +
			"corroborated figure makes the city 32% of its district rather than 0.5% of it.",
	},
	// Santiago Metropolitan Region comunas (`CL`): WOF omits population on these urban comunas.
	// Without them, rural hamlets with populations under 200
	// (Providencia pop 123, Las Condes pop 49) outrank them.
	// Counts come from Chile Censo de Población y Vivienda 2017.
	102_017_173: {
		geonamesID: "3875139",
		population: 142_079,
		recorded: 0,
		note: "Providencia locality, Santiago (`CL`), `wd:Q51587`, `gn:3875139`. Chile Censo 2017 comuna population: 142,079.",
	},
	890_517_629: {
		geonamesID: "8261414",
		population: 142_079,
		recorded: 0,
		note: "Providencia localadmin, Santiago (`CL`), `gn:8261414`. Chile Censo 2017 comuna population: 142,079.",
	},
	102_017_517: {
		geonamesID: "3884448",
		population: 294_838,
		recorded: 0,
		note: "Las Condes locality, Santiago (`CL`), `wd:Q14484`, `gn:3884448`. Chile Censo 2017 comuna population: 294,838.",
	},
	890_518_051: {
		geonamesID: "8261428",
		population: 294_838,
		recorded: 0,
		note: "Las Condes localadmin, Santiago (`CL`), `wd:Q14484`, `gn:8261428`. Chile Censo 2017 comuna population: 294,838.",
	},
	102_017_409: {
		geonamesID: "3880980",
		population: 521_627,
		recorded: 0,
		note: "Maipú locality, Santiago (`CL`), `wd:Q16918`, `gn:3880980` (GeoNames 503,635). Chile Censo 2017 comuna population: 521,627.",
	},
	890_517_577: {
		population: 521_627,
		recorded: 0,
		note: "Maipú localadmin, Santiago (`CL`), parent `county:Santiago` (102063117). Chile Censo 2017 comuna population: 521,627.",
	},
	102_017_557: {
		geonamesID: "3885937",
		population: 366_916,
		recorded: 0,
		note: "La Florida locality, Santiago (`CL`), `wd:Q14460`, `gn:3885937`. Chile Censo 2017 comuna population: 366,916.",
	},
	890_518_177: {
		geonamesID: "8261405",
		population: 366_916,
		recorded: 0,
		note: "La Florida localadmin, Santiago (`CL`), `gn:8261405`. Chile Censo 2017 comuna population: 366,916.",
	},
	102_017_247: {
		geonamesID: "3876682",
		population: 241_599,
		recorded: 0,
		note: "Peñalolén locality, Santiago (`CL`), `wd:Q51100`, `gn:3876682`. Chile Censo 2017 and GeoNames population: 241,599.",
	},
	102_018_223: {
		geonamesID: "8261436",
		population: 230_293,
		recorded: 0,
		note: "Pudahuel locality, Santiago (`CL`), `wd:Q51591`, `gn:8261436`. Chile Censo 2017 comuna population: 230,293.",
	},
	890_517_965: {
		population: 230_293,
		recorded: 0,
		note: "Pudahuel localadmin, Santiago (`CL`), `wd:Q51591`. Chile Censo 2017 comuna population: 230,293.",
	},
	102_017_087: {
		geonamesID: "3874212",
		population: 210_410,
		recorded: 0,
		note: "Quilicura locality, Santiago (`CL`), `wd:Q51612`, `gn:3874212`. Chile Censo 2017 and GeoNames population: 210,410.",
	},
	890_517_991: {
		geonamesID: "8261431",
		population: 210_410,
		recorded: 0,
		note: "Quilicura localadmin, Santiago (`CL`), `wd:Q51612`, `gn:8261431`. Chile Censo 2017 comuna population: 210,410.",
	},
	1_108_980_381: {
		geonamesID: "3878431",
		population: 208_237,
		recorded: 0,
		note: "Ñuñoa locality, Santiago (`CL`), `wd:Q201076`, `gn:3878431`. Chile Censo 2017 comuna population: 208,237.",
	},
	890_518_053: {
		geonamesID: "8261178",
		population: 208_237,
		recorded: 0,
		note: "Ñuñoa localadmin, Santiago (`CL`), `wd:Q201076`, `gn:8261178`. Chile Censo 2017 comuna population: 208,237.",
	},
	102_017_041: {
		geonamesID: "7114244",
		population: 157_851,
		recorded: 0,
		note: "Recoleta locality, Santiago (`CL`), `wd:Q56117`, `gn:7114244`. Chile Censo 2017 comuna population: 157,851.",
	},
	890_518_423: {
		geonamesID: "8261417",
		population: 157_851,
		recorded: 0,
		note: "Recoleta localadmin, Santiago (`CL`), `gn:8261417`. Chile Censo 2017 comuna population: 157,851.",
	},
	102_017_035: {
		geonamesID: "3873454",
		population: 147_151,
		recorded: 0,
		note: "Renca locality, Santiago (`CL`), `wd:Q56119`, `gn:3873454`. Chile Censo 2017 and GeoNames population: 147,151.",
	},
	890_518_451: {
		geonamesID: "8261418",
		population: 147_151,
		recorded: 0,
		note: "Renca localadmin, Santiago (`CL`), `wd:Q56119`, `gn:8261418`. Chile Censo 2017 comuna population: 147,151.",
	},
	102_017_415: {
		geonamesID: "3881068",
		population: 116_534,
		recorded: 0,
		note: "Macul locality, Santiago (`CL`), `wd:Q16916`, `gn:3881068`. Chile Censo 2017 comuna population: 116,534.",
	},
	890_518_057: {
		geonamesID: "8261194",
		population: 116_534,
		recorded: 0,
		note: "Macul localadmin, Santiago (`CL`), `wd:Q16916`, `gn:8261194`. Chile Censo 2017 comuna population: 116,534.",
	},
	102_017_463: {
		geonamesID: "3882797",
		population: 105_833,
		recorded: 0,
		note: "Lo Barnechea locality, Santiago (`CL`), `wd:Q14502`, `gn:3882797`. Chile Censo 2017 comuna population: 105,833.",
	},
	890_518_055: {
		geonamesID: "8261390",
		population: 105_833,
		recorded: 0,
		note: "Lo Barnechea localadmin, Santiago (`CL`), `wd:Q14502`, `gn:8261390`. Chile Censo 2017 comuna population: 105,833.",
	},
	102_017_521: {
		geonamesID: "3884806",
		population: 92_787,
		recorded: 0,
		note: "La Reina locality, Santiago (`CL`), `wd:Q14466`, `gn:3884806`. Chile Censo 2017 comuna population: 92,787.",
	},
	890_518_049: {
		geonamesID: "8261410",
		population: 92_787,
		recorded: 0,
		note: "La Reina localadmin, Santiago (`CL`), `wd:Q14466`, `gn:8261410`. Chile Censo 2017 comuna population: 92,787.",
	},
	102_016_799: {
		geonamesID: "3868044",
		population: 85_384,
		recorded: 0,
		note: "Vitacura locality, Santiago (`CL`), `wd:Q201036`, `gn:3868044`. Chile Censo 2017 comuna population: 85,384.",
	},
	890_518_085: {
		geonamesID: "8261380",
		population: 85_384,
		recorded: 0,
		note: "Vitacura localadmin, Santiago (`CL`), `wd:Q201036`, `gn:8261380`. Chile Censo 2017 comuna population: 85,384.",
	},
	// Ulaanbaatar municipal districts (`MN`, düüreg counties under region 85674783): WOF omits population,
	// letting rural namesakes (such as Bayanzürkh in Hövsgöl and Sükhbaatar in Selenge) tie or outrank them.
	// Counts come from the NSO Mongolia 2020 National Population and Housing Census.
	1_092_034_375: {
		population: 367_679,
		recorded: 0,
		note: "Bayanzürkh (`Bayanzu'rx`) county, Ulaanbaatar (`MN`), parent `region:Ulaanbaatar` (85674783). NSO Mongolia 2020 Census: 367,679.",
	},
	1_092_041_323: {
		population: 335_703,
		recorded: 0,
		note: "Songinokhairkhan (`Songinoxairxan`) county, Ulaanbaatar (`MN`), `hasc:MN.UB.SO`. NSO Mongolia 2020 Census: 335,703.",
	},
	1_092_043_073: {
		population: 195_927,
		recorded: 0,
		note: "Khan-Uul (`Xan-Uul`) county, Ulaanbaatar (`MN`), `hasc:MN.UB.KH`. NSO Mongolia 2020 Census: 195,927.",
	},
	1_092_041_521: {
		population: 144_616,
		recorded: 0,
		note: "Sükhbaatar (`Su'xbaatar`) county, Ulaanbaatar (`MN`), `hasc:MN.UB.SU`. NSO Mongolia 2020 Census: 144,616.",
	},
	1_092_039_163: {
		geonamesID: "2029901",
		population: 39_579,
		recorded: 0,
		note: "Nalaikh (`Nalaix`) county, Ulaanbaatar (`MN`), `hasc:MN.UB.NA`. GeoNames 2029901 population: 39,579.",
	},
}
