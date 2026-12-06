---
summary: United Kingdom addresses place the house number or building name before the street, print the post town in capitals, and end with an alphanumeric outward-and-inward postcode that narrows delivery to a single street side or large building.
sample:
  house_number: "10"
  street: "Downing Street"
  locality: "London"
  postcode: "SW1A 2AA"
relatedResearch:
  - title: "Does a postcode know what country it's in?"
    to: "/research/2026/06/03/does-a-postcode-know-what-country-its-in"
---

## Local addressing customs

Royal Mail formats domestic lines from premise up to post town and postcode. Rural properties, historic cottages, and commercial premises frequently use a building name without a street number, and sometimes omit a thoroughfare name entirely.

The post town is the routing anchor rather than the ceremonial or administrative county. Royal Mail no longer requires county names on domestic mail when the post town and postcode are present, though writers still include counties and dependent localities (villages or suburbs) in everyday input.

## Language and formatting quirks

UK postcodes follow six variable-length alphanumeric patterns (`A9 9AA`, `A99 9AA`, `AA9 9AA`, `AA99 9AA`, `A9A 9AA`, `AA9A 9AA`) split by a single space into an outward code (`SW1A`) and a three-character inward code (`2AA`). Users routinely type glued forms such as `SW1A2AA` or lowercase letters.

Because the outward code varies from two to four characters, naive tokenizers can split a postcode across a region token and a trailing code. Mailwoman's GB convention rules enforce the full outward-plus-inward shape during postcode snapping.

## Open geographic data

OpenStreetMap and Ordnance Survey open datasets provide administrative boundaries and street geometry, while Royal Mail's Postcode Address File (PAF) remains proprietary. Mailwoman's `osm-address-points` recipe supports building local GB address points from OpenStreetMap alongside global administrative candidates.
