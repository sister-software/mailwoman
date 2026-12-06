---
summary: Italian addresses place the thoroughfare type before the street name, put the house number after the street, and print a five-digit CAP, commune, and two-letter province code on the locality line.
sample:
  street: "Viale Europa"
  house_number: "22"
  postcode: "00144"
  locality: "Roma"
  region: "RM"
---

## Local addressing customs

Poste Italiane formats domestic delivery lines with the thoroughfare and house number (`VIALE EUROPA 22`) followed by the five-digit `CAP` (`Codice di Avviamento Postale`), the commune in uppercase, and the two-letter province abbreviation (`00144 ROMA RM`).

Stairway (`Scala`), floor (`Piano`), and apartment (`Interno`) details can print above the street line (`INTERNO 12 PIANO 10`) or after the house number. Buildings without a civic number write `snc` (`senza numero civico`).

## Language and formatting quirks

Thoroughfare prefixes include `Via`, `Viale`, `Piazza`, `Corso`, `Largo`, `Vicolo`, and `Strada`. In some historic Italian cities (such as Florence, Genoa, and Venice), color-coded commercial and residential numbering adds `r` or `rosso` suffixes (`Via Roma 12/r`).

Five-digit `CAP` codes share syntax with US, French, German, and Spanish postcodes. The trailing two-letter province code (`RM`, `MI`, `TO`, `NA`) provides a strong disambiguation cue when present.

## Open geographic data

Italy's national address archive (ANNCSU) and regional open geoportals supplement OpenStreetMap across Italian communes. Mailwoman guarantees locality-depth support for `it-Latn` input in Italy.
