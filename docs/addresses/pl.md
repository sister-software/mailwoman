---
summary: Polish addresses place the street name (prefixed with ul., al., or pl.) before the building and flat numbers, and print a hyphenated five-digit postcode ahead of the city.
sample:
  street: "ul. Kręta"
  house_number: "15/10"
  postcode: "00-950"
  locality: "Warszawa"
---

## Local addressing customs

Poczta Polska formats urban addresses with the thoroughfare prefix (`ul.` for street, `al.` for avenue, `pl.` for square, `os.` for housing estate), street name, building number, and apartment number separated by a slash (`15/10`) or `m.` (`15 m. 10`), followed by the five-digit hyphenated postcode and city (`00-950 WARSZAWA`).

In small villages without street names, the village name replaces the street line ahead of the house number, paired with the post-office town on the postcode line. Voivodeships (`województwa`) aren't printed on domestic envelopes.

## Language and formatting quirks

Polish street names inflect in the genitive case for people or places (`ul. Marszałkowska`, `ul. Jana Pawła II`) and use nine Polish diacritics (`ą, ć, ę, ł, ń, ó, ś, ź, ż`). Everyday input drops diacritics or omits the `ul.` prefix.

The `00-000` hyphenated five-digit postcode syntax distinguishes Polish postcodes from unhyphenated five-digit codes in Germany, France, Spain, Italy, and the United States.

## Open geographic data

Poland's national address register (PRG) and OpenStreetMap provide open Polish street and address points. Mailwoman guarantees locality-depth support for `pl-Latn` input in Poland and includes `PL` in the `osm-address-points` build recipe.
