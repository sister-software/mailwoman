// SPDX-FileCopyrightText: Teffen Ellis and Mailwoman contributors
// SPDX-License-Identifier: AGPL-3.0-only OR LicenseRef-Commercial

import { AddressLifecycleStatus } from "@mailwoman/core/resolver"
import { writeLocalTextFile } from "@mailwoman/platform-node/fs/writers"
import { stringifyJSON } from "@mailwoman/sdk/values/json"
import { describe, expect, it } from "vitest"

import {
	FBIH_INSPIRE_ADDRESS_SOURCE,
	fbihINSPIREAddressRecord,
	fbihINSPIRECSVRowToAddressRecord,
	FBiHINSPIREFormat,
	parseFBiHINSPIREGeoJSON,
	parseFBiHINSPIREGML,
	readFBiHINSPIREAddressRecords,
} from "#sdk/ba/address-records/fbih-inspire"
import { useScratchDir } from "#tools/test-kit"

const scratch = useScratchDir("fbih-inspire-ba")

const SAMPLE_GML = `<?xml version="1.0" encoding="UTF-8"?>
<wfs:FeatureCollection xmlns:wfs="http://www.opengis.net/wfs/2.0"
  xmlns:ad="http://inspire.ec.europa.eu/schemas/ad/4.0"
  xmlns:base="http://inspire.ec.europa.eu/schemas/base/3.3"
  xmlns:gn="http://inspire.ec.europa.eu/schemas/gn/4.0"
  xmlns:gml="http://www.opengis.net/gml/3.2">
  <wfs:member>
    <ad:Address gml:id="BA.FGU.AD.1">
      <ad:inspireId>
        <base:Identifier>
          <base:localId>FBIH-71000-001</base:localId>
          <base:namespace>BA.FGU.AD</base:namespace>
        </base:Identifier>
      </ad:inspireId>
      <ad:position>
        <ad:GeographicPosition>
          <ad:geometry>
            <gml:Point srsName="urn:ogc:def:crs:EPSG::4326">
              <gml:pos>43.858891 18.422731</gml:pos>
            </gml:Point>
          </ad:geometry>
          <ad:specification>entrance</ad:specification>
        </ad:GeographicPosition>
      </ad:position>
      <ad:status>current</ad:status>
      <ad:locator>
        <ad:AddressLocator>
          <ad:designator>
            <ad:LocatorDesignator>
              <ad:designator>9A</ad:designator>
            </ad:LocatorDesignator>
          </ad:designator>
        </ad:AddressLocator>
      </ad:locator>
      <ad:component>
        <ad:ThoroughfareName>
          <ad:name><gn:GeographicalName><gn:spelling><gn:SpellingOfName><gn:text>Ferhadija</gn:text></gn:SpellingOfName></gn:spelling></gn:GeographicalName></ad:name>
        </ad:ThoroughfareName>
      </ad:component>
      <ad:component>
        <ad:PostalDescriptor>
          <ad:postCode>71000</ad:postCode>
        </ad:PostalDescriptor>
      </ad:component>
      <ad:component>
        <ad:AddressAreaName>
          <ad:name><gn:GeographicalName><gn:spelling><gn:SpellingOfName><gn:text>Sarajevo</gn:text></gn:SpellingOfName></gn:spelling></gn:GeographicalName></ad:name>
        </ad:AddressAreaName>
      </ad:component>
      <ad:component>
        <ad:AdminUnitName>
          <ad:name><gn:GeographicalName><gn:spelling><gn:SpellingOfName><gn:text>Stari Grad Sarajevo</gn:text></gn:SpellingOfName></gn:spelling></gn:GeographicalName></ad:name>
        </ad:AdminUnitName>
      </ad:component>
      <ad:component>
        <ad:AdminUnitName>
          <ad:name><gn:GeographicalName><gn:spelling><gn:SpellingOfName><gn:text>Kanton Sarajevo</gn:text></gn:SpellingOfName></gn:spelling></gn:GeographicalName></ad:name>
        </ad:AdminUnitName>
      </ad:component>
    </ad:Address>
  </wfs:member>
  <wfs:member>
    <ad:Address gml:id="BA.FGU.AD.2">
      <ad:inspireId><base:Identifier><base:localId>FBIH-88000-002</base:localId></base:Identifier></ad:inspireId>
      <ad:position>
        <ad:GeographicPosition>
          <ad:geometry>
            <gml:Point srsName="http://www.opengis.net/def/crs/OGC/1.3/CRS84">
              <gml:pos>17.807758 43.343775</gml:pos>
            </gml:Point>
          </ad:geometry>
          <ad:specification>building</ad:specification>
        </ad:GeographicPosition>
      </ad:position>
      <ad:status>retired</ad:status>
      <ad:locator><ad:designator>14</ad:designator></ad:locator>
      <ad:component><ad:ThoroughfareName><gn:text>Braće Fejića</gn:text></ad:ThoroughfareName></ad:component>
      <ad:component><ad:PostalDescriptor><ad:postCode>88000</ad:postCode></ad:PostalDescriptor></ad:component>
      <ad:component><ad:AddressAreaName><gn:text>Mostar</gn:text></ad:AddressAreaName></ad:component>
    </ad:Address>
  </wfs:member>
</wfs:FeatureCollection>`

