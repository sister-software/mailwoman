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

# @mailwoman/codex

Formateador de direcciones postales por país, validador de formatos, generador de claves canónicas y biblioteca de referencia postal. Cubre 197 países sin llamadas de red ni bases de datos, y se ejecuta en Node, navegadores y edge workers.

## Instalación

```sh
npm install @mailwoman/codex
```

## Inicio rápido

```ts
import { formatAddress, formatAddressRow } from "@mailwoman/codex/address/format"

formatAddress(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// "1600 Pennsylvania Ave NW\nWashington, DC 20500"

formatAddress({ street: "Willy-Brandt-Straße", house_number: "1", locality: "Berlin", postcode: "10557" }, "DE", {
	singleLine: true,
})
// "Willy-Brandt-Straße 1, 10557 Berlin"

formatAddressRow({ locality: "Paris", region: "Île-de-France", postcode: "75008" }, "FR", { singleLine: true })
// { raw: "75008 Paris", components: { postcode: "75008", locality: "Paris" }, unplaced: ["region"], script: "latin" }
```

## Formatear, validar y emparejar

- **`formatAddress(components, country, options?)`** (`@mailwoman/codex/address/format`) genera líneas de sobre de forma predeterminada o une las líneas según la convención de una sola línea de cada país cuando se establece `singleLine: true`. Los componentes ausentes nunca dejan separadores sueltos, y un país desconocido devuelve `""`.
- **`formatAddressRow(components, country, options?)`** (`@mailwoman/codex/address/format`) devuelve la cadena formateada junto con los componentes colocados, cualquier etiqueta `unplaced` omitida por el formato de ese país y el orden de escritura elegido.
- **`validateRequiredComponents(components, country, options?)`** (`@mailwoman/codex/address/validate`) comprueba si un mapa de componentes satisface todos los campos obligatorios del formato postal registrado de un país.
- **`canonicalKey(components, options?)`** (`@mailwoman/codex/address/key`) genera una clave de emparejamiento determinista, en minúsculas y sin diacríticos para vincular registros.
- **`renderAddress(layout, components)`** (`@mailwoman/codex/address/render`) devuelve fragmentos `AddressPiece[]` etiquetados para resaltadores o renderizadores de interfaz personalizados.

```ts
import { canonicalKey } from "@mailwoman/codex/address/key"
import { validateRequiredComponents } from "@mailwoman/codex/address/validate"

validateRequiredComponents(
	{ house_number: "1600", street: "Pennsylvania Ave NW", locality: "Washington", region: "DC", postcode: "20500" },
	"US"
)
// { status: "valid", country: "US", missing: [], ... }

canonicalKey({
	house_number: "123",
	street: "Main",
	street_suffix: "St",
	locality: "Portland",
	region: "OR",
	postcode: "97201",
})
// "123|main|st|portland|or|97201"
```

## Tablas de referencia por país

La exportación raíz ofrece tablas postales normativas y tipos nominales para los principales sistemas de direcciones (`us`, `fr`, `gb`, `de`, `ca`, `au`, `jp`, `nz`):

```ts
import { fr, us } from "@mailwoman/codex"

us.matchTrailingSuffix("Amphitheatre Pkwy")
// { canonical: "PARKWAY", matched: "Pkwy" }

fr.departementOfCodePostal("75008")
// "75"
```

| Espacio de nombres | Contenido                                                                                                                        |
| ------------------ | -------------------------------------------------------------------------------------------------------------------------------- |
| `us`               | Sufijos de vía de USPS Pub 28, puntos cardinales, designadores de unidad, direcciones militares, tipos de ZIP, códigos de estado |
| `fr`               | Utilidades de código postal de La Poste, reglas CEDEX, tablas de département y région, tipos de vía                              |
| `gb`               | Utilidades de códigos postales de Royal Mail, naciones constitutivas, convenciones de ciudades postales                          |
| `de`               | Utilidades de Postleitzahl de Deutsche Post, códigos de Bundesland, sufijos de vía                                               |
| `ca`               | Utilidades de códigos postales de Canada Post, códigos de provincia, comprobaciones de FSA urbanas y rurales                     |
| `au`               | Utilidades de códigos postales de Australia Post y abreviaturas de estado                                                        |
| `jp`               | Tablas de prefecturas japonesas y utilidades de direcciones                                                                      |
| `nz`               | Utilidades de códigos postales y regiones de Nueva Zelanda                                                                       |

Los esqueletos de líneas de dirección provienen de [libaddressinput](https://github.com/google/libaddressinput) de Google (Apache-2.0) y de las plantillas UPU S42.

## Relacionados

- [`mailwoman`](https://www.npmjs.com/package/mailwoman) — analizar direcciones en texto libre en componentes estructurados
- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — validación sintáctica de códigos postales, detección de rangos y niveles de granularidad
- [`@mailwoman/resolver`](https://www.npmjs.com/package/@mailwoman/resolver) — resolver árboles analizados frente a un nomenclátor
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación del código fuente de la AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
