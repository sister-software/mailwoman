---
summary: Portuguese addresses place the thoroughfare type before the street name, append building, floor, and side indicators after the street, and print a seven-digit hyphenated Código Postal ahead of the postal locality.
sample:
  street: "Rua Leal da Câmara"
  house_number: "31"
  unit: "RC ESQ"
  dependent_locality: "Algueirão"
  postcode: "2725-079"
  locality: "Mem Martins"
---

## Local addressing customs

CTT (Correios de Portugal) prints the thoroughfare, door number, and floor-and-side indicator (`R. LEAL DA CÂMARA 31 RC ESQ`) first, optional sub-locality or neighborhood lines (`ALGUEIRÃO`), and closes with the seven-digit `Código Postal` (`2725-079`) and postal town (`MEM MARTINS`).

PO boxes appear as `APARTADO` followed by a number, with the serving post-office branch (`LOJA CTT TELHEIRAS`) on the line beneath.

## Language and formatting quirks

Apartment indicators use Portuguese abbreviations for ground floor (`R/C` or `RC`), numbered floors (`1º`, `2º`), and side (`ESQ` for left, `DTO` for right, `FRT` for front). Thoroughfare prefixes include `Rua` (`R.`), `Avenida` (`Av.`), `Praça` (`Pç.`), `Largo`, and `Travessa`.

The seven-digit `0000-000` `Código Postal` identifies a street side or block rather than an entire municipality and doesn't collide with five-digit European or eight-digit Brazilian `CEP` codes.

## Open geographic data

OpenStreetMap and public Portuguese municipal geoportals supply street and administrative geometry. Mailwoman guarantees locality-depth support for `pt-Latn` input in Portugal.
