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
