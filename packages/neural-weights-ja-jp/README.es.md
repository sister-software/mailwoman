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

# @mailwoman/neural-weights-ja-jp

Capa superpuesta de pesos solo de datos en japonés (`ja-JP`) para [Mailwoman](https://mailwoman.post). Agrega datos de autocompletado en japonés mientras comparte el modelo ONNX a nivel de caracteres (`model.onnx`) y el vocabulario de caracteres (`char-vocab.json`, sin tokenizador SentencePiece) de `@mailwoman/neural-weights-cjk` mediante `mailwoman.baseWeights`.

## Instalación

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

## Qué incluye este paquete

- **Índice de autocompletado en japonés:** `fst-ja-jp.bin` para búsqueda rápida por prefijo de topónimos japoneses.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Esta capa superpuesta de pesos decodifica a través del grafo del modelo a nivel de caracteres `@mailwoman/neural-weights-cjk`. Sus datos de entrenamiento en japonés reconocen a los colaboradores de Overture Maps Foundation (https://docs.overturemaps.org/attribution/), Who's On First (https://whosonfirst.org/docs/licenses/) y al National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト). Consulte `LICENSE.md`, `PROVENANCE.json` y `@mailwoman/neural-weights-cjk` para ver las atribuciones completas de las fuentes.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL; consulte [mailwoman.post/license](https://mailwoman.post/license).
