---
summary: Dutch addresses place the house number and suffix after the street name and print a six-character alphanumeric postcode (four digits and two letters) ahead of the city.
sample:
  street: "Drieslag"
  house_number: "5-1"
  postcode: "6832 AM"
  locality: "Arnhem"
---

## Local addressing customs

PostNL places the street name before the house number and any letter or numeric addition (`Drieslag 5-1`, `Keizersgracht 120A`), followed by the six-character postcode (`6832 AM`) and the locality name in capitals (`ARNHEM`). Formal PostNL formatting places two spaces between the postcode and city, though everyday input uses one space.

PO boxes use `Postbus` followed by the box number in place of a street line (`Postbus 278`). Provinces aren't printed on domestic postal addresses.

## Language and formatting quirks

Dutch postcodes follow `[1-9]\d{3} [A-Z]{2}` while excluding the letter combinations `SS`, `SD`, and `SA`. Together with a house number, a Dutch postcode identifies an exact building or narrow street segment. Writers alternate between spaced (`6832 AM`) and glued (`6832AM`) forms.

Because the four-digit plus two-letter form is structurally distinct from neighboring European numeric codes, a valid Dutch postcode is a strong country signal (apart from rare overlaps with trailing US state abbreviations in unsegmented text).

## Open geographic data

The Netherlands publishes its national Basisregistratie Adressen en Gebouwen (BAG) with nationwide building coordinates alongside OpenStreetMap. Mailwoman guarantees locality-depth support for `nl-Latn` input in the Netherlands and includes `NL` in the `osm-address-points` build recipe.
