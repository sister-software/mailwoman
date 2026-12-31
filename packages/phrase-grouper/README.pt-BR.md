<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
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
- Regras individuais (`scoreStreetPhrase`, `scoreLocalityPhrase`, `scoreVenuePhrase`, `scorePostcodePhrase`, `scoreRegionAbbreviation`, `scoreNumeric`, `scoreHyphenatedCompound` e `tokenizeSegment`) são exportadas para uso direto.

## Relacionados

- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordenador do pipeline em tempo de execução que executa o agrupamento de frases e sua auditoria
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — classifica o tipo geral da consulta
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — fornece `computeQueryShape`
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