describe("FBiH INSPIRE address-record parser (BA)", () => {
	it("parses INSPIRE GML respecting EPSG:4326 (lat, lon) and CRS84 (lon, lat) axis orders", () => {
		const records = [...parseFBiHINSPIREGML(SAMPLE_GML)]

		expect(records).toHaveLength(2)

		const [sarajevo, mostar] = records

		expect(sarajevo).toMatchObject({
			source: FBIH_INSPIRE_ADDRESS_SOURCE,
			sourceRecordID: "FBIH-71000-001",
			country: "BA",
			subdivision: "BA-BIH",
			number: "9a",
			streetRaw: "Ferhadija",
			postcode: "71000",
			placement: "entrance",
			authority: "FGU FBiH",
			status: AddressLifecycleStatus.Current,
		})

		expect(sarajevo!.lat).toBeCloseTo(43.858891, 6)
		expect(sarajevo!.lon).toBeCloseTo(18.422731, 6)

		expect(sarajevo!.names.map((n) => `${n.level}:${n.value}`)).toEqual([
			"locality:Sarajevo",
			"subregion:Stari Grad Sarajevo",
			"region:Kanton Sarajevo",
		])

		expect(mostar).toMatchObject({
			sourceRecordID: "FBIH-88000-002",
			country: "BA",
			number: "14",
			streetRaw: "Braće Fejića",
			postcode: "88000",
			placement: "building",
			status: AddressLifecycleStatus.Retired,
		})

		expect(mostar!.lat).toBeCloseTo(43.343775, 6)
		expect(mostar!.lon).toBeCloseTo(17.807758, 6)
	})

	it("parses GeoJSON FeatureCollections with historical street aliases and Bosnian diacritics", () => {
		const collection = {
			type: "FeatureCollection",
			features: [
				{
					type: "Feature",
					id: "FBIH-75000-003",
					geometry: { type: "Point", coordinates: [18.67335, 44.53842] },
					properties: {
						naziv_ulice: "Turalibegova",
						stari_naziv: "Maršala Tita",
						kucni_broj: "22",
						postanski_broj: "75000",
						naselje: "Tuzla",
						opcina: "Tuzla",
						kanton: "Tuzlanski kanton",
						sifra_opcine: "11053",
						placement: "rooftop",
					},
				},
				{
					type: "Feature",
					geometry: { type: "Point", coordinates: [0, 0] },
					properties: { naziv_ulice: "Invalid", kucni_broj: "1" },
				},
			],
		}

		const records = [...parseFBiHINSPIREGeoJSON(collection)]

		expect(records).toHaveLength(1)

		expect(records[0]).toMatchObject({
			sourceRecordID: "FBIH-75000-003",
			country: "BA",
			subdivision: "BA-BIH",
			number: "22",
			streetRaw: "Turalibegova",
			postcode: "75000",
			adminCode: "11053",
			placement: "rooftop",
			streetAliases: [
				{
					name: "Maršala Tita",
					status: AddressLifecycleStatus.Historical,
					supersededBy: "Turalibegova",
				},
			],
		})
	})

	it("streams GML, GeoJSON, and CSV files from disk and honors limit", async () => {
		const gmlPath = scratch.path("fbih.gml")
		const geojsonPath = scratch.path("fbih.geojson")
		const csvPath = scratch.path("fbih.csv")

		await writeLocalTextFile(SAMPLE_GML, gmlPath)

		await writeLocalTextFile(
			stringifyJSON({
				type: "FeatureCollection",
				features: [
					{
						type: "Feature",
						geometry: { type: "Point", coordinates: [18.413076, 43.856259] },
						properties: {
							localId: "FBIH-71000-010",
							thoroughfare: "Zmaja od Bosne",
							designator: "8",
							postCode: "71000",
							locality: "Sarajevo",
						},
					},
				],
			}),
			geojsonPath
		)

		await writeLocalTextFile(
			[
				"localId,thoroughfare,designator,postCode,locality,municipality,canton,lat,lon",
				"FBIH-72000-020,Školska,10,72000,Zenica,Zenica,Zeničko-dobojski kanton,44.20169,17.90397",
				"FBIH-72000-021,Školska,12,72000,Zenica,Zenica,Zeničko-dobojski kanton,44.20185,17.90412",
			].join("\n"),
			csvPath
		)

		const fromGML = await Array.fromAsync(readFBiHINSPIREAddressRecords(gmlPath, { limit: 1 }))
		const fromGeoJSON = await Array.fromAsync(readFBiHINSPIREAddressRecords(geojsonPath))

		const fromCSV = await Array.fromAsync(readFBiHINSPIREAddressRecords(csvPath, { format: FBiHINSPIREFormat.CSV }))

		expect(fromGML).toHaveLength(1)
		expect(fromGML[0]?.sourceRecordID).toBe("FBIH-71000-001")

		expect(fromGeoJSON).toHaveLength(1)
		expect(fromGeoJSON[0]?.streetRaw).toBe("Zmaja od Bosne")

		expect(fromCSV).toHaveLength(2)
		expect(fromCSV[0]?.streetRaw).toBe("Školska")
		expect(fromCSV[0]?.postcode).toBe("72000")
	})

	it("rejects records missing required street, designator, or valid coordinates", () => {
		expect(fbihINSPIREAddressRecord({ thoroughfare: "", designator: "1", lat: 43.85, lon: 18.42 })).toBeNull()
		expect(fbihINSPIREAddressRecord({ thoroughfare: "Ferhadija", designator: "", lat: 43.85, lon: 18.42 })).toBeNull()
		expect(fbihINSPIREAddressRecord({ thoroughfare: "Ferhadija", designator: "1", lat: 0, lon: 0 })).toBeNull()
		expect(fbihINSPIRECSVRowToAddressRecord({ thoroughfare: "Ferhadija", designator: "1" })).toBeNull()
	})
})
