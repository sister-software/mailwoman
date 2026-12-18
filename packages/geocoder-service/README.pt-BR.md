<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-active.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/geocoder-service

Roteie cada consulta de geocodificação entre uma API hospedada e um mecanismo pronto no navegador — com detecção automática de modo offline, failover por prazo limite e delegação opcional ao Ordnance Survey Data Hub.

`@mailwoman/geocoder-service` separa a política de roteamento dos detalhes internos do mecanismo para que provedores remotos e locais permaneçam intercambiáveis e fáceis de testar.

## Instalação

```sh
npm install @mailwoman/geocoder-service
```

## Início rápido: hospedado primeiro com fallback offline

`GeocoderService` envia consultas ao seu provedor remoto enquanto o dispositivo está online e recorre automaticamente a um provedor local pronto quando está offline, quando o remoto responde `429` ou `5xx`, ou quando `remoteDeadlineMs` (padrão `6000` ms) expira:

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

Recusas `4xx` diferentes de `429` são propagadas diretamente em vez de acionar o fallback, garantindo que consultas inválidas cheguem ao chamador.

## Clientes do Ordnance Survey Data Hub (`@mailwoman/geocoder-service/os`)

Importe `@mailwoman/geocoder-service/os` para clientes TypeScript somente código que cobrem as APIs do Ordnance Survey. Forneça sua própria chave de API licenciada do OS Data Hub — este pacote não distribui nenhum dado OS ou PAF e não grava nenhuma resposta da API em disco.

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

## Principais exportações

| Ponto de entrada                 | Exportações                                                                                                                                                      |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/geocoder-service`    | `GeocoderService`, `DEFAULT_REMOTE_DEADLINE_MS`, `isUnavailableError`, `ProviderPlacement`, `GeocoderProvider`                                                   |
| `@mailwoman/geocoder-service/os` | `createOSPlacesClient`, `createOSLinkedIdentifiersClient`, `createOSNGDFeaturesClient`, `createOSHybridGeocoderProvider`, `OSHybridFallbackPolicy`, `OSAPIError` |

## Licença

Licenciamento duplo sob `AGPL-3.0-only OR LicenseRef-Commercial`. A licença comercial dispensa as obrigações de compartilhamento de código-fonte da AGPL — consulte [mailwoman.post/license](https://mailwoman.post/license).
