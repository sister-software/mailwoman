<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-active.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/dictionaries

Acceda desde Node a diccionarios de direcciones multilingües incluidos y metadatos postales por país sin gestionar descargas externas. Resuelva rutas de archivos de diccionarios directamente o lea palabras vacías específicas de cada idioma con una sola llamada de función.

## Instalación

```sh
npm install @mailwoman/dictionaries
```

## Inicio rápido

```ts
import { readLibPostalSingleWordStopwords, resourceDictionaryPath, sslAddressSpecsPath } from "@mailwoman/dictionaries"

const stopwords = await readLibPostalSingleWordStopwords("fr")
// Set { "la", "le", "des", … }

const streetTypesFile = resourceDictionaryPath("libpostal", "en", "street_types.txt")
const countryMetadataDir = sslAddressSpecsPath().toString()
```

## Datos incluidos

- **Diccionarios de libpostal** — tipos de vía, direccionales, términos de unidad y palabras vacías por idioma bajo `libpostal`.
- **Metadatos de Google libaddressinput** — especificaciones de formato de dirección y código postal por país mediante `sslAddressSpecsPath()`.
- **Tablas de referencia seleccionadas** — tablas complementarias de códigos postales y topónimos bajo `internal`.

Todas las funciones auxiliares de ruta se resuelven a través del manifiesto del paquete, de modo que las rutas funcionan de forma idéntica en copias locales del repositorio y en `node_modules` instalados.

## Atribución de datos

- Diccionarios de [libpostal](https://github.com/openvenues/libpostal) — MIT (© 2015 openvenues).
- Metadatos de direcciones de Google [libaddressinput](https://github.com/google/libaddressinput) — Apache-2.0.
- Tablas de referencia derivadas de [Who's On First](https://whosonfirst.org/) — consulte [whosonfirst.org/docs/licenses](https://www.whosonfirst.org/docs/licenses/).

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
