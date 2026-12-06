---
summary: New Zealand addresses put the unit and house number before the street name, include a suburb line above the town, and place a four-digit postcode after the town without a region abbreviation.
sample:
  house_number: "236"
  street: "Majoribanks Street"
  dependent_locality: "Mount Victoria"
  locality: "Wellington"
  postcode: "6011"
---

## Local addressing customs

New Zealand Post prints the street line first, followed by the suburb (`Mount Victoria`) on its own line, and closes with the town or city and four-digit postcode (`WELLINGTON 6011`). Unlike Australia or the United States, New Zealand domestic mail omits state or region abbreviations.

Rural properties include a Rural Delivery line (`RD 2`) between the street and the town line (`287 Guy Road / RD 2 / KAIAPOI 7692`). Sub-premises use `Unit`, `Flat`, or slash notation ahead of the street number (`2/236 Majoribanks Street`).

## Language and formatting quirks

Suburb names disambiguate urban delivery because multiple suburbs inside Auckland, Wellington, or Christchurch can share identical street names. Te reo Māori place and street names appear with macrons (`ā, ē, ī, ō, ū`) as well as ASCII equivalents.

Four-digit postcodes share syntax with Australia, Austria, Belgium, Denmark, Norway, and Switzerland. In Mailwoman's August 2026 open-truth three-arm comparison, the New Zealand group (57 rows) showed a +24.6 percentage-point lead for Mailwoman 9.1.0 over Pelias at 1, 5, and 25 km.

## Open geographic data

Land Information New Zealand (LINZ) publishes nationwide open street address points under a permissive license alongside OpenStreetMap. Mailwoman guarantees locality-depth support for `en-Latn` input in New Zealand and includes `NZ` in the `osm-address-points` build recipe.
