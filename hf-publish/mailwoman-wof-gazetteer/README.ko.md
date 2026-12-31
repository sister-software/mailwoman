---
license: cc-by-4.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
task_categories:
  - token-classification
  - text-classification
tags:
  - gazetteer
  - address-parsing
  - whosonfirst
  - wof
  - mailwoman
  - multi-script
pretty_name: Mailwoman WOF Gazetteer
size_categories:
  - 1M<n<10M
---

<p align="center">
  <a href="./README.md"><img src="https://mailwoman.post/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="https://mailwoman.post/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://mailwoman.post/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://mailwoman.post/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="https://mailwoman.post/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://mailwoman.post/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://mailwoman.post/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://mailwoman.post/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://mailwoman.post/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://mailwoman.post/img/badges/lang-ko-active.svg" alt="한국어"></a>
</p>

# Mailwoman WOF 지명사전

[Who's On First](https://whosonfirst.org/)에서 파생된 주소 파싱용 다중 로캘 행정 계층 지명사전입니다. 통합 SQLite 데이터베이스와 빠른 인프로세스 지명 조회를 위한 7개의 로캘별 FST(유한 상태 변환기) 바이너리를 제공합니다.

- **소스 코드**: https://github.com/sister-software/mailwoman
- **빌드 파이프라인**: [WAL + Freeze 설계 요약](https://github.com/sister-software/mailwoman/blob/main/docs/articles/reviews/2026-05-28-sqlite-wal-strategy.md)
- **라이선스**: CC-BY-4.0 (업스트림 WOF에서 승계)

## 구성 내용

### `admin-global-priority.db` (1.09 GB)

우선순위 7개국을 위한 통합 SQLite 데이터베이스입니다. 바로 대체하여 사용할 수 있도록 공식 geocode.earth WOF 배포판의 스키마를 그대로 따릅니다.

| 테이블                           | 행 수      |
| -------------------------------- | ---------- |
| `spr` (단일 지명 레코드)         | 1,288,749  |
| `names` (다국어 이름 변형)       | 10,233,886 |
| `concordances` (소스 간 교차 ID) | 2,156,440  |
| `place_population`               | 220,469    |

국가: US (449K 지명), CN (680K), FR (231K), DE (189K), GB (73K), JP (63K), KR (54K).

### `fst/fst-{locale}.bin` — 로캘별 FST 지명사전

[mailwoman](https://huggingface.co/sister-software/mailwoman-en-us) 신경망 분류기에서 Viterbi 방출 사전 확률로 사용하기 위해 사전 빌드된 FST 지명사전입니다. 각 FST는 모든 언어의 이름 변형을 포함한 글로벌 SQLite로부터 빌드됩니다(CJK, 키릴 문자, 아랍 문자, 태국 문자 지원).

| 로캘  | 파일            | 크기    | 상태 수 | 지명 수 |
| ----- | --------------- | ------- | ------- | ------- |
| en-US | `fst-en-us.bin` | 20.9 MB | 160K    | 449K    |
| en-GB | `fst-en-gb.bin` | 3.7 MB  | 33K     | 73K     |
| fr-FR | `fst-fr-fr.bin` | 10.2 MB | 72K     | 231K    |
| ja-JP | `fst-ja-jp.bin` | 13.0 MB | 116K    | 63K     |
| ko-KR | `fst-ko-kr.bin` | 7.1 MB  | 55K     | 54K     |
| zh-CN | `fst-zh-cn.bin` | 92.5 MB | 589K    | 680K    |
| de-DE | `fst-de-de.bin` | 8.1 MB  | 70K     | 189K    |

바이너리 형식: V4 (상태당 u32 간선/지명 수). 디코더: `@mailwoman/resolver-wof-sqlite/fst-serialize`.

## 다중 문자 지원

토큰 정규화는 ASCII 전용 패턴 대신 Unicode 속성 이스케이프(`/[\p{P}\p{S}]/gu`)를 사용합니다. CJK 쿼리가 정상 작동합니다:

| 쿼리   | 최상위 일치                    |
| ------ | ------------------------------ |
| 東京   | region Tokyo (importance 0.98) |
| 北京   | region Beijing (1.00)          |
| 서울   | region Seoul (0.95)            |
| 大阪   | region Osaka (0.94)            |
| パリ   | region Paris (0.79)            |
| москва | locality Moscow                |

## 빌드 출처

| 항목                | 값                                                                                 |
| ------------------- | ---------------------------------------------------------------------------------- |
| 소스                | Who's On First 행정 저장소 (`gh repo list whosonfirst-data --limit 1000`으로 복제) |
| 빌드 스크립트       | `scripts/build-unified-wof.ts`                                                     |
| 빌드 파이프라인     | WAL → checkpoint → DELETE → ANALYZE → VACUUM INTO                                  |
| 처리된 GeoJSON 파일 | 1,743,963 (대체 지오메트리 제외)                                                   |
| 빌드 시간           | 단일 워크스테이션에서 185s                                                         |

## 사용법 (JavaScript)

```js
import { readFile } from "node:fs/promises"

import { deserializeFst } from "@mailwoman/resolver-wof-sqlite/fst-serialize"

const buf = await readFile("./fst-en-us.bin")
const matcher = deserializeFst(buf)
const result = matcher.query("new york")
// → { accepting: [{ placetype: "region", name: "New York", importance: 1.0 }, ...] }
```

## 사용법 (SQLite 직접 조회)

```sql
SELECT s.name, s.placetype, s.latitude, s.longitude
FROM spr s
JOIN names n ON n.id = s.id
WHERE n.language = 'jpn' AND n.name = '東京'
LIMIT 5;
```

## 업데이트

업스트림 WOF 변경 사항에 따라 주기적으로 다시 빌드됩니다. 태그된 버전은 빌드 시점의 소스 저장소 커밋 해시를 추적합니다.

## 라이선스

CC-BY-4.0. 재배포 시 Who's On First를 출처로 표시하고 https://whosonfirst.org/ 링크를 포함하십시오.
