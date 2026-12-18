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

# @mailwoman/coastal

Consulte el National Coastal Erosion Risk Mapping (NCERM) de la Environment Agency para Inglaterra en cualquier coordenada bajo un escenario de gestión, un horizonte temporal y un margen climático determinados. Este paquete proporciona un lector SQLite rápido indexado con H3 y el pipeline de compilación para `coastal-england.db`.

## Instalación

```sh
npm install @mailwoman/coastal
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { CoastalErosionLookup, DEFAULT_NCERM_SCENARIO } from "@mailwoman/coastal"

using lookup = new CoastalErosionLookup({
	databasePath: "/path/to/coastal-england.db",
})

const reading = lookup.lookup(50.7433, 0.2003, DEFAULT_NCERM_SCENARIO)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.distanceM, zone.defenceType, zone.policy)
	}
}

const instability = lookup.groundInstabilityAt(50.7433, 0.2003)
```

## Lecturas y escenarios

Cada consulta requiere una clave de escenario y devuelve `designated` o `unknown`. Las claves de escenario no reconocidas lanzan un error para que un error tipográfico nunca pase por un resultado vacío.

| Tipo         | Significado                                                                                                       |
| ------------ | ----------------------------------------------------------------------------------------------------------------- |
| `designated` | Uno o más polígonos oficiales de erosión correspondientes al escenario solicitado contienen la coordenada.        |
| `unknown`    | Ningún polígono de erosión de ese escenario contiene el punto. Esta lectura nunca afirma que el lugar sea seguro. |

NCERM no publica una huella de extensión cartografiada, por lo que esta capa no cuenta con una lectura `designated_absence`. Una coordenada fuera de cualquier polígono puede encontrarse tierra adentro o en un tramo de costa no cartografiado.

Doce escenarios abarcan tres ejes, identificados sin el prefijo `NCERM_` (por ejemplo `NFI_2055_0CC` o `SMP_2105_95CC`, con `DEFAULT_NCERM_SCENARIO` establecido en `NFI_2055_0CC`):

| Eje                  | Valores                                                                                |
| -------------------- | -------------------------------------------------------------------------------------- |
| Escenario de gestión | `NFI` (sin intervención futura) o `SMP` (con Shoreline Management Plans implementados) |
| Horizonte temporal   | `2055` (mediano plazo) o `2105` (largo plazo)                                          |
| Margen climático     | `0CC` (actualidad), `70CC` (percentil 70 de UKCP18 RCP8.5), `95CC` (percentil 95)      |

Los polígonos de inestabilidad del terreno describen un peligro independiente, residen en su propia tabla y solo se exponen mediante `groundInstabilityAt(latitude, longitude)`.

## Compilar la base de datos

Instale una sola vez la cuadrícula de datum OSTN15 del Reino Unido para que la reproyección de OSGB36 a WGS84 mantenga una precisión métrica; después compile y verifique frente al servicio OGC API Features de la Environment Agency con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build coastal --verify
```

## Atribución de datos

Los datos NCERM para Inglaterra se publican bajo la Open Government Licence v3.0. Toda redistribución o exhibición pública de resultados procedentes de `coastal-england.db` debe incluir este crédito:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

La Environment Agency indica que los datos NCERM no pueden proporcionar detalles sobre propiedades individuales ni realizan afirmación alguna sobre inundaciones. Cada lectura incluye las limitaciones del producto de la autoridad en `reading.limits`.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
