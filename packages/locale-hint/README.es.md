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

# @mailwoman/locale-hint

Detección de configuración regional rápida y sin diccionarios para consultas de direcciones. Deriva un `LocaleHint` clasificado a partir de la composición de escrituras, los formatos de código postal y las preferencias del llamador sin cargar diccionarios de topónimos.

## Instalación

```sh
npm install @mailwoman/locale-hint @mailwoman/postcode
```

## Inicio rápido

```ts
import { detectLocale } from "@mailwoman/locale-hint"
import { computeQueryShape } from "@mailwoman/postcode/recognizer/query-shape"

const shape = computeQueryShape("10 Downing Street, London SW1A 2AA")
const hint = detectLocale(shape)

console.log(hint.locale) // "en-GB"
console.log(hint.confidence, hint.source)
console.log(hint.alternatives)
```

## Cómo funciona la precedencia

`detectLocale(shape, opts?)` se ejecuta de forma síncrona y devuelve un `LocaleHint` que contiene `locale` seleccionado, `confidence`, `alternatives` ordenadas, proporciones de `script` detectadas y `source`:

1. **Indicación explícita del llamador (`opts.hint`):** Siempre prevalece con `source: "caller"` y confianza `1`, mientras sigue poblando `alternatives` a partir de la estructura de la entrada.
2. **Configuración regional del entorno (`opts.environmentLocale`):** Prevalece con `source: "environment"` cuando no se pasa ninguna indicación explícita.
3. **Detección estructural:** Puntúa escrituras no latinas (`scoreByScript`) y formas distintivas de código postal (`scoreByPostcode`).
4. **Respaldo del equipo (`opts.machinePreferences`):** Se aplica solo cuando no coincide ninguna evidencia de escritura ni de código postal.

## Exportaciones

- `detectLocale(shape, opts?)` — detector síncrono principal que devuelve `LocaleHint`
- `scoreByScript(shape)` — evaluador de candidatos de configuración regional basado en escritura
- `scoreByPostcode(shape)` — evaluador de candidatos de configuración regional basado en formato de código postal
- `scoreFallback(shape)` — evaluador predeterminado de candidatos de respaldo

## Relacionado

- [`@mailwoman/postcode`](https://www.npmjs.com/package/@mailwoman/postcode) — `computeQueryShape` produce la entrada `QueryShape`
- [`@mailwoman/kind-classifier`](https://www.npmjs.com/package/@mailwoman/kind-classifier) — clasifica el tipo de consulta a partir de la entrada normalizada y `QueryShape`
- [`@mailwoman/core`](https://www.npmjs.com/package/@mailwoman/core) — tipo `LocaleHint` y coordinador del pipeline
- [Documentación de Mailwoman](https://mailwoman.post)

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
