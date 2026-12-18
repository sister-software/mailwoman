---
license: agpl-3.0
language:
  - en
  - fr
  - de
  - ja
  - ko
  - zh
  - ar
  - ru
  - th
library_name: sentencepiece
tags:
  - deprecated
  - tokenizer
  - sentencepiece
  - multi-script
  - address-parsing
  - mailwoman
---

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

# Mailwoman SentencePiece 토크나이저 v0.6.0-a0 (지원 중단)

> **지원 중단**: 이 독립형 SentencePiece 토크나이저는 초기 `v0.5.x` Mailwoman 릴리스(2026년 5월)에서 사용되었으며, 과거 재현성 확보 목적으로만 이곳에 보존됩니다.
>
> - 최신 라틴 및 글로벌 릴리스(`v12.0.0`)는 UTF-8 코드 단위 윈도우 위의 다중 스케일 **byte-CNN 스템**을 사용하며 SentencePiece 토크나이저가 필요하지 않습니다. [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)를 참조하세요.
> - 최신 CJK 릴리스(`v0.0.3`)는 고정된 4,451자 어휘집(`char-vocab.json`)을 사용합니다. [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)를 참조하세요.
> - 브라우저에서 최신 모델을 체험해 보세요: [`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman).

v0.5 계열의 주소 파싱을 위해 학습된 다중 문자 체계 SentencePiece 토크나이저입니다. CJK, 한국어, 태국어 및 아랍 문자에서 **0% 바이트 폴백(byte-fallback)**을 달성했습니다(이전 토크나이저의 36–75%에서 감소).

- **소스 코드**: https://github.com/sister-software/mailwoman
- **라이선스**: `AGPL-3.0-only OR LicenseRef-Commercial`

## 학습에 사용된 데이터

7개국의 Who's On First 지명 레코드 2.19백만 건:

| 문자 그룹                              | 행 수   |
| -------------------------------------- | ------- |
| 라틴 문자 (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| 중국어 (zho)                           | 500,000 |
| 키릴 문자 (rus/ukr/bul/srp)            | 468,111 |
| 아랍 문자 (ara/fas/urd)                | 285,109 |
| 일본어 (jpn)                           | 183,219 |
| 한국어 (kor)                           | 94,414  |
| 기타 (tha/hin/ben/heb/ell)             | 160,407 |

## 형식

| 항목             | 값                                |
| ---------------- | --------------------------------- |
| 알고리즘         | SentencePiece unigram             |
| 어휘집 크기      | 48,000                            |
| 문자 커버리지    | 0.9999                            |
| Byte-fallback    | 활성화                            |
| 숫자 분할        | false                             |
| 사용자 정의 기호 | 64 (미국 주 약어 + 우편번호 형식) |
| 모델 크기        | 1.0 MB                            |

## 바이트 폴백 비율

난이도 높은 다중 문자 주소 예시 12건에서 측정:

| 문자 체계 | 이전 (v0.5.0-a1) | 이 토크나이저 (v0.6.0-a0) |
| --------- | ---------------- | ------------------------- |
| 중국어    | 50–75%           | **0%**                    |
| 일본어    | 58–60%           | **0%**                    |
| 한국어    | 41%              | **0%**                    |
| 태국어    | 30%              | **0%**                    |
| 아랍 문자 | 0%               | 0%                        |
| 라틴 문자 | 0%               | 0%                        |
| **전체**  | **36.6%**        | **0.0%**                  |

## 사용법

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## 파일

| 파일              | 설명                                                              |
| ----------------- | ----------------------------------------------------------------- |
| `tokenizer.model` | SentencePiece 바이너리 (`spm.SentencePieceProcessor.load`로 로드) |
| `tokenizer.vocab` | 일반 텍스트 어휘 목록 (한 줄에 조각 하나, 점수 포함)              |
| `model_card.json` | 학습 출처 메타데이터 (SHA-256, 학습 행 수 등)                     |
