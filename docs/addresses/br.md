---
summary: Brazilian addresses place the thoroughfare type before the street name, put the house number and complement after the street, include the bairro (neighborhood), and format eight-digit CEP codes as 00000-000.
sample:
  street: "Avenida Paulista"
  house_number: "1578"
  dependent_locality: "Bela Vista"
  locality: "São Paulo"
  region: "SP"
  postcode: "01310-200"
---

## Local addressing customs

Correios formats Brazilian addresses with the thoroughfare (`logradouro`), house number, and secondary complement (`Apto`, `Bloco`, `Sala`) on the street line, followed by the neighborhood (`bairro`), the municipality with the two-letter state code (`UF`, such as `SP` or `RJ`), and the eight-digit `CEP` (`Código de Endereçamento Postal`).

Buildings without an assigned civic number use `s/n` or `S/N` (`sem número`) in place of digits. The `bairro` line disambiguates repeated street names across large metropolitan municipalities.

## Language and formatting quirks

Thoroughfare types lead the street name in Portuguese (`Rua`, `Avenida`, `Travessa`, `Alameda`, `Praça`, abbreviated `R.`, `Av.`, `Tv.`, `Al.`). A comma commonly separates the street name from the house number (`Avenida Paulista, 1578`), and a hyphen separates the municipality from the state code (`São Paulo - SP`).

Eight-digit `CEP` codes print with a hyphen after the fifth digit (`01310-200`), though users also enter eight bare digits (`01310200`). In major cities, a single `CEP` identifies one street or street segment rather than an entire town.

## Open geographic data

IBGE census address registers (CNEFE) and OpenStreetMap provide Brazilian administrative and street geometry. Mailwoman includes a dedicated Brazil codex module with primary-source UPU layout citations and `CEP` syntax rules.
