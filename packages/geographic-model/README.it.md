<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-1d40bc?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/geographic-model

Modella concetti geografici stabili, affordance di attività e mappature verso vocabolari esterni con provenienza verificabile — compilati in artefatti di ricerca deterministici O(1) che non introducono mai pesi di ranking nella tua semantica.

## Installazione

```sh
npm install @mailwoman/geographic-model
```

## Avvio rapido

Carica il modello compilato incluso nel pacchetto e interroga direttamente concetti, antenati e mappature esterne:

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

## Schema e compilatore

Valida e compila i tuoi documenti di modello geografico senza alcun attraversamento di grafo in fase di interrogazione:

- `validateGeographicModelDocument(input)` e `parseGeographicModelDocument(input)` controllano struttura, riferimenti incrociati tra tabelle, cicli `isA` e reciprocità inversa, segnalando ogni problema con le posizioni JSONPath.
- `compileGeographicModel(input)` materializza le chiusure transitive di ereditarietà `isA` e registra ogni input che ha prodotto ciascun fatto derivato.
- `serializeCompiledModel(model)` produce JSON canonico, identico byte per byte, con chiavi ordinate per codice Unicode.
- `loadGeographicModelDirectory(root)` da `@mailwoman/geographic-model/load` unisce una directory di file sorgente JSON in un unico documento validato.

Concetti redatti, osservazioni sorgente e fatti derivati utilizzano tipi di identificatori distinti (branded) ed escludono campi numerici di punteggio, mantenendo la conoscenza del dominio separata dai modelli di ranking appresi.

## Licenza

Doppia licenza `AGPL-3.0-only OR LicenseRef-Commercial`. La licenza commerciale elimina gli obblighi di condivisione del codice sorgente previsti dalla AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
