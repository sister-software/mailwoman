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

# @mailwoman/neural-weights-cjk

Pesos neurais base em nível de caractere para o analisador de endereços do [Mailwoman](https://mailwoman.post), cobrindo as escritas japonesa, coreana, chinesa tradicional (Taiwan) e chinesa simplificada em um único modelo. Este pacote somente de dados utiliza um vocabulário direto de caracteres Unicode sem tokenizador SentencePiece e serve como pacote de pesos base para `@mailwoman/neural-weights-ja-jp` e `@mailwoman/neural-weights-zh-cn`.

## Instalação

O modelo global padrão de byte-stem `@mailwoman/neural-weights-en-us` já trata nativamente as escritas CJK no runtime Rust integrado sem `onnxruntime-node`. Instale este pacote legado de pesos em nível de caractere junto com a dependência peer opcional `onnxruntime-node` apenas quando quiser usar explicitamente o grafo autônomo de caracteres CJK:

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

## O que este pacote inclui

- **Modelo ONNX em nível de caractere:** `model.onnx`, compartilhado para análise em japonês, coreano e chinês sem entradas de canais externos.
- **Vocabulário de caracteres:** `char-vocab.json`, mapeando pontos de código Unicode diretamente sem tokenizador SentencePiece.
- **Metadados e proveniência:** `model-card.json`, `PROVENANCE.json` e `LICENSE.md`.

## Atribuição

Os dados de treinamento deste modelo incorporam registros públicos de endereços e divisões administrativas:

- **Japão:** Dados de endereços © Overture Maps Foundation contributors (https://docs.overturemaps.org/attribution/), nomes administrativos do Who's On First (https://whosonfirst.org/docs/licenses/) e dados de números corporativos do National Tax Agency Corporate Number Publication Site (国税庁 法人番号公表サイト).
- **Coreia do Sul:** Dados de endereços por nome de via (도로명주소, 주소DB) e dados locais de licenças (지방행정인허가데이터) do Ministry of the Interior and Safety (행정안전부), licenciados sob a Korea Open Government License Type 1 (공공누리 제1유형).
- **Taiwan:** Dados de endereços © Overture Maps Foundation contributors provenientes do OpenAddresses sob a Open Government Data License, Taiwan, v1.0 (政府資料開放授權條款－第1版): New Taipei City Government Civil Affairs Bureau, Taichung City Government Civil Affairs Bureau, Kaohsiung City Government Civil Affairs Bureau, Taipei City Government Civil Affairs Bureau, Taoyuan City Government Civil Affairs Bureau, Tainan City Government Civil Affairs Bureau, Changhua County Government Civil Affairs Office, Pingtung County Government, Yunlin County Government, Hsinchu County Civil Affairs Office, Miaoli Civil Affairs Office, Hsinchu City Civil Affairs Office, Keelung City Government Civil Affairs Bureau, Penghu County Government e Kinmen County Civil Affairs Office. Os dados de registro comercial são do Ministry of Economic Affairs, Administration for Commerce Development (經濟部商業發展署).

Consulte `LICENSE.md` e `PROVENANCE.json` neste pacote para os detalhes completos das fontes.

## Licença

Com licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
