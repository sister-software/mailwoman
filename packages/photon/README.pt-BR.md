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

# @mailwoman/photon

Sirva uma API de preenchimento automático e geocodificação reversa compatível com Photon sobre o Mailwoman retornando respostas GeoJSON `FeatureCollection` — sem precisar de Elasticsearch.

Coloque `@mailwoman/photon` atrás de widgets de busca em mapas como `leaflet-control-geocoder` ou [`@mailwoman/maplibre-geocoder`](https://www.npmjs.com/package/@mailwoman/maplibre-geocoder), ou combine-o com [`@mailwoman/nominatim`](https://www.npmjs.com/package/@mailwoman/nominatim) para consultas estruturadas.

## Início rápido

Baixe o dicionário geográfico mundial de lugares uma vez e depois inicie o servidor:

```sh
MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx mailwoman data pull places

MAILWOMAN_DATA_ROOT="${MAILWOMAN_DATA_ROOT:-/tmp/mailwoman-data}" \
  npx @mailwoman/photon serve --port 2322
```

Teste consultas diretas e reversas na hora:

```sh
curl "http://localhost:2322/api?q=1600+penn&limit=5&lat=38.9&lon=-77"
curl "http://localhost:2322/reverse?lat=38.8977&lon=-77.0365"
```

Quer experimentar antes de hospedar por conta própria? Teste no endpoint hospedado de avaliação em [https://photon.mailwoman.post](https://photon.mailwoman.post).

Ou instale em um projeto Node.js:

```sh
npm install @mailwoman/photon @mailwoman/api-kit
```

## Endpoints

| Endpoint        | Comportamento                                                       |
| --------------- | ------------------------------------------------------------------- |
| `/`             | Página inicial HTML com índice de endpoints e consultas de exemplo  |
| `/api`          | Geocodificação direta e type-ahead como GeoJSON `FeatureCollection` |
| `/reverse`      | Consulta reversa por `lat`/`lon` como GeoJSON `FeatureCollection`   |
| `/openapi.json` | Documento OpenAPI 3.1 ao vivo                                       |

As consultas passam pela camada de preenchimento automático FST e pelo pipeline de análise e resolução do Mailwoman.

## Incorporação no seu próprio servidor

`@mailwoman/photon` expõe uma aplicação Hono baseada no padrão web `fetch`:

```ts
import { serveNode } from "@mailwoman/api-kit"
import { createPhotonApp, type PhotonEngine } from "@mailwoman/photon"

const engine: PhotonEngine = {/* search, reverse — backed by your Mailwoman pipeline */}

const app = createPhotonApp(engine)
serveNode({ fetch: app.fetch, port: 2322, hostname: "0.0.0.0" })
```

CORS permissivo (`Access-Control-Allow-Origin: *`) vem ativado por padrão para widgets de mapa no navegador. Desative com `--no-cors` (ou `createPhotonApp(engine, { cors: false })`) quando um proxy reverso gerenciar os cabeçalhos CORS.

## Proveniência de coordenadas e atribuição OSM

Recursos principais resolvidos a partir de um registro de pontos de endereço ou de interpolação de vias incluem uma propriedade `mailwoman.coordinate_source`. Quando um operador anexa camadas locais do OpenStreetMap em `$MAILWOMAN_DATA_ROOT/db/osm/`, os recursos afetados também incluem `mailwoman.attribution` (`© OpenStreetMap contributors, ODbL 1.0, https://www.openstreetmap.org/copyright`) para controles de atribuição no mapa. Implantações sem camadas OSM nunca emitem dados ou atribuição do OSM. Consulte a [referência de interfaces HTTP](https://mailwoman.post/reference/http).

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — veja [mailwoman.post/license](https://mailwoman.post/license).
