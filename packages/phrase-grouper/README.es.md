<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
- Las reglas individuales (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` y `tokenizeSegment`) se exportan para su uso directo.

## Relacionados

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordinador de la canalización en tiempo de ejecución que ejecuta la agrupación de frases y su auditoría
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — clasifica el tipo general de consulta
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — proporciona `computeQueryShape`
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
