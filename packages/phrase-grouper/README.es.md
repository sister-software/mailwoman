<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/phrase-grouper

Descubre límites de frases coherentes en entradas de direcciones en texto libre mediante señales estructurales universales. Emite candidatos `PhraseProposal` ordenados por puntuación para calles, localidades, códigos postales, abreviaturas de región, números de casa y lugares sin diccionarios de topónimos.

## Instalación

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Inicio rápido

```ts
import { normalize } from "@mailwoman/normalize"
import { groupPhrasesSync } from "@mailwoman/phrase-grouper"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const input = normalize("1600 Amphitheatre Parkway, Mountain View, CA 94043")
const proposals = groupPhrasesSync(input, computeQueryShape(input))

for (const proposal of proposals.slice(0, 4)) {
	console.log(proposal.kindHypothesis, proposal.span.body, proposal.confidence)
}
```

Las propuestas pueden superponerse y se ordenan de mayor a menor confianza para que la conciliación posterior pueda elegir el análisis más sólido sin superposiciones.

## Tipos de frases propuestas

| Tipo                  | Disparadores estructurales                                                         |
| --------------------- | ---------------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Número más palabras en mayúscula inicial o nombres de calles con guion             |
| `LOCALITY_PHRASE`     | Secuencia de palabras en mayúscula inicial tras un delimitador o junto a región/CP |
| `VENUE_PHRASE`        | Frase en mayúscula inicial delante de una frase de calle                           |
| `POSTCODE`            | Segmentos de código postal reconocidos a partir de `QueryShape`                    |
| `REGION_ABBREVIATION` | Abreviaturas de estado o provincia cerca del final                                 |
| `NUMERIC`             | Tokens numéricos independientes (posibles números de casa)                         |
| `HYPHENATED_COMPOUND` | Nombres con guion como `Winston-Salem`                                             |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — generador síncrono y puro de límites que devuelve `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — envoltorio asíncrono compatible con la interfaz `RuntimePipelineStages` de `@mailwoman/core`.
- Las reglas individuales (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` y `tokenizeSegment`) se exportan para su uso directo.

## Relacionados

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinador de la canalización en tiempo de ejecución que ejecuta la agrupación de frases y su auditoría
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — clasifica el tipo general de consulta
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — proporciona `computeQueryShape`
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
