---
summary: United States postal addresses put the house number before the street name, place the two-letter state abbreviation and five-digit or ZIP+4 code after the city, and distinguish street delivery from PO Box routing.
sample:
  house_number: "350"
  street: "5th Ave"
  unit: "Apt 4B"
  locality: "New York"
  region: "NY"
  postcode: "10118"
relatedResearch:
  - title: "Does a postcode know what country it's in?"
    to: "/research/2026/06/03/does-a-postcode-know-what-country-its-in"
---

## Local addressing customs

USPS Publication 28 standardizes domestic delivery lines in smallest-to-largest order: street line first, then city, two-letter state abbreviation, and five-digit ZIP Code or nine-digit ZIP+4. Secondary units such as `APT`, `STE`, or `#` appear on the delivery line or immediately above it.

USPS also permits Post Office street addressing, where a street number and street name direct mail to a box inside a Post Office rather than a residence or office. A street-shaped string can therefore still route to a PO Box.

## Language and formatting quirks

Street names combine pre-directionals (`N`, `SW`), suffixes (`Ave`, `Blvd`, `Pkwy`), and post-directionals (`NW` in Washington, DC). A missing quadrant or directional can point to a different block in the same city.

Five-digit ZIP Codes collide with five-digit postcodes in Germany, France, Italy, Spain, and other countries. Bare `10118` matches multiple country postcode syntaxes, so intake validators must pass the country alongside the postcode rather than inferring the country from five digits.

## Open geographic data

Mailwoman's published `us` bundle provides per-state address points and street-range interpolation files derived from open public registers including the US National Address Database (NAD) and US Census TIGER alongside global administrative candidates.
