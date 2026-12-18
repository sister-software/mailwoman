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

# @mailwoman/zoning

Consulte los planes de zonificación adoptados por las autoridades locales de Irlanda en cualquier coordenada. Este paquete proporciona un lector SQLite indexado por H3 y una canalización de compilación local para `zoning-ireland.db`, devolviendo el código de zona legal literal de cada autoridad, la correspondencia nacional Generalised Zoning Type, los metadatos del plan y su período de vigencia.

## Instalación

```sh
npm install @mailwoman/zoning
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { ZoningLookup } from "@mailwoman/zoning"

using lookup = new ZoningLookup({
	databasePath: "/path/to/zoning-ireland.db",
})

const reading = lookup.lookup(53.3498, -6.2603)

if (reading.kind === "designated") {
	for (const zone of reading.designations) {
		console.log(zone.jurisdiction.name, zone.localCode, zone.crosswalk?.code, zone.plan.validTo)
	}
}
```

## Capacidades

- **Lecturas basadas solo en presencia (`designated` frente a `unknown`):** Devuelve `designated` cuando uno o más polígonos de planes adoptados contienen el punto, o `unknown` en caso contrario. La ausencia de un polígono nunca afirma que el terreno carezca de zonificación. Solo un polígono explícitamente no zonificado establece `unzoned: true`.
- **Códigos locales literales más correspondencias por polígono:** Preserva el `localCode` legal de cada autoridad local junto con el código genérico nacional `IE-GZT` (`crosswalk`), ya que un mismo código local puede corresponder a múltiples tipos genéricos según el polígono.
- **Metadatos completos del plan y superposiciones:** Devuelve cada polígono superpuesto cuando un Local Area Plan se solapa con un Development Plan, junto con `plan.level` (`DP`, `LAP`, `SDZ`), `validFrom`, `validTo` y `currentPlan`.
- **Cobertura en toda Irlanda:** Representa 30 de las 31 autoridades locales de la República de Irlanda a partir de la exportación nacional de MyPlan.ie (Donegal County Council no está incluido en la exportación publicada).

## Compilar la base de datos

Compile y verifique `zoning-ireland.db` localmente con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
# Build the national layer from the published MyPlan.ie export
mailwoman gazetteer build zoning

# Verify against the Department's live feature service
mailwoman gazetteer build zoning --verify
```

## Licencia y atribución de datos

Este paquete npm distribuye únicamente código. Las bases de datos `zoning-ireland.db` compiladas son **solo para compilación local** (`tier: build-local`, `license: NOASSERTION`) y no se redistribuyen porque los avisos publicados en MyPlan.ie y `data.gov.ie` hacen referencia a derechos de autor de terceros (`© Tailte Éireann. All rights reserved. License No. 2023/OSi_NMA_073`).

El Department of Housing, Local Government and Heritage indica que los datos de Generalised Zoning Types no constituyen definiciones legales de la zonificación estatutaria de las autoridades locales. Verifique siempre los límites vinculantes de zonificación directamente ante la autoridad local correspondiente.

## Licencia

Con doble licencia bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
