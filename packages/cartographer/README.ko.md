<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# @mailwoman/cartographer

Protomaps 베이스맵, Mailwoman 라이트 및 다크 테마, 바로 사용할 수 있는 지리공간 오버레이를 기반으로 MapLibre GL 벡터 지도 스타일을 구성합니다.

## 설치

```sh
npm install @mailwoman/cartographer
```

Node.js `^24.22.3 || >=26.13.1`이 필요합니다.

## 빠른 시작

Protomaps 전 세계 타일셋에서 독립 실행형 MapLibre GL 스타일을 생성합니다:

```ts
import { createBasemapStyle, createNativeBasemapStyle } from "@mailwoman/cartographer"

const standalone = createBasemapStyle({
	style: "mailwoman",
	lang: "en",
	tileJSON: {
		tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
		minzoom: 0,
		maxzoom: 15,
	},
})

const mapStyle = createNativeBasemapStyle({
	tiles: ["https://tiles.mailwoman.post/planet.v4/{z}/{x}/{y}.mvt"],
	colorMode: "dark",
	variant: "street",
	lang: "ja",
})
```

## 주요 기능

- **독립형 베이스맵 스타일(`createBasemapStyle`, `createNativeBasemapStyle`):** Protomaps 기본 스타일(`light`, `dark`, `white`, `grayscale`, `black`)과 Mailwoman의 `mailwoman` 및 `mailwoman-dark` 테마에 대해 현지화된 라벨이 포함된 단일 소스 MapLibre GL `StyleSpecification` 객체를 생성합니다.
- **다중 소스 스타일 합성(`StyleSpecificationComposer`):** 기본 벡터 타일에 선택적인 도로, 건물, 토지 피복, 수목, 수심 측량 및 지형 DEM 소스를 결합하며, 분할 타일셋이 생략되면 기본 타일셋으로 폴백합니다.
- **사용자 지정 팔레트 및 테마(`MailwomanBaseFlavor`, `MailwomanDarkFlavor`, `GuideMapPalette`):** 일본 안내 지도에서 영감을 받은 라이트·다크 테마와 함께 글꼴, 스프라이트, 색상 헬퍼를 제공합니다.
- **지리공간 오버레이:** 미국 인구조사국 US Census TIGER 조사구 및 블록(`TIGERLayers`)과 FCC 광대역 가용성 등급(`BroadbandDataCollectionLayers`, `createBDCLayer`)용 사전 구성된 MapLibre 레이어 정의를 포함합니다.
- **타일 헬퍼:** `@mailwoman/cartographer/tiles/*` 아래에서 TileJSON 스키마와 타일 좌표 유틸리티를 내보냅니다.

## 라이선스

`AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스로 배포됩니다. 상용 라이선스를 사용하면 AGPL 소스 공개 의무가 면제됩니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
