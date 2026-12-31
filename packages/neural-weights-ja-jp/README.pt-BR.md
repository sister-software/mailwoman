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

# @mailwoman/neural-weights-ja-jp

Camada de pesos somente de dados em japonês (`ja-JP`) para o [Mailwoman](https://mailwoman.post). Ela adiciona dados de preenchimento automático em japonês enquanto compartilha o modelo ONNX em nível de caractere (`model.onnx`) e o vocabulário de caracteres (`char-vocab.json`, sem tokenizador SentencePiece) de `@mailwoman/neural-weights-cjk` via `mailwoman.baseWeights`.

## Instalação

```sh
npm install mailwoman @mailwoman/neural-weights-cjk @mailwoman/neural-weights-ja-jp
```

## Uso

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser({ locale: "ja-JP" })
const { tree } = await parser.parse("東京都千代田区丸の内1丁目9-1")
console.log(decodeAsJSON(tree))
```

```sh
mailwoman parse "東京都千代田区丸の内1丁目9-1" --locale ja-JP
```

## O que este pacote inclui

- **Índice de preenchimento automático em japonês:** `fst-ja-jp.bin` para busca rápida por prefixo de nomes de lugares japoneses.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Esta camada de pesos decodifica por meio do grafo do modelo em nível de caractere `@mailwoman/neural-weights-cjk`. Seus dados de treinamento em japonês creditam os colaboradores da Overture Maps Foundation (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/) e o National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). Consulte `LICENSE.md`, `PROVENANCE.json` e `@mailwoman/neural-weights-cjk` para obter as atribuições completas das fontes.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
