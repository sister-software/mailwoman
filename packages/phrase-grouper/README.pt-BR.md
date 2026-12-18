<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-1d40bc?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/phrase-grouper

Descubra limites coerentes de frases em entradas de endereço em texto livre usando sinais estruturais universais. Emite candidatos `PhraseProposal` classificados para logradouros, localidades, códigos postais, abreviações de região, números prediais e estabelecimentos sem dicionários de topônimos.

## Instalação

```sh
npm install @mailwoman/phrase-grouper @mailwoman/normalize @mailwoman/postcode
```

## Início rápido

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

As propostas podem se sobrepor e são ordenadas da maior para a menor confiança para que a reconciliação posterior possa escolher a análise mais forte sem sobreposição.

## Tipos de frases propostas

| Tipo                  | Gatilhos estruturais                                                                |
| --------------------- | ----------------------------------------------------------------------------------- |
| `STREET_PHRASE`       | Número seguido de palavras capitalizadas ou nomes de ruas com hífen                 |
| `LOCALITY_PHRASE`     | Sequência de palavras capitalizadas após um delimitador ou ao lado de região ou CEP |
| `VENUE_PHRASE`        | Frase capitalizada antes de uma frase de logradouro                                 |
| `POSTCODE`            | Trechos de código postal reconhecidos a partir de `QueryShape`                      |
| `REGION_ABBREVIATION` | Abreviações de estado ou província próximas ao final                                |
| `NUMERIC`             | Tokens numéricos isolados (candidatos a número predial)                             |
| `HYPHENATED_COMPOUND` | Nomes hifenizados como `Winston-Salem`                                              |

## API

- `groupPhrasesSync(input, shape, locale?, opts?)` — propositor de limites síncrono e puro que retorna `PhraseProposal[]`.
- `groupPhrases(input, shape, locale?, opts?)` — wrapper assíncrono compatível com a interface `RuntimePipelineStages` de `@mailwoman/core`.
- Regras individuais (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcode`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` e `tokenizeSegment`) são exportadas para uso direto.

## Relacionados

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordenador do pipeline em tempo de execução que executa o agrupamento de frases e sua auditoria
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica o tipo geral da consulta
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fornece `computeQueryShape`
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
