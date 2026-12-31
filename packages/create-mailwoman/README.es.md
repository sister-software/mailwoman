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

Requiere Node.js 24+ (`^24.24 || >=26.15.1`).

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

Con licencia `MIT` (consulte [`LICENSE`](./LICENSE)). Los paquetes de ejecución de Mailwoman instalados por las plantillas generadas mantienen su licencia dual `AGPL-3.0-only OR LicenseRef-Commercial` — consulte [mailwoman.post/license](https://mailwoman.post/license).
