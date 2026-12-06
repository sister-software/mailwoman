---
summary: German addresses place the house number after the street name, put the five-digit Postleitzahl ahead of the locality, and use Packstation routing for automated parcel lockers.
sample:
  street: "Wacholderweg"
  house_number: "52a"
  postcode: "26133"
  locality: "Oldenburg"
relatedResearch:
  - title: "Does a postcode know what country it's in?"
    to: "/research/2026/06/03/does-a-postcode-know-what-country-its-in"
---

## Local addressing customs

Deutsche Post formats domestic addresses with the street name followed by the house number (including letter suffixes or ranges such as `52a` or `12-14`), followed on the next line by the five-digit `Postleitzahl` and the locality name. Federal states (`Bundesländer`) aren't printed on domestic postal lines.

Automated parcel delivery uses `Packstation` plus a locker number in place of a street line, paired with the recipient's `Postnummer` on the line above. Post office boxes appear as `Postfach` followed by a number.

## Language and formatting quirks

Compound street names frequently join the thoroughfare type directly onto the root word (`Hauptstraße`, `Bahnhofplatz`, `Lindenweg`) rather than separating it with a space. Writers abbreviate `Straße` as `Str.` and alternate between `ß` and `ss`, or umlauts (`ä`, `ö`, `ü`) and ASCII digraphs (`ae`, `oe`, `ue`).

International mail sometimes prefixes the five-digit code with `D-` (`D-26133`). Bare five-digit German postcodes share syntax with US, French, Spanish, and Italian codes, so country context remains essential when validating bare codes.

## Open geographic data

OpenStreetMap and state-level open cadastral feeds provide street and building data across Germany. Mailwoman's `osm-address-points` recipe supports building local German address points alongside the global candidate database.
