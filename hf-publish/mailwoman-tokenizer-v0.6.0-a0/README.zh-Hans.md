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
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-1d40bc?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
</p>

# Mailwoman SentencePiece 分词器 v0.6.0-a0（已弃用）

> **已弃用**：该独立 SentencePiece 分词器曾用于早期 `v0.5.x` 版本的 Mailwoman（2026 年 5 月），现仅出于历史复现目的保留于此。
>
> - 当前的拉丁文及全球版本（`v12.0.0`）在 UTF-8 码元窗口上采用多尺度 **byte-CNN 主干**，无需 SentencePiece 分词器：参见 [`sister-software/mailwoman-en-us`](https://huggingface.co/sister-software/mailwoman-en-us)。
> - 当前的 CJK 版本（`v0.0.3`）使用固定的 4,451 字符词表（`char-vocab.json`）：参见 [`sister-software/mailwoman-cjk`](https://huggingface.co/sister-software/mailwoman-cjk)。
> - 在浏览器中试用当前模型：[`sister-software/mailwoman`](https://huggingface.co/spaces/sister-software/mailwoman)。

面向 v0.5 系列地址解析训练的多文字 SentencePiece 分词器。在 CJK、韩文、泰文和阿拉伯文字上实现了 **0% 字节回退（byte-fallback）**（此前分词器为 36–75%）。

- **源代码**：https://github.com/sister-software/mailwoman
- **许可证**：`AGPL-3.0-only OR LicenseRef-Commercial`

## 训练数据

来自 Who's On First、覆盖 7 个国家的 2.19 百万条地名记录：

| 文字分组                            | 行数    |
| ----------------------------------- | ------- |
| 拉丁文 (en/fr/de/es/it/pt/nl/sv/pl) | 500,000 |
| 中文 (zho)                          | 500,000 |
| 西里尔文 (rus/ukr/bul/srp)          | 468,111 |
| 阿拉伯文 (ara/fas/urd)              | 285,109 |
| 日文 (jpn)                          | 183,219 |
| 韩文 (kor)                          | 94,414  |
| 其他 (tha/hin/ben/heb/ell)          | 160,407 |

## 格式

| 字段           | 值                              |
| -------------- | ------------------------------- |
| 算法           | SentencePiece unigram           |
| 词表大小       | 48,000                          |
| 字符覆盖率     | 0.9999                          |
| Byte-fallback  | 启用                            |
| 拆分数字       | false                           |
| 用户自定义符号 | 64（美国州缩写 + 邮政编码格式） |
| 模型大小       | 1.0 MB                          |

## Byte-fallback 比率

在 12 条高难度多文字地址示例上的测量结果：

| 文字     | 旧版 (v0.5.0-a1) | 本分词器 (v0.6.0-a0) |
| -------- | ---------------- | -------------------- |
| 中文     | 50–75%           | **0%**               |
| 日文     | 58–60%           | **0%**               |
| 韩文     | 41%              | **0%**               |
| 泰文     | 30%              | **0%**               |
| 阿拉伯文 | 0%               | 0%                   |
| 拉丁文   | 0%               | 0%                   |
| **总计** | **36.6%**        | **0.0%**             |

## 使用方法

```python
import sentencepiece as spm

tokenizer = spm.SentencePieceProcessor()
tokenizer.load("tokenizer.model")

pieces = tokenizer.encode_as_pieces("東京都新宿区西新宿2-8-1")
# ['▁', '東京', '都', '新宿', '区', '西', '新宿', '2', '-', '8', '-', '1']
```

## 文件清单

| 文件              | 说明                                                                    |
| ----------------- | ----------------------------------------------------------------------- |
| `tokenizer.model` | SentencePiece 二进制文件（使用 `spm.SentencePieceProcessor.load` 加载） |
| `tokenizer.vocab` | 纯文本词表清单（每行一个词元及其得分）                                  |
| `model_card.json` | 训练溯源元数据（SHA-256、训练行数等）                                   |
