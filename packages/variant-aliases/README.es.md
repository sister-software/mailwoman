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
