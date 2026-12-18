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

# @mailwoman/variant-aliases

Asigna jerga regional y nombres locales de marcas a categorías canónicas de servicios y nombres comerciales visibles según la configuración regional (`locale`) del llamador. Convierte `servo` en `fuel` en Australia, `マクド` en `McDonald's` en Japón y `PFK` en `KFC` en Quebec sin dependencias externas en el momento de la búsqueda.

## Instalación

```sh
npm install @mailwoman/variant-aliases
```

## Inicio rápido

```ts
import { lookupVariantAliases } from "@mailwoman/variant-aliases"

const matches = lookupVariantAliases("servo", "en-AU")

for (const { alias, confidence } of matches) {
	const value = alias.kind === "amenity" ? alias.category : alias.brand
	console.log(value, confidence) // fuel 1
}
```

Un alias de servicio se resuelve en una categoría como `fuel`. Un alias de marca se resuelve en un nombre visible como `McDonald's`.

## Coincidencia de configuración regional

`lookupVariantAliases` recorta los espacios en blanco alrededor, convierte la entrada a minúsculas y compara la frase completa contra la tabla de alias incluida. Nunca extrae subcadenas de una consulta más larga ni aplica coincidencia difusa.

| Relación de configuración regional | Confianza        |
| ---------------------------------- | ---------------- |
| Etiqueta de locale exacta          | `1`              |
| Subetiqueta de idioma compartida   | `0.5`            |
| Idioma diferente                   | Sin coincidencia |

La comparación de configuración regional distingue entre mayúsculas y minúsculas, por lo que conviene pasar etiquetas BCP 47 con uso coherente de mayúsculas y minúsculas como `en-AU` o `fr-CA`. Por ejemplo, `servo` consultado con `en-US` sigue coincidiendo con la entrada `en-AU` mediante reserva por idioma con una confianza de `0.5`.

## API

- `lookupVariantAliases(text, locale)` devuelve los alias coincidentes ordenados de mayor a menor confianza.
- `resolveLocaleScope(locales, locale)` evalúa directamente la coincidencia del ámbito de locale. Una lista de locales `null` no tiene restricciones, mientras que una entrada con ámbito sin locale detectado devuelve `null`.
- `getAllAliases()` devuelve todos los registros de alias incluidos de solo lectura.
- `VARIANT_ALIAS_VERSION` identifica la versión de la tabla incluida.

Para la búsqueda completa de taxonomía de categorías y marcas, consulte [`@mailwoman/poi-taxonomy`](https://www.npmjs.com/package/@mailwoman/poi-taxonomy).

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartir el código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
