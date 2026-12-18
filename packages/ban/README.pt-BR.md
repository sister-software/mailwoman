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
