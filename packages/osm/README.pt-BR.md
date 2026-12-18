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

# @mailwoman/osm

Construa e consulte localmente bancos de dados por país de pontos de endereço OpenStreetMap em nível de telhado a partir de extrações `.osm.pbf` da Geofabrik. Este pacote contém apenas código e não distribui nenhum byte de dados do OpenStreetMap.

## Instalação

```sh
npm install mailwoman @mailwoman/osm
```

Requer Node.js `^24.22.3 || >=26.13.1`. A construção de bancos de dados a partir de extrações `.osm.pbf` também requer GDAL (`ogr2ogr`) no seu `PATH`.

## Início rápido

Construa e ative um banco de dados local por país usando a CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Preview the Geofabrik extract, country outline, and output paths without writing
mailwoman data build osm-address-points --countries NZ --dry-run

# Download, build, validate, and activate the extract for New Zealand
mailwoman data build osm-address-points --countries NZ --activate

# Extract one country clipped from a regional Geofabrik file
mailwoman data build osm-address-points --countries DE --region europe/dach --activate
```

Abra extrações construídas localmente por código com `OSMRegionDatabaseProvider`:

```ts
import { OSMRegionDatabaseProvider } from "@mailwoman/osm"
import { PathBuilder } from "path-ts"

const dataRoot = new PathBuilder("/path/to/mailwoman-data")
using provider = await OSMRegionDatabaseProvider.create(dataRoot)

const { addressPoints } = provider.for("NZ")
```

## Recursos

- **Extração focada em pontos de endereço:** Grava coordenadas exatas de nós `addr:housenumber` e centroides de polígonos de edificações, sem nunca sintetizar faixas de numeração a partir de pontos dispersos.
- **Cache LRU limitado de identificadores:** `OSMRegionDatabaseProvider` armazena em cache até 16 identificadores de países abertos (`maxOpenFiles`) com um cache de páginas SQLite de 8 MiB por arquivo (`cacheSizeKiB`) e descarta de forma síncrona os identificadores removidos.
- **Normalização de logradouros alinhada à localidade:** Suporta normalização de nomes de ruas sensível à localidade para `AU`, `CA`, `DE`, `FR`, `GB`, `ID`, `NL`, `NZ`, `PK`, `PL` e `VN` (`streetLocaleForOSMCountry`, `supportedOSMCountries`).
- **Recorte pelos limites do país:** Recorta extrações regionais da Geofabrik pelos limites ADM0 para que cidades fronteiriças de países vizinhos não vazem para o banco de dados de um país.
- **Verificações de política de licença:** Passe um callback `admit` para `OSMRegionDatabaseProvider.create` ou defina `MAILWOMAN_DATA_POLICY=no-share-alike` para rejeitar bancos de dados share-alike na inicialização.

## Fronteira ODbL e atribuição do OpenStreetMap

Os dados do OpenStreetMap são publicados sob a [Open Database License 1.0](https://opendatacommons.org/licenses/odbl/1-0/) (ODbL).

- **Pacote npm somente de código:** Este pacote não contém extrações, bancos de dados ou fixtures do OpenStreetMap. Conforme a seção 2.3(a) da ODbL, o software usado para construir ou ler um banco de dados permanece sob a licença de código do Mailwoman.
- **Bancos de dados derivados locais:** Cada banco de dados construído é um Derivative Database do OpenStreetMap criado na sua máquina a partir de uma extração da Geofabrik baixada por você. O Mailwoman não publica bancos de dados OpenStreetMap pré-construídos, e o gazetteer principal do Mailwoman não contém dados do OpenStreetMap.
- **Obrigações de atribuição e compartilhamento igual:** Quando você usar publicamente um banco de dados OpenStreetMap construído ou um serviço público de geocodificação apoiado por ele, dê crédito a `© OpenStreetMap contributors` com um link para [openstreetmap.org/copyright](https://www.openstreetmap.org/copyright) e cumpra as seções 4.4 e 4.6 da ODbL. Cada banco de dados construído registra `ODbL-1.0`, sua URL de origem e seu resumo SHA-256 em `layer_manifest`. Veja o [guia de atribuição do OpenStreetMap](https://mailwoman.post/resources/osm/attribution) para todos os detalhes.

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. O licenciamento comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
