---
title: Sister Software
emoji: 📬
colorFrom: blue
colorTo: indigo
sdk: static
pinned: false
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

# Sister Software

Sister Software는 Node.js에서 로컬로 실행되고 ONNX Runtime Web을 통해 브라우저에서도 직접 동작하는 보정된 검색 증강 신경망 우편 주소 파서이자 오픈 데이터 지오코더인 [**Mailwoman**](https://github.com/sister-software/mailwoman)을 개발합니다.

- **대화형 지도 및 전체 지오코더**: [earth.mailwoman.post](https://earth.mailwoman.post)
- **Hugging Face의 파싱 전용 브라우저 데모**: [sister-software/mailwoman](https://huggingface.co/spaces/sister-software/mailwoman)
- **문서**: [mailwoman.post/docs](https://mailwoman.post/docs)
- **소스 코드**: [github.com/sister-software/mailwoman](https://github.com/sister-software/mailwoman)
- **npm**: [`mailwoman`](https://www.npmjs.com/package/mailwoman)

## 모델

| 저장소                                                                                      | 릴리스                  | 아키텍처                                                     | 범위                                     |
| ------------------------------------------------------------------------------------------- | ----------------------- | ------------------------------------------------------------ | ---------------------------------------- |
| [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us) | `v12.0.0`               | Byte-CNN stem + 8계층 RoPE/RelPos + CRF (21.9 MiB int8 ONNX) | 143+개국의 글로벌 및 라틴 문자 우편 주소 |
| [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)     | `v0.0.3` (npm `12.0.0`) | 문자 윈도우 Transformer (29.8 MiB fp32 ONNX, 4,451자)        | 일본, 한국, 대만, 중국 주소              |

두 모델 모두 **`AGPL-3.0-only OR LicenseRef-Commercial`** 이중 라이선스로 제공됩니다. 상업용 라이선스는 Nirrius LLC (d/b/a Sister Software)에서 [mailwoman.post/license/terms/commercial-2027-01](https://mailwoman.post/license/terms/commercial-2027-01)을 통해 부여합니다.

## 오픈 데이터셋 및 ODbL 1.0 Section 4.6 제공

| 데이터셋                                                                                                                           | 라이선스    | 설명                                                                                |
| ---------------------------------------------------------------------------------------------------------------------------------- | ----------- | ----------------------------------------------------------------------------------- |
| [`sister-software/mailwoman-overture-divisions`](https://huggingface.co/datasets/sister-software/mailwoman-overture-divisions)     | `ODbL-1.0`  | Mailwoman 후보 지명사전의 Overture Divisions 독립 파트 (ODbL 1.0 section 4.6 offer) |
| [`sister-software/mailwoman-osm-training-extract`](https://huggingface.co/datasets/sister-software/mailwoman-osm-training-extract) | `ODbL-1.0`  | OpenStreetMap에서 파생된 Parquet 학습 추출본 (ODbL 1.0 section 4.6(a) offer)        |
| [`sister-software/mailwoman-osm-ni-postcode-fold`](https://huggingface.co/datasets/sister-software/mailwoman-osm-ni-postcode-fold) | `ODbL-1.0`  | 후보 지명사전의 북아일랜드 BT 단위 우편번호 행 (ODbL 1.0 section 4.6(a) offer)      |
| [`sister-software/mailwoman-famous-places`](https://huggingface.co/datasets/sister-software/mailwoman-famous-places)               | `CC0-1.0`   | Wikidata에서 파생된 세계 수도, 랜드마크, 자연 지형 760개 쿼리 다국어 평가 세트      |
| [`sister-software/mailwoman-wof-gazetteer`](https://huggingface.co/datasets/sister-software/mailwoman-wof-gazetteer)               | `CC-BY-4.0` | 7개국 이력 Who's On First 행정 지명사전 및 로케일별 FST 바이너리                    |
