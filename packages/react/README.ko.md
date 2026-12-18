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

# @mailwoman/react

바로 마운트할 수 있는 탐색기, 순수 프레젠테이션 컴포넌트, 헤드리스 훅으로 React에서 주소 파싱, 지오코딩, POI 의도 분석 인터페이스를 구축하세요.

어떤 컴포넌트도 CSS를 자동으로 임포트하지 않으므로 루트 임포트는 서버 사이드 렌더링(SSR)과 Node.js에서 안전합니다. 무거운 신경망 WASM, SQLite, MapLibre 의존성은 루트 번들에 포함되지 않습니다.

## 설치

```sh
npm install @mailwoman/react react react-dom
```

## 빠른 시작

### 오프라인 POI 의도 탐색기

`POIExplorer`는 네트워크 호출이나 모델 가중치 없이 완전히 오프라인에서 자유 텍스트 POI 쿼리를 분류하고, 카테고리나 브랜드를 추출하여 OverpassQL을 생성합니다:

```tsx
import { POIExplorer } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

export function POISearchPage() {
	return <POIExplorer defaultText="Chinese restaurants in London" />
}
```

`poi.db`의 실시간 검색 결과도 함께 원한다면 선택적 `runLiveSearch` 콜백을 전달하세요.

### 주소 파싱 및 위치 해석 탐색기

`PipelineExplorer`는 주입된 `PipelineRuntime`을 통해 호스팅된 [`@mailwoman/api`](https://www.npmjs.com/package/@mailwoman/api) 서버, 로컬 엔드포인트 또는 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) 등 모든 파싱 및 위치 해석 백엔드에 연결됩니다:

```tsx
import { PipelineExplorer, type PipelineRuntime } from "@mailwoman/react"

import "@mailwoman/react/styles.css"

const runtime: PipelineRuntime = {
	ready: true,
	parseStageLabels: ["Parsing address", "Resolving place"],
	async runParse(input, { onStage }) {
		onStage(0)
		const response = await fetch("https://api.mailwoman.post/parse", {
			method: "POST",
			headers: { "content-type": "application/json" },
			body: JSON.stringify({ address: input }),
		})
		const data = await response.json()
		onStage(1)
		return {
			input,
			nodes: data.tree.roots,
			candidates: [],
		}
	},
}

export function AddressParserPage() {
	return <PipelineExplorer runtime={runtime} defaultAddress="1600 Amphitheatre Parkway, Mountain View, CA 94043" />
}
```

## 헤드리스 훅과 구성 요소

내보낸 훅과 순수 컴포넌트를 조합해 커스텀 UI를 직접 구성할 수 있습니다:

- **훅:** `usePOISearch`, `useParsePipeline`, `useReleaseRuntime`.
- **컴포넌트:** `ComponentTable`, `ResolvedPlace`, `CandidatePicker`, `SubjectPanel`, `OverpassBlock`, `LiveResultsBlock`, `KindBadge`, `PresetChips`, `CopyButton`, `LoadingIndicator`.
- **지도 컴포넌트:** MapLibre 기반 지도 컴포넌트는 `@mailwoman/react/map`에서 임포트하세요(선택적 피어 의존성 `maplibre-gl` 및 `react-map-gl` 필요). 덕분에 주소 파싱만 수행하는 앱에는 MapLibre가 포함되지 않습니다.

## 스타일과 테마

앱 루트에서 `@mailwoman/react/styles.css`를 한 번만 임포트하세요. 스타일시트는 CSS 사용자 지정 속성으로 구동되는 일반 `mw-` 클래스를 사용합니다(`@mailwoman/react/tokens.css`는 자동으로 임포트됩니다).

- 다크 모드를 활성화하려면 `<html>`에 `data-theme="dark"`를 설정하세요.
- 기본 제공 타이포그래피 스케일을 사용하려면 선택적으로 `@mailwoman/react/fonts.css`를 임포트하세요.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 제공됩니다. 상용 라이선스는 AGPL 소스 공개 의무를 면제합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
