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

# @mailwoman/neural-weights-cjk

Pesos neuronales base a nivel de carácter para el analizador de direcciones de [Mailwoman](https://mailwoman.post), que cubren las escrituras japonesa, coreana, china tradicional (Taiwán) y china simplificada en un solo modelo. Este paquete solo de datos utiliza un vocabulario directo de caracteres Unicode sin tokenizador SentencePiece y sirve como paquete de pesos base para `@mailwoman/neural-weights-ja-jp` y `@mailwoman/neural-weights-zh-cn`.

## Instalación

El modelo global predeterminado de tipo byte-stem `@mailwoman/neural-weights-en-us` ya admite de forma nativa las escrituras CJK en el entorno de ejecución integrado en Rust sin `onnxruntime-node`. Instala este paquete heredado de pesos a nivel de carácter junto con la dependencia peer opcional `onnxruntime-node` únicamente cuando apuntes explícitamente al grafo independiente de caracteres CJK:

```sh
npm install mailwoman @mailwoman/neural-weights-cjk onnxruntime-node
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

## Contenido de este paquete

- **Modelo ONNX a nivel de carácter:** `model.onnx`, compartido para el análisis en japonés, coreano y chino sin entradas de canales externos.
- **Vocabulario de caracteres:** `char-vocab.json`, que asigna puntos de código Unicode directamente sin tokenizador SentencePiece.
- **Metadatos y procedencia:** `model-card.json`, `PROVENANCE.json` y `LICENSE.md`.

## Atribución

Los datos de entrenamiento de este modelo incorporan registros públicos de direcciones y entidades administrativas:

- **Japón:** Datos de direcciones © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), nombres administrativos de Who's On First (https://whosonfirst.org/docs/licenses/) y datos de números corporativos del National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **Corea del Sur:** Datos de direcciones por nombre de vía (도로명주소, 주소DB) y datos locales de permisos (지방행정인허가데이터) del Ministry of the Interior and Safety (행정안전부), con licencia Korea Open Government License Type 1 (공공누리 제1유형).
- **Taiwán:** Datos de direcciones © Overture Maps Foundation contributors procedentes de OpenAddresses bajo la Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government y Kinmen County Civil Affairs Office. Los datos del registro mercantil proceden del Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

Consulta `LICENSE.md` y `PROVENANCE.json` en este paquete para ver todos los detalles de las fuentes.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de la AGPL — consulta [mailwoman.post/license](https://mailwoman.post/license).
