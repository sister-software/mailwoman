---
summary: Canadian addresses place the unit prefix and civic number before the street, use two-letter province codes, and pair English and French street conventions with six-character alphanumeric postcodes in ANA NAN format.
sample:
  house_number: "111"
  street: "Wellington Street"
  locality: "Ottawa"
  region: "ON"
  postcode: "K1A 0A6"
relatedResearch:
  - title: "843,000 postcodes and no Canada"
    to: "/research/843000-postcodes-and-no-canada"
---

## Local addressing customs

Canada Post formats civic addresses with the unit and house number before the street name, followed on the last domestic line by the municipality, the two-letter province or territory abbreviation (`ON`, `QC`, `BC`), two spaces, and the six-character postcode (`K1A 0A6`).

Apartment and suite numbers frequently appear as a hyphenated prefix ahead of the civic number (`101-123 Main St`) rather than a trailing `Apt` token. Rural routes (`RR 2`), station designators (`STN MAIN`), and PO Boxes remain in active postal use.

## Language and formatting quirks

Canada mixes two street grammars inside one country. English-language streets put the street type at the end (`Wellington Street`, `Yonge St N`), while French-language streets in Quebec and bilingual regions place the street type before the name (`Rue Sainte-Catherine Ouest`, `Boulevard René-Lévesque`).

Every Canadian postcode uses alternating letters and digits (`ANA NAN`), split into a Forward Sortation Area (first three characters) and a Local Delivery Unit (last three characters). The `ANA NAN` shape doesn't collide with US ZIP Codes or UK postcodes, making valid Canadian postcodes strong country signals.

## Open geographic data

OpenStreetMap and Statistics Canada's Open Database of Addresses (ODA) supply open Canadian civic points. Mailwoman's `osm-address-points` recipe lists Canada as an eligible country for local address-point builds alongside the global candidate bundle.
