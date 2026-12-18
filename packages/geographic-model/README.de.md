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

# @mailwoman/geographic-model

Modellieren Sie stabile geografische Konzepte, Handlungsaffordanzen und Zuordnungen zu externen Vokabularen mit nachprüfbarer Provenienz – kompiliert in deterministische O(1)-Nachschlageartefakte, die niemals Ranking-Gewichte in Ihre Semantik einschleusen.

## Installation

```sh
npm install @mailwoman/geographic-model
```

## Schnellstart

Laden Sie das mitgelieferte kompilierte Modell und fragen Sie Konzepte, Oberbegriffe und externe Zuordnungen direkt ab:

```ts
import { createGeographicModelIndex, toConceptID } from "@mailwoman/geographic-model"
import { readCompiledGeographicModel } from "@mailwoman/geographic-model/packaged"

const model = await readCompiledGeographicModel()
const index = createGeographicModelIndex(model)

const pharmacy = toConceptID("pharmacy")
index.concept(pharmacy) // ConceptRecord
index.ancestorsOf(pharmacy) // ["establishment", "healthcare_facility", "place"]
index.derivedFactsAbout(pharmacy) // inherited and derived facts with full input provenance
```

## Schema und Compiler

Validieren und kompilieren Sie Ihre eigenen Dokumente für geografische Modelle ohne Graphtraversierung zur Abfragezeit:

- `validateGeographicModelDocument(input)` und `parseGeographicModelDocument(input)` prüfen Struktur, tabellenübergreifende Referenzen, `isA`-Zyklen und inverse Reziprozität und melden jedes Problem mit JSONPath-Positionen.
- `compileGeographicModel(input)` materialisiert transitive `isA`-Vererbungshüllen und zeichnet jede Eingabe auf, die zu einem abgeleiteten Fakt geführt hat.
- `serializeCompiledModel(model)` gibt kanonisches, byte-identisches JSON aus, dessen Schlüssel nach Codepunkten sortiert sind.
- `loadGeographicModelDirectory(root)` aus `@mailwoman/geographic-model/load` führt ein Verzeichnis von JSON-Quelldateien zu einem validierten Dokument zusammen.

Manuell gepflegte Konzepte, Quellbeobachtungen und abgeleitete Fakten verwenden getrennte Branded-Bezeichnertypen und schließen numerische Bewertungsfelder aus, sodass Weltwissen klar von gelernten Ranking-Modellen getrennt bleibt.

## Lizenz

Dual lizenziert unter `AGPL-3.0-only OR LicenseRef-Commercial`. Eine kommerzielle Lizenz hebt die AGPL-Pflichten zur Veröffentlichung des Quellcodes auf – siehe [mailwoman.post/license](https://mailwoman.post/license).
