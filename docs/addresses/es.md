---
summary: Spanish addresses place the thoroughfare type before the street name, put the house number, staircase, floor, and door after the street, and print a five-digit postcode ahead of the locality.
sample:
  street: "Calle Huertas"
  house_number: "18"
  unit: "4º C"
  postcode: "29400"
  locality: "Marbella"
  region: "Málaga"
---

## Local addressing customs

Correos formats Spanish street addresses with the thoroughfare (`Calle`, `Plaza`, `Avenida`, `Paseo`), followed by the house number and secondary premise tokens for staircase (`Esc`), floor (`3º`, `4º`), and door or letter (`C`, `Izq`, `Dcha`), as in `Plaza de las Descalzas 27, Esc 2, 3º, C`.

The five-digit postcode (`Código Postal`) prints ahead of the town (`29400 MARBELLA`). When the municipality differs from the provincial capital, the province name prints on the following line (`MÁLAGA`). Unnumbered buildings use `s/n` (`sin número`).

## Language and formatting quirks

Co-official languages across Catalonia, the Basque Country, Galicia, and Valencia introduce regional thoroughfare words (`Carrer`, `Kalea`, `Rúa`, `Plaça`) and dual town names (`Donostia / San Sebastián`, `A Coruña`).

Writers abbreviate thoroughfare prefixes (`C/`, `Av.`, `Avda.`, `Pza.`, `Pº`) and omit or include commas between street name and house number. Five-digit Spanish postcodes share syntax with US, German, French, and Italian codes.

## Open geographic data

Spain's CartoCiudad and open cadastral datasets provide national street and address coverage alongside OpenStreetMap. Mailwoman guarantees locality-depth support for `es-Latn` input in Spain.
