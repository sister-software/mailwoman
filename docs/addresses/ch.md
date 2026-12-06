---
summary: Swiss addresses combine German, French, and Italian street grammars, place the house number after the street, and print a four-digit postcode (with an optional CH- prefix on international mail) before the locality.
sample:
  street: "Solothurnerstrasse"
  house_number: "28"
  postcode: "2544"
  locality: "Bettlach"
---

## Local addressing customs

Swiss Post formats domestic delivery lines with the street name and house number first, followed by the four-digit postcode (`Postleitzahl` / `NPA`) and locality (`2544 BETTLACH`). When two localities share a name across cantons, Swiss Post appends the two-letter canton code after the town (`1556 CERNIAZ VD`).

Large cities with multiple delivery offices print a post-office district number after the city (`1211 GENEVA 6`). PO boxes appear below the street line as `Postfach`, `Case postale`, or `Casella postale`.

## Language and formatting quirks

Swiss German orthography writes `ss` rather than `ß` (`Solothurnerstrasse`, never `Solothurnerstraße`). Street-type placement shifts across language regions: trailing compound suffixes in German (`Bahnhofstrasse`), leading thoroughfare words in French (`Rue de Bourgogne`) and Italian (`Via Nassa`).

International mail may prefix the four-digit code with `CH-` (`CH-2544`). Bare four-digit Swiss postcodes collide with Austria, Belgium, Denmark, Norway, Australia, and New Zealand without country context.

## Open geographic data

Swisstopo publishes the official Swiss building and address register (`Amtliches Gebäude- und Wohnungsregister`) as open data alongside OpenStreetMap. Mailwoman guarantees locality-depth support for `de-Latn` input in Switzerland.
