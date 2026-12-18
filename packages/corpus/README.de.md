<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-1d40bc?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/corpus

Erstellt zeichengenau ausgerichtete BIO-Sequenzlabeling-Datensätze zum Trainieren von Postadressen-Parsern. Dieses Paket vereint Länder-Adressadapter, synthetische Stress-Generatoren, Lizenzrichtlinien-Prüfungen und ein globales Adressquellen-Register in einer einzigen Pipeline.

## Installation

```sh
npm install @mailwoman/corpus
```

## Schnellstart

```ts
import { buildCorpus, RECIPES_BY_NAME, runAdapter } from "@mailwoman/corpus"
import { readAddressSourceRegister } from "@mailwoman/corpus/source-register"
import type { CanonicalRow, LabeledRow } from "@mailwoman/corpus/types"
import { alignRow } from "@mailwoman/corpus/utils"
```

Führen Sie Abrufe und synthetische Rezepte über die [`mailwoman`](https://www.npmjs.com/package/mailwoman)-CLI aus:

```sh
mailwoman corpus fetch geonames-postal
mailwoman corpus recipe boundary-stress --count 10000 --out /tmp/boundary-stress.jsonl
```

## Unterstützte Quellenfamilien

| Quelle               | Aufgabe                                                                                                      |
| -------------------- | ------------------------------------------------------------------------------------------------------------ |
| Nationale Register   | Amtliche staatliche Adressdatensätze wie Frankreich BAN, Australien G-NAF und Korea Juso.                    |
| OpenAddresses        | Offene staatliche Adresspunkt-Kataloge aus Dutzenden von Rechtsgebieten.                                     |
| US NAD               | Datensätze der US National Address Database.                                                                 |
| libpostal            | Mehrsprachige Wörterbücher für Straßen-, Orts- und Postkomponenten.                                          |
| Overture Maps        | Globale Auszüge aus dem Adress-Theme.                                                                        |
| Synthetische Rezepte | Generierte Trainingszeilen für Grenzbelastungen, Reihenfolgevarianten und Groß-/Kleinschreibungsvariationen. |
| OpenStreetMap        | Optionale ODbL-Auszüge, die bei Share-Alike-freien Richtlinien automatisch ausgeschlossen werden.            |

## Kernfunktionen

- **Zeichenoffset-BIO-Ausrichtung (`alignRow`):** Richtet Komponentenspannen an den rohen Adresszeichenketten statt an normalisierten Kopien aus und stellt Zeilen, bei denen die Ausrichtung fehlschlägt, unter Quarantäne, anstatt verrauschte Labels auszugeben.
- **Quellenherkunft und Rollen:** Versieht jede Zeile mit `SourceProvenance` (`source`, `source_id`, `corpus_version`, `license`) und einer expliziten `AddressRole` (Grundstück, Postanschrift, Einrichtung, Praxis oder eingetragener Sitz).
- **Durchsetzung von Lizenzrichtlinien:** Wertet erfasste SPDX-Lizenzausdrücke zur Build-Zeit aus, sodass `--license-policy share-alike-free` Share-Alike- oder mehrdeutige Lizenzen blockiert, bevor Zeilen in Trainings-Splits gelangen.
- **Globales Adressquellen-Register (`@mailwoman/corpus/source-register`):** Erfasst 250 ISO-Rechtsgebiete und Hunderte potenzieller Adressquellen mit prüfbaren `ingestEligibilityProblems()`-Prüfungen.
- **Einlesen öffentlicher Einrichtungen:** Liefert amtliche Einrichtungs- und Postfiliallisten für `mailwoman gazetteer build structures`.

## Verwandte Pakete

- [`@mailwoman/neural`](https://www.npmjs.com/package/@mailwoman/neural) lädt und betreibt trainierte Adressparser-Modelle.
- [`@mailwoman/gazetteer`](https://www.npmjs.com/package/@mailwoman/gazetteer) erstellt Verwaltungs-, Postleitzahlen- und POI-Datenbanken.
- [`mailwoman`](https://www.npmjs.com/package/mailwoman) stellt die vollständige CLI und Parser-Bibliothek bereit.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenzierung entbindet von den AGPL-Quellcode-Weitergabepflichten — siehe [mailwoman.post/license](https://mailwoman.post/license).
