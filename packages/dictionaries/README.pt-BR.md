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

# @mailwoman/dictionaries

Acesse dicionários multilíngues de endereços e metadados postais por país empacotados diretamente do Node, sem gerenciar downloads externos. Resolva caminhos de arquivos de dicionário diretamente ou leia stopwords específicas de cada idioma com uma única chamada de função.

## Instalação

```sh
npm install @mailwoman/dictionaries
```

## Início rápido

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Dados empacotados

- **Dicionários libpostal** — tipos de logradouro, direcionais, termos de unidade e stopwords por idioma em `libpostal`.
- **Metadados do Google libaddressinput** — especificações de formato de endereço e código postal por país via `sslAddressSpecsPath()`.
- **Tabelas de referência curadas** — tabelas suplementares postais e de topônimos em `internal`.

Todos os auxiliares de caminho são resolvidos por meio do manifesto do pacote, garantindo que os caminhos funcionem de forma idêntica em checkouts locais e em `node_modules` instalados.

## Atribuição de dados

- Dicionários [libpostal](https://github.com/openvenues/libpostal) — MIT (© 2015 openvenues).
- Metadados de endereços do Google [libaddressinput](https://github.com/google/libaddressinput) — Apache-2.0.
- Tabelas de referência derivadas do [Who's On First](https://whosonfirst.org/) — veja [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
