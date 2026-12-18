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
