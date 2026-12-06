---
summary: Australian addresses place the unit and house number before the street name and close with the suburb, state or territory abbreviation, and four-digit postcode on one uppercase line.
sample:
  unit: "Unit 2"
  house_number: "45"
  street: "George Street"
  locality: "Sydney"
  region: "NSW"
  postcode: "2000"
---

## Local addressing customs

Australia Post prints the suburb or locality, the two- or three-letter state or territory abbreviation (`NSW`, `VIC`, `QLD`, `WA`, `SA`, `TAS`, `ACT`, `NT`), and the four-digit postcode on the final domestic line without commas (`SYDNEY NSW 2000`).

Sub-premises appear either with a designator (`Unit 2`, `Suite 5`, `Level 3`) or in compact slash form ahead of the street number (`2/45 George Street`). Rural properties use lot numbers (`Lot 14`) or Rural Mail Bag (`RMB`) designations.

## Language and formatting quirks

Slash notation (`2/45`) denotes unit 2 at street number 45 rather than a street-number range, whereas hyphenated forms (`45-47 George Street`) denote a multi-number frontage. Parsers that treat `/` as a range separator mislabel Australian unit numbers.

Four-digit postcodes share syntax with Austria, Belgium, Denmark, New Zealand, Norway, and Switzerland. The state abbreviation or country context separates Australian codes from European four-digit systems.

## Open geographic data

Australia publishes the open Geocoded National Address File (G-NAF) alongside OpenStreetMap coverage. Mailwoman guarantees locality-depth support for `en-Latn` input in Australia and renders Australia Post conventions from its codex.
