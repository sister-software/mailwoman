<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-1d40bc?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Un analizador de direcciones postales calibrado y aumentado por recuperación.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versión de npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Pruebas" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licencia" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versión de Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo en vivo</strong></a> ·
  <a href="https://mailwoman.post">Documentación y blog</a> ·
  <a href="https://mailwoman.post/start">Primeros pasos</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sesión de terminal: npx mailwoman parse convierte una dirección en texto libre en componentes JSON estructurados" width="760">
</p>

Mailwoman convierte direcciones postales en texto libre en componentes estructurados
(número de puerta, calle, localidad, región, código postal, país) y los resuelve a
coordenadas frente a un nomenclátor abierto. Es un codificador transformer compacto (~30M
de parámetros) que realiza clasificación de tokens BIO sobre un esquema de 33 etiquetas.
**No es** un LLM y ninguna parte suya es generativa. Realiza reconocimiento convencional de
entidades, un método adecuado para cadenas cortas y estructuradas.

Se ejecuta en Node.js y en el navegador, sin Elasticsearch ni una instalación de libpostal
de varios gigabytes. El modelo pesa unos 30 MB. Resuelve coordenadas desde un nomenclátor
SQLite en el nivel de detalle más fino disponible: administrativo, código postal, calle o
portal/techo (registros nacionales de Estados Unidos y Francia).

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Instalación

```sh npm2yarn
npm install mailwoman
```

Esto instala la CLI, el motor neuronal y los pesos del modelo para inglés estadounidense.
Para direcciones en francés, añade `@mailwoman/neural-weights-fr-fr`. Para la resolución de
coordenadas, añade `@mailwoman/resolver-wof-sqlite`.

> [!IMPORTANT]
> Requiere Node.js ≥ 24.18.0.

## CLI

```sh
# Analizar una dirección en sus componentes
mailwoman parse "350 5th Ave, New York, NY 10118"

# Otros formatos de salida
mailwoman parse "350 5th Ave, New York, NY 10118" --format tuple   # o: xml, outline

# Resolver componentes a un lugar de Who's On First + coordenada (requiere una BD de nomenclátor)
mailwoman parse "350 5th Ave, New York, NY 10118" --resolve --resolve-db ./wof.sqlite

# Geocodificar (coordenada administrativa/de código postal)
mailwoman geocode "1600 Amphitheatre Pkwy, Mountain View, CA 94043"
```

## Biblioteca

```ts
import { createParser, decodeAsJSON } from "mailwoman"

await using parser = await createParser()

const { tree } = await parser.parse("1600 Amphitheatre Parkway, Mountain View, CA 94043")
console.log(decodeAsJSON(tree))
// { region: "CA", locality: "Mountain View", street: "Amphitheatre",
//   house_number: "1600", street_suffix: "Parkway", postcode: "94043" }
```

