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

# @mailwoman/normalize

Normalização determinística de texto para endereços postais. Limpa formas Unicode, pontuação, caracteres CJK, espaçamento após vírgulas e espaços em branco, mantendo um `offsetMap` exato de volta para a string original.

## Instalação

```sh
npm install @mailwoman/normalize
```

## Início rápido

```ts
import { normalize } from "@mailwoman/normalize"

const result = normalize("123  Main   St.,Mountain View")
console.log(result.normalized) // "123 Main St., Mountain View"
console.log(result.offsetMap[4]) // 5 (character index in raw input)
```

Cada transformação atualiza `offsetMap` para que tokenizadores e analisadores posteriores sempre relatem intervalos no texto original do chamador.

## Transformações

`normalize(raw, opts?)` compõe etapas puras e determinísticas em ordem:

| Etapa                                           | Padrão   | O que faz                                                                                     |
| ----------------------------------------------- | -------- | --------------------------------------------------------------------------------------------- |
| Unicode NFC (`applyNFC`)                        | Ativado  | Composição canônica Unicode (`skipNFC: true` desativa)                                        |
| Normalização CJK (`applyCjkNormalization`)      | Ativado  | Converte ASCII de largura total e espaços ideográficos, e trata a marca postal japonesa `〒`  |
| Pontuação (`applyPunctuation`)                  | Ativado  | Normaliza aspas tipográficas e travessões preservando apóstrofos                              |
| Espaçamento de vírgulas                         | Ativado  | Insere um espaço após uma vírgula colada diretamente ao texto                                 |
| Espaços em branco (`collapseWhitespace`)        | Ativado  | Reduz espaços repetidos, tabulações e espaços inquebráveis, e remove espaços das extremidades |
| Expansão de abreviações (`expandAbbreviations`) | Opcional | Expande abreviações padrão de logradouros e direções quando `expandAbbreviations: true`       |
| Conversão para minúsculas                       | Opcional | Aplica conversão para minúsculas sensível à localidade quando `caseFold: true`                |

Você também pode importar transformações individuais (`applyNFC`, `applyCjkNormalization`, `applyPunctuation`, `collapseWhitespace`, `expandAbbreviations`) e utilitários de deslocamento (`composeMaps`, `identityMap`) diretamente de `@mailwoman/normalize`.

## Relacionados

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — forma estrutural da consulta e análise de códigos postais
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — coordenador do pipeline em tempo de execução por etapas
- [Documentação do Mailwoman](https://mailwoman.post)

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
