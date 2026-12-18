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

# @mailwoman/geocoder-service

Dirija cada consulta de geocodificación entre una API alojada y un motor listo en el navegador — con detección automática sin conexión, conmutación por vencimiento de plazo y delegación opcional a Ordnance Survey Data Hub.

`@mailwoman/geocoder-service` separa la política de enrutamiento de los detalles internos del motor para que los proveedores remotos y locales sigan siendo intercambiables y fáciles de probar.

## Instalación

```sh
npm install @mailwoman/geocoder-service
```

## Inicio rápido: remoto primero con respaldo sin conexión

`GeocoderService` envía consultas a su proveedor remoto mientras el dispositivo tiene conexión y recurre automáticamente a un proveedor local listo cuando está sin conexión, cuando el proveedor remoto responde `429` o `5xx`, o cuando vence `remoteDeadlineMs` (por defecto `6000` ms):

```ts
import { GeocoderService, ProviderPlacement, type GeocoderProvider } from "@mailwoman/geocoder-service"

const remote: GeocoderProvider<string, { lat: number; lon: number }> = {
	id: "mailwoman-api",
	placement: ProviderPlacement.Remote,
	isReady: () => true,
	async geocode(query, { signal }) {
		const res = await fetch("https://api.mailwoman.post/geocode", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ address: query }),
			signal,
		})
		if (!res.ok) throw Object.assign(new Error("API error"), { status: res.status })
		return res.json()
	},
}

const local: GeocoderProvider<string, { lat: number; lon: number }> = {
	id: "browser-wasm",
	placement: ProviderPlacement.Local,
	isReady: () => true,
	async geocode(query) {
		/* run your in-browser Mailwoman worker */
		return { lat: 37.422, lon: -122.084 }
	},
}

const service = new GeocoderService({
	remote,
	local,
	connectivity: () => ({ online: navigator.onLine, reachable: true }),
	remoteDeadlineMs: 4000,
})

const outcome = await service.geocode("1600 Amphitheatre Parkway, Mountain View, CA")
console.log(outcome.providerID, outcome.placement, outcome.answer)
```

Los rechazos `4xx` distintos de `429` se propagan directamente en lugar de activar el respaldo, para que las consultas no válidas lleguen al llamador.

## Clientes de Ordnance Survey Data Hub (`@mailwoman/geocoder-service/os`)

Importe `@mailwoman/geocoder-service/os` para obtener clientes TypeScript de solo código para las API de Ordnance Survey. Proporcione su propia clave API con licencia de OS Data Hub — este paquete no incluye datos de OS ni de PAF y no escribe ninguna respuesta de la API en disco.

```ts
import {
	createOSHybridGeocoderProvider,
	createOSLinkedIdentifiersClient,
	createOSNGDFeaturesClient,
	createOSPlacesClient,
	OSHybridFallbackPolicy,
} from "@mailwoman/geocoder-service/os"

const apiKey = process.env.OS_DATA_HUB_API_KEY!

const placesClient = createOSPlacesClient({ apiKey })
const linkedClient = createOSLinkedIdentifiersClient({ apiKey })
const ngdClient = createOSNGDFeaturesClient({ apiKey })

// Direct OS Places lookup
const found = await placesClient.find({ query: "10 Downing Street, London SW1A 2AA" })

// Local-first hybrid provider: short-circuits non-GB and non-address queries locally,
// then delegates GB addresses to OS Places API with optional UPRN/USRN/TOID enrichment
const hybrid = createOSHybridGeocoderProvider({
	local: localMailwomanProvider,
	placesClient,
	linkedIdentifiersClient: linkedClient,
	enrichLinkedIdentifiers: true,
	fallbackOnError: OSHybridFallbackPolicy.Local,
})
```

## Exportaciones principales

| Punto de entrada                 | Exportaciones                                                                                                                                                    |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/geocoder-service`    | `GeocoderService`, `DEFAULT_REMOTE_DEADLINE_MS`, `isUnavailableError`, `ProviderPlacement`, `GeocoderProvider`                                                   |
| `@mailwoman/geocoder-service/os` | `createOSPlacesClient`, `createOSLinkedIdentifiersClient`, `createOSNGDFeaturesClient`, `createOSHybridGeocoderProvider`, `OSHybridFallbackPolicy`, `OSAPIError` |

## Licencia

Con licencia dual bajo `AGPL-3.0-only OR LicenseRef-Commercial`. La licencia comercial exime de las obligaciones de compartición de código fuente de AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
