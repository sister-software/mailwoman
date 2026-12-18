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

# @mailwoman/ban

Adicione precisão de pontos de endereço no nível de telhado em toda a França a partir do registro oficial Base Adresse Nationale (BAN). Este pacote fornece o leitor de extratos SQLite para o geocodificador do Mailwoman e um SDK de ingestão em streaming que constrói bancos de dados nacionais a partir de arquivos CSV abertos do governo.

## Instalação

```sh
npm install @mailwoman/ban
```

Requer Node.js `^24.22.3 || >=26.13.1`.

## Início rápido

```ts
import { BANRegionDatabaseProvider } from "@mailwoman/ban"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await BANRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("FR")
```

Chame `BANRegionDatabaseProvider.create(dataRoot)` uma vez na inicialização para que o provedor verifique de forma assíncrona os extratos em disco e responda de forma síncrona a `provider.for(country)` durante a geocodificação.

## Cobertura e recursos

- **Cobertura nacional francesa:** Cobre a França metropolitana (`FR`) e seus cinco departamentos ultramarinos (`GP`, `MQ`, `GF`, `RE`, `YT`) a partir de ~26 milhões de registros oficiais da BAN.
- **Camadas de edifício e logradouro:** Abre `address-points-fr.db` para consultas exatas por número de porta e, opcionalmente, `street-centroids-fr.db` para consultas apenas por logradouro.
- **Chaves de logradouro compatíveis com a localidade:** Exporta `banExtractCountryFor`, `streetLocaleForBANCountry` e `supportedBANCountries` para manter a normalização alinhada entre construção e consulta.
- **SDK de ingestão CSV:** `@mailwoman/ban/sdk/*` processa em streaming, linha por linha, os arquivos `adresses-<dept>.csv` e `.csv.gz` delimitados por ponto e vírgula sem ferramentas externas de banco de dados, preservando nomes de `lieu-dit` e selando o banco de dados de saída como somente leitura.

## Obter arquivos de origem da BAN

Baixe os arquivos CSV mais recentes por departamento com a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
mailwoman corpus fetch ban
```

Os bancos de dados gerados ficam ao lado do dicionário geográfico do Mailwoman em `$MAILWOMAN_DATA_ROOT/db/ban/` e têm prioridade sobre extratos comunitários do OpenStreetMap durante a resolução.

## Atribuição de dados

Este pacote npm distribui apenas código e não contém bytes de dados da BAN. Os dados da BAN são publicados pelo governo francês (`adresse.data.gouv.fr`) sob a **Licence Ouverte / Open Licence 2.0 (Etalab)**, que permite reutilização comercial e não comercial sem obrigações de compartilhamento pela mesma licença. Exiba este crédito ao apresentar resultados resolvidos a partir de um banco de dados BAN:

> © les contributeurs de la Base Adresse Nationale (adresse.data.gouv.fr)

## Licença

Duplamente licenciado sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
