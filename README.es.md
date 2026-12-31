<p align="center">
  <a href="./README.md"><img src="docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<p align="center">
  <picture>
    <source media="(prefers-color-scheme: dark)" srcset="docs/static/img/mailwoman-seal-magenta.svg">
    <img src="docs/static/img/mailwoman-seal-navy.svg" alt="" width="96" height="96">
  </picture>
</p>

<h1 align="center">Mailwoman</h1>

<p align="center"><strong>Analice, geocodifique y empareje direcciones, completamente sin conexión.</strong></p>

<p align="center">
  <a href="https://www.npmjs.com/package/mailwoman"><img alt="versión de npm" src="https://img.shields.io/npm/v/mailwoman?color=ff00b0&label=npm"></a>
  <a href="https://github.com/sister-software/mailwoman/actions/workflows/test.yml"><img alt="Pruebas" src="https://img.shields.io/github/actions/workflow/status/sister-software/mailwoman/test.yml?branch=main&label=tests"></a>
  <a href="https://www.bestpractices.dev/projects/13577"><img alt="OpenSSF Best Practices" src="https://www.bestpractices.dev/projects/13577/badge"></a>
  <img alt="licencia" src="https://img.shields.io/npm/l/mailwoman?color=663399">
  <img alt="versión de Node" src="https://img.shields.io/node/v/mailwoman?color=339933">
</p>

<p align="center">
  <a href="https://mailwoman.post/demo"><strong>Demo en vivo</strong></a> ·
  <a href="https://mailwoman.post/developers">Desarrolladores</a> ·
  <a href="https://mailwoman.post/start">Primeros pasos</a> ·
  <a href="https://mailwoman.post/pricing">Precios</a>
</p>

<p align="center">
  <img src="docs/static/img/readme-terminal.svg" alt="Sesión de terminal: npx mailwoman parse convierte una dirección en texto libre en componentes JSON estructurados" width="760">
</p>

Mailwoman es una plataforma sin conexión de inteligencia de direcciones para análisis
multilingüe, geocodificación y emparejamiento de registros. Convierte direcciones
internacionales no estructuradas en campos estructurados (número de puerta, unidad, calle,
localidad, región, código postal, país), resuelve coordenadas hasta el nivel de cubierta y
acceso de edificio donde existen registros nacionales o privados, y detecta registros
duplicados dentro de su propia infraestructura, sin tarifas por consulta ni API de terceros.

Un único paquete de npm incluye el modelo global cuantizado de ~22 MiB con cobertura en más
de 215 regiones en alfabetos latino y CJK. Se ejecuta localmente en Node.js, contenedores
aislados y navegadores (mediante un núcleo Rust WebAssembly SIMD de ~122 KiB que carga el
modelo de ~22 MiB), con geocodificación a escala planetaria sobre capas de datos SQLite
locales en menos de 1 GB de RAM, sin clústeres de búsqueda de 128 GB ni instalaciones de
libpostal de varios gigabytes.

```sh
npx mailwoman parse "1600 Amphitheatre Parkway, Mountain View, CA 94043"
```

## Diseñado para su equipo

- **Directores de logística y operaciones:** Reduzca las entregas fallidas antes de iniciar
  la planificación de rutas. Extraiga nombres comerciales, apartamentos y notas de entrega de líneas de envío
  desordenadas, señale apartados postales y resultados de baja precisión antes del despacho,
  monte tablas privadas de depósitos en local y geocodifique manifiestos diarios sin cargos
  por parada.
- **Dirección ejecutiva y líderes de seguridad:** Reemplace facturas impredecibles por
  consulta, cláusulas de eliminación de coordenadas a 30 días y subprocesadores externos de
  datos de clientes por una única licencia de tarifa fija por empresa. Conserve las coordenadas
  enriquecidas de forma permanente en sus propios almacenes de datos sin tráfico saliente de
  clientes.
- **Proveedores de servicios públicos:** Audite registros municipales y nacionales de
  direcciones sin conexión, publique fuentes incrementales de cambios, sirva endpoints GIS
  estándar de OGC API dentro de redes aisladas y documente automáticamente el licenciamiento
  de conjuntos de datos sin enviar registros ciudadanos a nubes externas.
- **Desarrolladores que trabajan con datos de direcciones:** Despliegue una sola pila ligera
  (modelo de ~22 MiB y capas de datos SQLite en menos de 1 GB de RAM) en Node.js, Cloudflare
  Workers o navegadores, empareje registros duplicados en local o apunte clientes existentes
  de Nominatim, Photon y libpostal a servidores HTTP locales compatibles.

## Instalación

```sh npm2yarn
npm install mailwoman
```

