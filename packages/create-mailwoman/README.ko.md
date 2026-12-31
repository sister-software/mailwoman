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

# create-mailwoman

명령어 하나로 빈 디렉터리에서 실행 가능한 Mailwoman 프로젝트를 생성합니다. 브라우저 WASM 파싱, Docker API, 드롭인 지오코더 프록시, CRM 중복 제거, 프라이빗 BYOD 주소 레이어를 다루는 다섯 가지 프로덕션용 스타터 템플릿 중에서 선택할 수 있습니다.

## 빠른 시작

대화형 마법사를 실행합니다:

```sh
npm create mailwoman
```

또는 플래그를 전달하여 프롬프트 없이 프로젝트를 생성합니다:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

Node.js 24+(`^24.24 || >=26.15.1`)가 필요합니다.

## 템플릿

| 템플릿               | 제공 내용                                                                                                                                      |
| -------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) 기반 Vite + TypeScript 단일 입력란 브라우저 주소 파서 |
| `api-docker`         | 읽기 전용 데이터 마운트와 스모크 테스트 스크립트를 포함한 `ghcr.io/sister-software/mailwoman`용 Docker Compose 스택                            |
| `drop-in-proxy`      | 섀도우 트래픽 비교 스크립트를 포함한 Nominatim, Photon 또는 libpostal 호환 서버                                                                |
| `warehouse-dedupe`   | `mailwoman`과 `@mailwoman/match`를 사용한 CSV 및 JSONL CRM 주소 일괄 파싱과 Fellegi-Sunter 중복 제거                                           |
| `byod-address-layer` | 프라이빗 SQLite 주소 레이어 빌더(`custom-address-points` 및 `os-addressbase`), OGC API 서버, 선택적 `--with-os` Ordnance Survey 위임 기능      |

생성된 스타터 파일은 기본적으로 `UNLICENSED`로 설정되므로 스캐폴드 보일러플레이트가 애플리케이션 코드에 AGPL을 적용하지 않습니다. 런타임 Mailwoman 패키지는 자체 이중 라이선스를 유지합니다.

## CLI 플래그

| 플래그                         | 설명                                                                       |
| ------------------------------ | -------------------------------------------------------------------------- |
| `-t, --template <name>`        | 스타터 템플릿 이름                                                         |
| `--adapter <name>`             | `drop-in-proxy`용 프록시 어댑터(`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | `byod-address-layer`에 선택적 Ordnance Survey Data Hub 헬퍼 포함           |
| `--pm <manager>`               | 의존성 설치용 패키지 매니저(`npm`, `yarn`, `pnpm`, `bun`)                  |
| `--mailwoman-version <semver>` | 특정 Mailwoman 패키지 버전 고정                                            |
| `-y, --yes`                    | 대화형 프롬프트 없이 기본값 수락                                           |
| `--install` / `--no-install`   | 의존성 설치 실행 또는 건너뛰기                                             |
| `--force`                      | 비어 있지 않은 대상 디렉터리에 쓰기                                        |
| `--list`                       | 사용 가능한 템플릿 목록을 출력하고 종료                                    |
| `-v, --version`                | 버전을 출력하고 종료                                                       |
| `-h, --help`                   | 도움말을 출력하고 종료                                                     |

## 다음 단계

스캐폴딩이 끝나면 새 프로젝트 디렉터리로 이동해 템플릿의 시작 명령어를 실행하세요:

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

## 라이선스

`MIT` 라이선스로 배포됩니다([`LICENSE`](./LICENSE) 참고). 생성된 스타터가 설치하는 Mailwoman 런타임 패키지는 `AGPL-3.0-only OR LicenseRef-Commercial` 이중 라이선스를 유지합니다 — 자세한 내용은 [mailwoman.post/license](https://mailwoman.post/license)를 참고하세요.
