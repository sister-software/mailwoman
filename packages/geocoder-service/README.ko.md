<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-334155?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-1d40bc?style=flat-square" alt="한국어"></a>
</p>

# @mailwoman/geocoder-service

자동 오프라인 감지, 제한 시간 페일오버, 그리고 선택적 Ordnance Survey Data Hub 위임 기능과 함께 모든 지오코딩 쿼리를 호스팅 API와 준비된 브라우저 내 엔진 사이에서 라우팅합니다.

`@mailwoman/geocoder-service`는 라우팅 정책을 엔진 내부 구현과 분리하여 원격 및 로컬 프로바이더를 쉽게 교체하고 테스트할 수 있도록 합니다.

## 설치

```sh
npm install @mailwoman/geocoder-service
```

## 빠른 시작: 호스팅 우선 및 오프라인 폴백

`GeocoderService`는 기기가 온라인 상태일 때 원격 프로바이더로 쿼리를 전송하며, 오프라인 상태이거나 원격 프로바이더가 `429` 또는 `5xx`를 반환하거나 `remoteDeadlineMs`(기본값 `6000` ms)가 만료되면 준비된 로컬 프로바이더로 자동 폴백합니다:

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

`429`를 제외한 `4xx` 거부는 폴백하지 않고 그대로 전파되므로 잘못된 쿼리가 호출자에게 전달됩니다.

## Ordnance Survey Data Hub 클라이언트 (`@mailwoman/geocoder-service/os`)

Ordnance Survey API를 다루는 코드 전용 TypeScript 클라이언트를 사용하려면 `@mailwoman/geocoder-service/os`를 가져오세요. 라이선스를 보유한 본인의 OS Data Hub API 키를 제공해야 합니다 — 이 패키지는 OS 또는 PAF 데이터를 전혀 포함하지 않으며 API 응답을 디스크에 기록하지 않습니다.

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

## 주요 내보내기

| 진입점                           | 내보내기                                                                                                                                                         |
| -------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `@mailwoman/geocoder-service`    | `GeocoderService`, `DEFAULT_REMOTE_DEADLINE_MS`, `isUnavailableError`, `ProviderPlacement`, `GeocoderProvider`                                                   |
| `@mailwoman/geocoder-service/os` | `createOSPlacesClient`, `createOSLinkedIdentifiersClient`, `createOSNGDFeaturesClient`, `createOSHybridGeocoderProvider`, `OSHybridFallbackPolicy`, `OSAPIError` |

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 코드 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참조하세요.
