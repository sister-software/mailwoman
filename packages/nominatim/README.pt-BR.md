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

# @mailwoman/nominatim

Execute uma API de geocodificação direta e reversa compatível com Nominatim sobre o Mailwoman — zero PostgreSQL, zero importações com `osm2pgsql`.

Aponte qualquer cliente Nominatim existente (`geopy`, Leaflet, código HTTP personalizado) para `@mailwoman/nominatim` e obtenha geocodificação estruturada mais anotações ricas no estilo OpenCage prontas para uso.

## Início rápido

Baixe o dicionário geográfico mundial de lugares uma vez e depois inicie o servidor:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/nominatim serve --port 8080
```

Consulte a partir de qualquer cliente Nominatim:

```python
from geopy.geocoders import Nominatim

geo = Nominatim(domain="localhost:8080", scheme="http")
geo.geocode("1600 Pennsylvania Ave NW, Washington DC", addressdetails=True)
geo.reverse((38.8977, -77.0365))
```

Ou instale em um projeto Node.js:

```sh
npm install @mailwoman/nominatim @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Comportamento                                                         | Status     |
| --------------- | --------------------------------------------------------------------- | ---------- |
| `/`             | Página inicial HTML com índice de endpoints e consultas de exemplo    | disponível |
| `/search`       | Geocodificação direta em texto livre `q` e estruturada                | disponível |
| `/reverse`      | Geocodificação reversa ponto-em-polígono por `lat`/`lon`              | disponível |
| `/status`       | Verificação de integridade e datas de geração dos bancos incorporados | disponível |
| `/openapi.json` | Documento OpenAPI 3.1 ao vivo                                         | disponível |
| `/lookup`       | Resolução de IDs de lugares conhecidos                                | planejado  |

`addressdetails=1` resolve até `house_number` e `road` quando presentes. Precisa de preenchimento automático enquanto o usuário digita? Combine este pacote com [`@mailwoman/photon`](https://www.npmjs.com/package/@mailwoman/photon).

## Incorporação no seu próprio servidor

`@mailwoman/nominatim` é independente de motor e expõe uma aplicação Hono baseada no padrão web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createNominatimApp, type NominatimEngine } from "@mailwoman/nominatim"

const engine: NominatimEngine = {/* search, reverse, lookup, status — backed by your Mailwoman pipeline */}

const app = createNominatimApp(engine)
serveNode({ fetch: app.fetch, port: 8080, hostname: "0.0.0.0" })
```

CORS permissivo (`Access-Control-Allow-Origin: *`) vem ativado por padrão para clientes em navegador. Passe `--no-cors` (ou `createNominatimApp(engine, { cors: false })`) atrás de um proxy reverso que gerencie os cabeçalhos CORS.

## Anotações ricas e atualização dos dados

- **`annotations` no estilo OpenCage:** Inclui DMS, MGRS, geohash, Maidenhead, coordenadas Mercator, horários solares, direção da qibla, bandeira, código DDI e moeda, além de fuso horário IANA, UN/LOCODE e códigos EU NUTS quando seus pacotes estiverem instalados.
- **Proveniência integrada em `/status`:** Informa `data_updated` a partir do `layer_manifest` selado de cada banco junto com um inventário nativo `mailwoman.artifacts` para que você sempre saiba as datas exatas de compilação.
- **Proveniência de coordenadas e crédito OSM:** Resultados de pontos de endereço incluem `mailwoman.coordinate_source`. Quando um operador anexa camadas locais do OpenStreetMap em `$MAILWOMAN_DATA_ROOT/db/osm/`, os resultados afetados anexam automaticamente o crédito ODbL em `licence`. Implantações sem camadas OSM nunca emitem dados ou créditos do OSM. Consulte a [referência de interfaces HTTP](https://mailwoman.post/reference/http).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
