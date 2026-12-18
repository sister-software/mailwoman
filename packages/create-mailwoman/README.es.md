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

# create-mailwoman

Pase de un directorio vacío a un proyecto Mailwoman en funcionamiento con un solo comando. Elija entre cinco plantillas listas para producción que cubren análisis en el navegador con WASM, APIs en Docker, proxies de geocodificación compatibles, deduplicación de CRM y capas privadas de direcciones BYOD.

## Inicio rápido

Ejecute el asistente interactivo:

```sh
npm create mailwoman
```

O pase opciones para generar el proyecto sin preguntas interactivas:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Requiere Node.js 24+ (`^24.22.3 || >=26.13.1`).

## Plantillas

| Plantilla            | Qué incluye                                                                                                                                                                          |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `checkout-browser`   | Analizador de direcciones de campo único para navegador con Vite + TypeScript impulsado por [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | Pila de Docker Compose para `ghcr.io/sister-software/mailwoman` con montajes de datos de solo lectura y un script de prueba rápida (smoke test)                                      |
| `drop-in-proxy`      | Servidor de compatibilidad con Nominatim, Photon o libpostal con un script de comparación de tráfico sombra                                                                          |
| `warehouse-dedupe`   | Análisis por lotes de direcciones CRM en CSV y JSONL y deduplicación Fellegi-Sunter con `mailwoman` y `@mailwoman/match`                                                             |
| `byod-address-layer` | Generador privado de capas de direcciones en SQLite (`custom-address-points` y `os-addressbase`), servidor OGC API y delegación opcional `--with-os` a Ordnance Survey               |

Los archivos iniciales generados utilizan `UNLICENSED` de forma predeterminada para que el código base nunca someta el código de su aplicación a AGPL. Los paquetes de Mailwoman en tiempo de ejecución conservan su propia licencia dual.

## Opciones de CLI

| Opción                         | Descripción                                                                       |
| ------------------------------ | --------------------------------------------------------------------------------- |
| `-t, --template <name>`        | Nombre de la plantilla inicial                                                    |
| `--adapter <name>`             | Adaptador proxy para `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`)  |
| `--with-os`                    | Incluir el asistente opcional de Ordnance Survey Data Hub en `byod-address-layer` |
| `--pm <manager>`               | Gestor de paquetes para instalaciones (`npm`, `yarn`, `pnpm`, `bun`)              |
| `--mailwoman-version <semver>` | Fijar una versión específica de los paquetes Mailwoman                            |
| `-y, --yes`                    | Aceptar los valores predeterminados sin preguntas interactivas                    |
| `--install` / `--no-install`   | Ejecutar u omitir la instalación de dependencias                                  |
| `--force`                      | Escribir en un directorio de destino no vacío                                     |
| `--list`                       | Mostrar las plantillas disponibles y salir                                        |
| `-v, --version`                | Mostrar la versión y salir                                                        |
| `-h, --help`                   | Mostrar la ayuda y salir                                                          |

## Próximos pasos

Después de generar la estructura, entre en el nuevo proyecto y ejecute el comando de inicio de la plantilla:

```sh
# checkout-browser
cd my-app && npm run dev

# api-docker
cd my-app && cp .env.example .env && node scripts/pull-data.mjs && docker compose up -d

# drop-in-proxy
cd my-app && npm run start:libpostal

# warehouse-dedupe
cd my-app && npm run dedupe

# byod-address-layer
cd my-app && npm run build:custom:dry
```

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de divulgación de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
