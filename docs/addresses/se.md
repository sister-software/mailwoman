---
summary: Swedish addresses place the house number and optional apartment code after the street name, and print a five-digit postcode grouped as three plus two digits ahead of the locality.
sample:
  street: "Nyby"
  house_number: "10"
  postcode: "123 45"
  locality: "Lillbyn"
---

## Local addressing customs

PostNord places the street name and house number first (`NYBY 10`), followed by the five-digit `postnummer` grouped with a space (`123 45`) and the postal town in capitals (`LILLBYN`). Multi-unit buildings append a four-digit apartment identifier prefixed with `lgh` (`lgh 1102`) on the street line.

PO boxes use `Box` followed by the box number (`BOX 1121`) in place of a street line. Counties (`län`) aren't printed on domestic envelopes.

## Language and formatting quirks

Swedish street names join thoroughfare roots (`gatan`, `vägen`, `torget`, `allén`) onto the base name (`Kungsgatan`, `Sveavägen`) and use the letters `å`, `ä`, and `ö`.

PostNord formats domestic codes as `NNN NN`, while international mail may add an `SE-` prefix (`SE-123 45`). Writers also enter five unspaced digits (`12345`), which then share syntax with five-digit postcodes in Germany, France, Italy, Spain, and the United States.

## Open geographic data

Lantmäteriet and OpenStreetMap provide Swedish administrative and street data. Mailwoman guarantees locality-depth support for `sv-Latn` input in Sweden.