El [README del paquete `mailwoman`](./packages/mailwoman/README.md) describe el uso de la
biblioteca y la CLI del paquete. La guía de [primer análisis](https://mailwoman.post/start)
muestra una invocación ejecutada del analizador y la
[referencia de la biblioteca](https://mailwoman.post/reference/library) enumera las
interfaces publicadas.

## Servidores compatibles (drop-in)

Si ya operas una pila de geocodificación, tres servidores HTTP hablan los formatos de red
que tus clientes usan hoy. No necesitan PostgreSQL, ni Elasticsearch, ni una importación con
`osm2pgsql`:

| Paquete                                        | Protocolo                                                      | Cómo iniciarlo                   |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                   | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocompletado Photon — `/api`, `/reverse` (GeoJSON)           | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (sin necesidad de nomenclátor) | `npx @mailwoman/libpostal serve` |

Apunta `Nominatim(domain="localhost:8080")` de geopy al primero y la geocodificación directa
e inversa seguirá funcionando. La API devuelve un bloque `annotations` al estilo OpenCage
con la zona horaria IANA, UN/LOCODE, códigos NUTS de la UE, formatos de coordenadas, horas
solares y moneda. [`@mailwoman/annotations`](./annotations) compone ese bloque. Hay un
endpoint alojado compatible con Photon disponible para evaluación:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Las especificaciones OpenAPI 3.1 para los tres servidores se distribuyen en cada paquete y
en [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.yaml).

## Comparativa

Esta tabla compara lo que necesita cada sistema para ejecutarse. No compara precisión.
Mailwoman nació como un fork de Pelias Parser e incluye servidores drop-in compatibles a
nivel de protocolo con los otros tres.

|                                       | Mailwoman                          | libpostal                 | Nominatim                       | Photon                          |
| ------------------------------------- | ---------------------------------- | ------------------------- | ------------------------------- | ------------------------------- |
| Huella                                | Modelo ~30 MB + nomenclátor SQLite | Archivo de datos multi-GB | PostgreSQL + importación planet | Índice Elasticsearch/OpenSearch |
| Se ejecuta en el navegador            | Sí (WebGPU / WASM)                 | No                        | No                              | No                              |
| Análisis → componentes etiquetados    | Sí, con confianza calibrada        | Sí                        | —                               | —                               |
| Geocodificación directa + inversa     | Sí (nomenclátor Who's On First)    | No (solo análisis)        | Sí                              | Sí                              |
| Autocompletado / sugerencias          | Sí (API compatible con Photon)     | No                        | No                              | Sí                              |
| Anotaciones (zona horaria, moneda, …) | Sí, bloque al estilo OpenCage      | No                        | No                              | No                              |

## Cómo funciona

El trabajo se divide en dos partes:

- **El modelo aprende la gramática.** Un etiquetador de secuencias entrenado desde cero con
  un corpus diverso de direcciones reales y sintéticas decide qué fragmento es una calle,
  una localidad o un código postal.
- **El nomenclátor aporta conocimiento geográfico.** Una base de datos Who's On First con
  trazabilidad de origen resuelve los componentes analizados a lugares reales y coordenadas.

El conocimiento del nomenclátor llega al modelo en inferencia como _características suaves
de entrada_ (anclas). Estas características orientan la decisión del modelo y nunca la
anulan. Si conoces RAG del mundo de los LLM, esto es RAG aplicado a clasificación de tokens.
Los valores de confianza que devuelve el analizador son probabilidades calibradas: cuando
informa `0.88`, acierta aproximadamente el 88 % de las veces.

Para la versión detallada, lee [Qué es Mailwoman](https://mailwoman.post/product).

## Cobertura de locales

Una configuración regional aparece aquí solo cuando una evaluación calificada por
coordenadas la respalda.

| Nivel                                       | Locales                                                | Qué respalda la clasificación                                                                                                          |
| ------------------------------------------- | ------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------- |
| **1 — primera clase, con umbrales activos** | US, FR                                                 | Los umbrales de evaluación por etiqueta bloquean cada versión. Panel de coordenadas FR (n=3000): 100 % resolución, resolved-p90 6.6 km |
| **2 — entrenado + panel de coordenadas**    | IT, PT, PL, AT, CZ, DE, AU, BE, ES, NL, CH, HR, DK, FI | Paneles de coordenadas por locale (n=1000 cada uno), resolved-p90 ≤ 10 km en todo el conjunto y NL resolved-p50 0.05 km                |
| **3 — entrenado, medición limitada**        | NO, SE                                                 | Existen paneles de coordenadas y los modos de error restantes siguen bajo revisión.                                                    |

La [demo en el navegador](https://mailwoman.post/demo) cubre las mismas locales. Las
mediciones por país se encuentran en la [declaración de alcance](./docs/engineering/SCOPE.mdx)
y en los [informes de evaluación](./docs/records/evals/).

## Puntos de interés y consultas espaciales para agentes

No toda consulta es una dirección. «Restaurantes chinos en Londres» es una búsqueda de área,
y «¿qué países europeos tienen más restaurantes chinos per cápita?» es una agregación
espacial comparativa. Mailwoman resuelve búsquedas de establecimientos individuales contra
`poi.db` (una capa espacial sellada de Overture Places) y responde clasificaciones por
ciudad, región y país contra `poi-rollups.db` (construida junto a `poi.db` con
`mailwoman gazetteer build poi rollups`). Las categorías sin una fuente con licencia
permisiva, como bocas de incendio y buzones postales, se abstienen deliberadamente en lugar
de devolver un resultado vacío que parezca una respuesta.

[`@mailwoman/mcp`](./packages/mcp) expone siete herramientas predeterminadas de solo lectura
sobre stdio para Codex CLI, Claude Code y otros clientes MCP: `mailwoman_parse`,
`mailwoman_geocode`, `mailwoman_places_in_bbox`, `mailwoman_poi_search`,
`mailwoman_poi_aggregate`, `mailwoman_overpass_export` y `mailwoman_layer_manifest`.
`mailwoman_poi_aggregate` reporta conteos observados de cota inferior sobre una base
`source_present`, denominadores canónicos de población de Who's On First, proporción dentro
de la categoría par (`chinese_restaurant / restaurant`), metadatos explícitos de pertenencia
transcontinental e hipótesis abductivas estructuradas (`fact`, `deduction`, `estimate`,
`hypothesis`) siempre que una cobertura desigual o la granularidad taxonómica puedan
distorsionar los rankings.

```sh
# Buscar establecimientos individuales en un lugar o cerca de él
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Listar lugares administrativos que intersectan una caja delimitadora WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Construir la base auxiliar sellada poi-rollups.db para rankings multi-ciudad y multi-país
mailwoman gazetteer build poi rollups
```

Consulta la [guía de configuración MCP](https://mailwoman.post/guides/use-mcp), la
[guía de rankings y agregación de POI](https://mailwoman.post/guides/aggregate-pois) y la
[guía de lugares en caja delimitadora](https://mailwoman.post/guides/find-places-in-bbox).

## Más allá de analizar y geocodificar

`mailwoman` es el punto de entrada principal al conjunto de herramientas `@mailwoman/*`. Los
paquetes adicionales cubren:

| Paquete                                               | Qué hace                                                                                                        |
| ----------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./match)                         | Emparejador de registros geocode-first: bloquear → puntuar → agrupar (Fellegi-Sunter)                           |
| [`@mailwoman/entity-resolution`](./entity-resolution) | Resolver registros de direcciones desordenados a entidades geocodificadas y exportar GeoJSON                    |
| [`@mailwoman/address-id`](./address-id)               | Clave primaria estable de dirección (`<state>.<H3-cell>.<hash>`) para joins y deduplicación                     |
| [`@mailwoman/annotations`](./annotations)             | El compositor de anotaciones al estilo OpenCage detrás de los servidores drop-in                                |
| [`@mailwoman/timezone-lookup`](./timezone-lookup)     | Coordenada → zona horaria IANA (punto en polígono, `node:sqlite`)                                               |
| [`@mailwoman/un-locode-lookup`](./un-locode-lookup)   | Lugar → códigos comerciales de ubicación UN/LOCODE                                                              |
| [`@mailwoman/nuts-lookup`](./nuts-lookup)             | Coordenada de la UE → regiones estadísticas NUTS                                                                |
| [`@mailwoman/codex`](./codex)                         | Formateador de direcciones postales (componentes → cadena por país) + los datos de referencia base              |
| [`@mailwoman/mcp`](./packages/mcp)                    | Servidor MCP que expone parse/geocode/búsqueda POI/exportación OverpassQL a agentes por stdio                   |
| [`@mailwoman/poi-taxonomy`](./poi-taxonomy)           | Léxico de categorías tras la detección de consultas POI: instantánea de taxonomía Overture + tabla de sinónimos |

## Licencia

Mailwoman tiene doble licencia:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** para uso de código
  abierto. Puedes usar, modificar y redistribuir el software, pero debes compartir tus
  modificaciones y, en servicios de red, tu código fuente.
- **Una licencia comercial** para uso propietario/comercial sin la obligación de compartir
  el código fuente de la AGPL. Escribe a `hello@sister.software`.

Las notas de publicación están en la [página de releases de GitHub](https://github.com/sister-software/mailwoman/releases).
Hay un espejo oficial del código fuente en la UE alojado en [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
y los pesos preentrenados del modelo se publican en [Hugging Face](https://huggingface.co/sister-software).
Mailwoman también figura en el [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
y está documentado en la [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

La [política de privacidad](https://mailwoman.post/privacy) indica qué recopilamos y qué
no. Patrocinadores y financiadores pueden consultar nuestro archivo legible por máquina
[funding.json](https://mailwoman.post/funding.json).
Consulta las [Normas de la comunidad](https://mailwoman.post/community-guidelines), las
[Directrices de extracción de datos](https://mailwoman.post/data-extraction-guidelines), el
[Retiro por derechos de autor](https://mailwoman.post/copyright-takedown) y el
[Retiro de datos](https://mailwoman.post/data-takedown) para procedimientos de gobernanza y
retirada. Reporta vulnerabilidades de seguridad en privado siguiendo
[`SECURITY.md`](./SECURITY.md).

Las partes de Mailwoman derivadas de [Pelias Parser](https://github.com/pelias/parser)
permanecen bajo la licencia MIT, y Mailwoman incluye datos de terceros bajo sus propios
términos. Consulta [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) para la lista
completa de atribuciones.

---

## Desarrollo de Mailwoman

> [!NOTE]
> **Esta sección es para trabajar _en_ Mailwoman dentro de este repositorio.** Si solo
> quieres _usar_ Mailwoman, los paquetes publicados arriba son todo lo que necesitas. No
> necesitas clonar el repositorio, compilar nada ni seguir leyendo.

Mailwoman es un monorepo Yarn 4: un paquete principal (`mailwoman`) más los workspaces con
alcance `@mailwoman/*` que lo componen. Empieza con [`AGENTS.md`](./AGENTS.md) como mapa de
orientación (workspaces, qué leer a continuación, pipeline de publicación) y
[`docs/records/plan/`](./docs/records/plan/) para el registro de diseño.

```sh
git clone https://github.com/sister-software/mailwoman.git
cd mailwoman
yarn install
yarn compile        # tsc -b en todos los workspaces
yarn test           # vitest (se ejecuta desde el código fuente, sin precompilar)
```

### El antiguo motor de reglas

Mailwoman comenzó como un fork en TypeScript de [Pelias Parser](https://github.com/pelias/parser),
un motor basado en reglas: un tokenizador, un conjunto de clasificadores de diccionarios y
patrones, y un `ExclusiveCartesianSolver` que enumeraba soluciones consistentes. A medida
que el etiquetador neuronal de secuencias maduró como la ruta principal de análisis, el
motor de reglas se retiró y v7.0.0 lo eliminó del árbol (`@mailwoman/classifiers` y la
implementación `@mailwoman/core/{solver,classification}`). La última versión independiente
es el paquete congelado `@mailwoman/classifiers@6.x`. Quienes consumen el paquete publicado
usan únicamente la tubería neuronal.

### Contribuciones

Haz un fork y abre un pull request contra `main` desde una rama de funcionalidad. Incluye
pruebas unitarias. La guía de trabajo con modelos (qué evaluaciones debe pasar un cambio y
cómo añadir un subconjunto de datos de entrenamiento) se encuentra en
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Agradecimientos

Este proyecto se apoya en el trabajo de la comunidad Pelias, OpenStreetMap, Who's On First,
OpenAddresses y el ecosistema geo abierto en general. Consulta
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
