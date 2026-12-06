---
summary: French addresses follow AFNOR NF Z 10-011 with six structured lines, place the house number and repetition index before leading street-type words, and use five-digit Codes Postaux plus CEDEX codes for high-volume mailers.
sample:
  house_number: "12"
  street: "Rue de Rivoli"
  postcode: "75004"
  locality: "Paris"
relatedResearch:
  - title: "Does a postcode know what country it's in?"
    to: "/research/2026/06/03/does-a-postcode-know-what-country-its-in"
---

## Local addressing customs

La Poste and AFNOR NF Z 10-011 structure French mail into up to six lines: recipient, internal delivery point (apartment or floor), building or entrance, street number and thoroughfare, special mention or rural hamlet (`lieu-dit`) or `BP` box, and the five-digit `Code Postal` followed by the commune in uppercase.

High-volume recipients and public offices use `CEDEX` (`Courrier d'Entreprise à Distribution Exceptionnelle`) after the locality name. A `CEDEX` code routes mail to a dedicated sorting center rather than a physical street block.

## Language and formatting quirks

House numbers precede the thoroughfare and can include Latin repetition indices (`bis`, `ter`, `quater`) such as `12 bis Rue de la Paix`. Street types appear at the start of the street name (`Rue`, `Avenue`, `Boulevard`, `Allée`, `Place`, `Impasse`) rather than as trailing suffixes.

The first two digits of a `Code Postal` identify the department (or three digits for overseas departments such as `974`). Because the five-digit shape matches US, German, and Spanish postcodes, bare codes require country context.

## Open geographic data

France publishes the open Base Adresse Nationale (BAN) with nationwide rooftop coordinates. Mailwoman distributes a dedicated `fr` BAN rooftop bundle in its published registry and guarantees address-point depth for `fr-Latn` input in France.
