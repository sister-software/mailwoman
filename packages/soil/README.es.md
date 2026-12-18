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

# @mailwoman/soil

Consulte las distribuciones de capacidad de uso del suelo USDA NRCS SSURGO en cualquier coordenada de Estados Unidos. Este paquete proporciona un lector SQLite indexado por H3 y la canalización de compilación para `soil.db`, preservando mezclas de suelo multicomponente, fechas de levantamiento y estados explícitos de ausencia.

## Instalación

```sh
npm install @mailwoman/soil
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { SoilCapabilityLookup } from "@mailwoman/soil"

using lookup = new SoilCapabilityLookup({
	databasePath: "/path/to/soil.db",
})

const reading = lookup.lookup(41.5868, -93.625)

if (reading.kind === "designated" && reading.distribution) {
	console.log(reading.distribution.topClass, reading.distribution.topClassShare, reading.distribution.classShares)
	console.log(reading.surveyArea?.areaSymbol, reading.surveyArea?.saverest, reading.surveyArea?.surveySourceDate)
}
```

## Capacidades

- **Distribuciones de capacidad ponderadas por área:** La mayoría de las unidades cartográficas SSURGO contienen múltiples componentes de suelo. Cada celda H3 de resolución 9 almacena `classShares`, `topClass`, `topClassShare`, `otherShare` y `mappedShare` para que quien consulta vea siempre qué proporción de una celda corresponde a la clase principal.
- **Cinco estados de lectura diferenciados:** Separa las tierras clasificadas como no aptas para el cultivo (clase `"8"` en `classShares`) de `unratedShare`, `notRateableShare` (agua y roca), `noDataShare` (`NOTCOM`/`NOTPUB`) y `unknown` fuera de la cobertura relevada.
- **Procedencia de levantamiento con doble fecha:** Registra para cada área de levantamiento tanto la fecha anual de actualización tabular del NRCS (`saverest`) como la fecha subyacente del levantamiento de campo (`surveySourceDate`), el título y las escalas cartográficas.
- **Vocabulario literal de tierras agrícolas condicionales:** Preserva intactas las cadenas de tierras agrícolas del NRCS junto con `FarmlandScope` (`farmlandScope`) para distinguir las tierras agrícolas de primera calidad definidas a nivel nacional de las designaciones estatales y locales.
- **Límites explícitos del producto:** Cada lectura incluye las advertencias del NRCS de uso exclusivo para planificación en `reading.limits`, ya que los datos SSURGO no sustituyen las pruebas de suelo in situ.

## Compilar la base de datos

Compile y verifique un área de levantamiento o un estado completo frente a USDA Soil Data Access usando la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build and verify one county survey area
mailwoman gazetteer build soil --area IA153 --verify

# Build and verify an entire state
mailwoman gazetteer build soil --region IA --verify
```

## Atribución de datos

Los datos de levantamiento de suelos son información pública publicada por el U.S. Department of Agriculture, Natural Resources Conservation Service (USDA NRCS SSURGO). Cada base de datos compilada almacena el crédito solicitado por la agencia en `layer_manifest.attribution`:

> U.S. Department of Agriculture, Natural Resources Conservation Service.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
