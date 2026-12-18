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

# @mailwoman/flood

Consulte las designaciones del mapa de inundaciones para planificación (Flood Map for Planning) de la Environment Agency para Inglaterra con precisión a nivel de edificio. Este paquete ofrece un lector SQLite rápido indexado con H3 sobre polígonos oficiales sin simplificar y la canalización de compilación para `flood.db`.

## Instalación

```sh
npm install @mailwoman/flood
```

Requiere Node.js `^24.22.3 || >=26.13.1`.

## Inicio rápido

```ts
import { FloodZoneLookup } from "@mailwoman/flood"

using lookup = new FloodZoneLookup({
	databasePath: "/path/to/flood.db",
})

const reading = lookup.lookup(51.5007, -0.1246)
console.log(reading.kind, reading.zoneCode, reading.definition?.label)
```

## Lecturas

El lector mantiene estrictamente separadas las zonas designadas, las ausencias designadas y el territorio no cartografiado:

| Tipo                 | Significado                                                                                                        |
| -------------------- | ------------------------------------------------------------------------------------------------------------------ |
| `designated`         | La Environment Agency asigna `FZ2` o `FZ3` en esta coordenada, verificada contra anillos sin simplificar.          |
| `designated_absence` | El punto se encuentra dentro del área cartografiada de Inglaterra fuera de `FZ2` y `FZ3` (Flood Zone 1).           |
| `unknown`            | El punto se encuentra fuera del área de cobertura de Inglaterra (por ejemplo, Gales, Escocia o Irlanda del Norte). |

Cada lectura es una afirmación sobre el mapa de la autoridad y no una evaluación individual del riesgo de una propiedad. Flood Zone 1 no ofrece garantías respecto a aguas superficiales, aguas subterráneas, fallos del alcantarillado ni riesgo residual tras defensas contra inundaciones. Cada lectura incluye los límites declarados por la autoridad en `reading.limits`.

## Compilar la base de datos

Instale una sola vez la cuadrícula de datum UK OSTN15 para que la reproyección de OSGB36 a WGS84 conserve precisión métrica y, a continuación, compile y verifique contra el servicio OGC API Features de la Environment Agency con la CLI [`mailwoman`](https://www.npmjs.com/package/mailwoman):

```sh
projsync --area-of-use "United Kingdom"
mailwoman gazetteer build flood --verify
```

## Atribución de datos

Los datos de Flood Map for Planning y el límite de Inglaterra de la Office for National Statistics se publican bajo la Open Government Licence v3.0. Toda redistribución o exhibición pública de resultados de `flood.db` debe incluir ambos créditos:

> © Environment Agency copyright and/or database right 2025. All rights reserved.

> Contains National Statistics data © Crown copyright and database right 2025. Contains OS data © Crown copyright and database right 2025.

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
