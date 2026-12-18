<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-inactive.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-active.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

# @mailwoman/license

评估第三方地理空间数据许可证允许执行的操作，汇总 SPDX 表达式的义务，并处理 Mailwoman 平台许可证令牌、训练授权以及模型溯源清单——仅以 `zod` 作为唯一运行时依赖。

## 安装

```sh
npm install @mailwoman/license
```

## 快速开始

```ts
import { LicenseAction } from "@mailwoman/license/actions"
import { summarizeLicense } from "@mailwoman/license/obligations"
import { evaluateLicense } from "@mailwoman/license/tree"

summarizeLicense("ODbL-1.0 AND CC-BY-4.0").obligations
// ["attribution", "share_alike"]

const verdict = evaluateLicense(
	{ action: LicenseAction.Ingest, offering: null, sources: [{ source: "example", licenseID: "example-license" }] },
	{ licenses: [] }
)
// { verdict: "unknown", sources: [{ problems: ['license "example-license" is not declared in the register'], … }], … }
```

## 核心模块

将您自己的数据源注册表和许可证判定传入评估器。子路径将数据权利规则与产品许可分离：

- **数据权利与 SPDX** — `decision`、`operations`、`actions`、`tree`、`obligations`、`expression`、`record`、`policy`、`admission`、`reservation`、`refusals`、`mixed` 和 `quote`（包括用于在日志和文档中安全脱敏数据行的 `quoteRow()`）。
- **产品许可数据** — `product/token`、`product/trust`、`product/entitlement`、`product/provenance`、`product/agreement`、`product/plans`、`product/expiry` 和 `product/dates` 定义了 `mwl1` 平台密钥、`mwt1` 训练授权、信任注册表以及 `TRAINING.json` 溯源架构。

许可证摘要仅为技术辅助工具，不构成法律建议。

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 源代码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