Esto instala la CLI, el motor neuronal y el modelo global de ~22 MiB con soporte para
alfabetos latino y CJK. Para la resolución de coordenadas, añada
`@mailwoman/resolver-wof-sqlite` y descargue las capas locales de datos geográficos con
`mailwoman data pull`.

> [!IMPORTANT]
> Requiere Node.js `^24.24 || >=26.15.1`.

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

El [README del paquete `mailwoman`](./packages/mailwoman/README.es.md) describe el uso de la
biblioteca y la CLI del paquete. La guía de [primer análisis](https://mailwoman.post/start)
muestra una invocación ejecutada del analizador y la
[referencia de la biblioteca](https://mailwoman.post/reference/library) enumera las
interfaces publicadas.

## Servidores compatibles (drop-in)

Si su organización ya opera una pila de geocodificación, tres servidores HTTP hablan los
formatos de red que sus clientes utilizan hoy. No requieren PostgreSQL, Elasticsearch ni una
importación con `osm2pgsql`:

| Paquete                                        | Protocolo                                                      | Cómo iniciarlo                   |
| ---------------------------------------------- | -------------------------------------------------------------- | -------------------------------- |
| [`@mailwoman/nominatim`](./packages/nominatim) | Nominatim — `/search`, `/reverse`, `/status`                   | `npx @mailwoman/nominatim serve` |
| [`@mailwoman/photon`](./packages/photon)       | Autocompletado Photon — `/api`, `/reverse` (GeoJSON)           | `npx @mailwoman/photon serve`    |
| [`@mailwoman/libpostal`](./packages/libpostal) | libpostal — `/parse`, `/expand` (sin necesidad de nomenclátor) | `npx @mailwoman/libpostal serve` |

Apunte `Nominatim(domain="localhost:8080")` de geopy al primero y la geocodificación directa
e inversa seguirá funcionando. La API devuelve un bloque `annotations` al estilo OpenCage
con la zona horaria IANA, UN/LOCODE, códigos NUTS de la UE, formatos de coordenadas, horas
solares y moneda. [`@mailwoman/annotations`](./packages/annotations) compone ese bloque. Hay un
endpoint alojado compatible con Photon disponible para evaluación:

```sh
curl "https://photon.mailwoman.post/api?q=berlin&limit=3"
```

Las especificaciones OpenAPI 3.1 para los tres servidores se distribuyen en cada paquete y
en [mailwoman.post/openapi](https://mailwoman.post/openapi/photon.json).

## Comparativa

Esta tabla compara lo que necesita cada sistema para ejecutarse. No compara precisión.
Mailwoman nació como un fork de Pelias Parser e incluye servidores compatibles a nivel de
protocolo con los otros tres.

|                                       | Mailwoman                                                      | libpostal                 | Nominatim                       | Photon                          |
| ------------------------------------- | -------------------------------------------------------------- | ------------------------- | ------------------------------- | ------------------------------- |
| Huella                                | Modelo ~22 MiB + nomenclátor SQLite                            | Archivo de datos multi-GB | PostgreSQL + importación planet | Índice Elasticsearch/OpenSearch |
| Se ejecuta en el navegador            | Sí (WASM)                                                      | No                        | No                              | No                              |
| Análisis → componentes etiquetados    | Sí, con puntuaciones por nodo (calibración isotónica opcional) | Sí                        | —                               | —                               |
| Geocodificación directa + inversa     | Sí (nomenclátor Who's On First)                                | No (solo análisis)        | Sí                              | Sí                              |
| Autocompletado / sugerencias          | Sí (API compatible con Photon)                                 | No                        | No                              | Sí                              |
| Anotaciones (zona horaria, moneda, …) | Sí, bloque al estilo OpenCage                                  | No                        | No                              | No                              |

## Cómo funciona

El trabajo se divide en dos partes:

- **El modelo aprende la gramática de las direcciones.** Un transformer byte-stem
  determinista de 22,6 M de parámetros (~22 MiB en int8) ejecuta clasificación de tokens BIO
  sobre un esquema postal de 49 etiquetas para identificar calles, unidades, localidades y
  códigos postales sin alucinaciones generativas.
- **El nomenclátor aporta conocimiento geográfico.** Una base de datos SQLite de Who's On
  First con trazabilidad de origen resuelve los componentes analizados a lugares reales y
  coordenadas.

El conocimiento del nomenclátor llega al modelo en inferencia como _características suaves
de entrada_ (anclas). Estas características orientan la decisión del modelo y nunca la
anulan. En términos del ecosistema LLM, equivale a RAG aplicado a clasificación de tokens.
Cada componente analizado registra una puntuación bruta de etiqueta emitida por el
decodificador neuronal, y una tabla opcional de calibración isotónica (`createCalibrator`)
permite asignar esas puntuaciones brutas a frecuencias observadas de etiqueta para una
versión de modelo coincidente. El analizador predeterminado en Node.js no aplica tabla de
calibración (consulte [Qué puede indicar una puntuación de
confianza](https://mailwoman.post/explanation/confidence-and-limits)).

Para la versión detallada, consulte [Qué es Mailwoman](https://mailwoman.post/product).

## Cobertura de locales

El modelo global unificado byte-stem procesa tanto escritura latina como CJK en un solo
cabezal de 49 etiquetas. Los objetivos de soporte se declaran en
[`packages/codex/lib/support/targets.json`](./packages/codex/lib/support/targets.json),
donde cada país y sistema de escritura listado cuenta con casos de prueba superados y
controles de publicación:

| Profundidad de soporte  | Países (sistemas de escritura de entrada)                                              | Evidencia                                                                                                                  |
| ----------------------- | -------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- |
| **Punto de dirección**  | US (`en-Latn`), FR (`fr-Latn`), NO (`nb-Latn`)                                         | Casos de prueba de pipeline completo, registros nacionales de puntos de dirección y requisitos de evaluación (`v25`/`v26`) |
| **Calle**               | CA (`en-Latn`), IN (`en-Latn`), BR (`pt-Latn`), MX (`es-Latn`), ZA (`en-Latn`)         | Casos de prueba a nivel de calle y requisitos de evaluación por país sobre datos reservados                                |
| **Localidad**           | GB, NZ, DE, ES, IT, AT, AU, BE, CH, NL, PL, PT, SE, UY (latino), más US (`ja-Jpan`)    | Casos de prueba a nivel de localidad, paneles de coordenadas por país y requisitos de publicación                          |
| **Código postal / CJK** | JP (`ja-Jpan`), más análisis byte-stem unificado y paneles de coordenadas para KR y TW | Casos de prueba de código postal para JP y paneles de coordenadas de 20 000 filas para JP, KR y TW                         |

La [demo en el navegador](https://mailwoman.post/demo) utiliza el mismo modelo global. Las
mediciones por país y los detalles de cobertura se encuentran en la
[declaración de alcance](./docs/articles/reference/support.mdx) y en los
[informes de evaluación](./docs/records/evals/).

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
distorsionar las clasificaciones.

```sh
# Buscar establecimientos individuales en un lugar o cerca de él
mailwoman poi "gas station near Springfield, IL" --db poi.db

# Listar lugares administrativos que intersectan una caja delimitadora WGS-84
mailwoman places --bbox=-0.2,51.45,0.05,51.55 --depth locality --format text

# Construir la base auxiliar sellada poi-rollups.db para clasificaciones multiciudad y multipaís
mailwoman gazetteer build poi rollups
```

Consulte la [guía de configuración MCP](https://mailwoman.post/guides/use-mcp), la
[guía de clasificación y agregación de POI](https://mailwoman.post/guides/aggregate-pois) y la
[guía de lugares en caja delimitadora](https://mailwoman.post/guides/find-places-in-bbox).

## Emparejamiento de registros, enriquecimiento y paquetes del ecosistema

`mailwoman` es el punto de entrada principal al conjunto de herramientas de inteligencia de
direcciones `@mailwoman/*`. Los paquetes adicionales cubren emparejamiento de registros,
formateo, enriquecimiento geográfico y herramientas para agentes:

| Paquete                                                        | Qué hace                                                                                                        |
| -------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| [`@mailwoman/match`](./packages/match)                         | Emparejador de registros geocode-first: agrupar en bloques → puntuar → consolidar (Fellegi-Sunter)              |
| [`@mailwoman/entity-resolution`](./packages/entity-resolution) | Resolver registros de direcciones desordenados a entidades geocodificadas y exportar GeoJSON                    |
| [`@mailwoman/address-id`](./packages/address-id)               | Clave primaria estable de dirección (`<state>.<H3-cell>.<hash>`) para cruces y deduplicación                    |
| [`@mailwoman/annotations`](./packages/annotations)             | Compositor de anotaciones al estilo OpenCage detrás de los servidores compatibles                               |
| [`@mailwoman/timezone-lookup`](./packages/timezone-lookup)     | Coordenada → zona horaria IANA (punto en polígono, `node:sqlite`)                                               |
| [`@mailwoman/un-locode-lookup`](./packages/un-locode-lookup)   | Lugar → códigos comerciales de ubicación UN/LOCODE                                                              |
| [`@mailwoman/nuts-lookup`](./packages/nuts-lookup)             | Coordenada de la UE → regiones estadísticas NUTS                                                                |
| [`@mailwoman/codex`](./packages/codex)                         | Formateador de direcciones postales (componentes → cadena por país) + los datos de referencia subyacentes       |
| [`@mailwoman/mcp`](./packages/mcp)                             | Servidor MCP que expone análisis, geocodificación, búsqueda POI y exportación OverpassQL a agentes por stdio    |
| [`@mailwoman/poi-taxonomy`](./packages/poi-taxonomy)           | Léxico de categorías tras la detección de consultas POI: instantánea de taxonomía Overture + tabla de sinónimos |

## Licencia

Mailwoman tiene licencia dual:

- **[AGPL-3.0-only](https://www.gnu.org/licenses/AGPL-3.0.html)** para uso de código
  abierto. Permite usar, modificar y redistribuir el software, con la obligación de
  compartir las modificaciones y, en servicios de red, el código fuente.
- **Licencia comercial** para uso propietario o comercial sin la obligación de publicación
  del código fuente de la AGPL. Escriba a `hello@sister.software`.

Las notas de publicación se encuentran en la [página de releases de GitHub](https://github.com/sister-software/mailwoman/releases).
Hay una réplica oficial del código fuente en la UE alojada en [openCode](https://gitlab.opencode.de/sister-software/mailwoman),
y los pesos preentrenados del modelo se publican en [Hugging Face](https://huggingface.co/sister-software).
Mailwoman también figura en el [Interoperable Europe OSS Catalogue](https://interoperable-europe.ec.europa.eu/eu-oss-catalogue/solutions/mailwoman)
y está documentado en la [OpenStreetMap Wiki](https://wiki.openstreetmap.org/wiki/Mailwoman).

La [política de privacidad](https://mailwoman.post/privacy) detalla qué datos se recopilan y
cuáles no. Los financiadores y patrocinadores pueden consultar nuestro archivo legible por
máquina [funding.json](https://mailwoman.post/funding.json).
Consulte las [Directrices de la comunidad](https://mailwoman.post/community-guidelines), las
[Directrices de extracción de datos](https://mailwoman.post/data-extraction-guidelines), la
[Retirada por derechos de autor](https://mailwoman.post/copyright-takedown) y la
[Retirada de datos](https://mailwoman.post/data-takedown) para procedimientos de gobernanza y
retirada. Informe vulnerabilidades de seguridad en privado siguiendo
[`SECURITY.md`](./SECURITY.md).

Las partes de Mailwoman derivadas de [Pelias Parser](https://github.com/pelias/parser)
permanecen bajo licencia MIT, y Mailwoman incluye datos de terceros bajo sus propios
términos. Consulte [`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md) para ver la lista
completa de atribuciones.

---

## Desarrollo de Mailwoman

> [!NOTE]
> **Esta sección es para trabajar _en_ Mailwoman dentro de este repositorio.** Si solo desea
> _utilizar_ Mailwoman, los paquetes publicados arriba son todo lo que necesita. No requiere
> clonar el repositorio, compilar código ni continuar leyendo.

Mailwoman es un monorepo Yarn 4: un paquete principal (`mailwoman`) más los workspaces con
alcance `@mailwoman/*` que lo componen. Comience por [`CONTRIBUTING.md`](./CONTRIBUTING.md) como mapa de
orientación (workspaces, lecturas recomendadas y pipeline de publicación) y
[`docs/articles/`](./docs/articles/) para el registro de diseño.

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
motor de reglas se retiró y la versión v7.0.0 lo eliminó del árbol (`@mailwoman/classifiers`
y la implementación `@mailwoman/core/{solver,classification}`). La última versión
independiente es el paquete congelado `@mailwoman/classifiers@6.x`. Quienes consumen el
paquete publicado utilizan únicamente el pipeline neuronal.

### Contribuciones

Cree un fork y abra un pull request contra `main` desde una rama de funcionalidad. Incluya
pruebas unitarias. La guía de trabajo con modelos (qué evaluaciones debe superar un cambio y
cómo añadir un subconjunto de datos de entrenamiento) se encuentra en
[`docs/engineering/CONTRIBUTING_MODEL_WORK.mdx`](./docs/engineering/CONTRIBUTING_MODEL_WORK.mdx).

## Agradecimientos

Este proyecto se apoya en el trabajo de la comunidad Pelias, OpenStreetMap, Who's On First,
OpenAddresses y el ecosistema geo abierto en general. Consulte
[`THIRD_PARTY_NOTICES.md`](./THIRD_PARTY_NOTICES.md).
