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

# create-mailwoman

只需一条命令即可从空目录启动可运行的 Mailwoman 项目。提供五个可直接用于生产环境的入门模板，覆盖浏览器端 WASM 解析、Docker API、即插即用地理编码代理、CRM 去重以及私有 BYOD 地址层。

## 快速开始

运行交互式向导：

```sh
npm create mailwoman
```

或传入参数以跳过交互提示直接生成项目：

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

需要 Node.js 24+（`^24.22.3 || >=26.13.1`）。

## 模板

| 模板                 | 包含内容                                                                                                                                    |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | 基于 [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) 的 Vite + TypeScript 单输入框浏览器地址解析器 |
| `api-docker`         | 面向 `ghcr.io/sister-software/mailwoman` 的 Docker Compose 部署栈，附带只读数据挂载与冒烟测试脚本                                           |
| `drop-in-proxy`      | 兼容 Nominatim、Photon 或 libpostal 的代理服务器，附带影子流量差异对比脚本                                                                  |
| `warehouse-dedupe`   | 使用 `mailwoman` 与 `@mailwoman/match` 的 CSV 和 JSONL CRM 地址批量解析及 Fellegi-Sunter 去重流程                                           |
| `byod-address-layer` | 私有 SQLite 地址层构建器（`custom-address-points` 与 `os-addressbase`）、OGC API 服务器，以及可选的 `--with-os` Ordnance Survey 委派支持    |

生成的入门模板文件默认采用 `UNLICENSED`，确保脚手架样板代码不会将您的应用代码置于 AGPL 约束之下。运行时使用的 Mailwoman 软件包保留其自身的双重许可证。

## CLI 参数

| 参数                           | 说明                                                                      |
| ------------------------------ | ------------------------------------------------------------------------- |
| `-t, --template <name>`        | 入门模板名称                                                              |
| `--adapter <name>`             | `drop-in-proxy` 的代理适配器（`nominatim`、`photon`、`libpostal`、`all`） |
| `--with-os`                    | 在 `byod-address-layer` 中包含可选的 Ordnance Survey Data Hub 辅助模块    |
| `--pm <manager>`               | 用于安装依赖的包管理器（`npm`、`yarn`、`pnpm`、`bun`）                    |
| `--mailwoman-version <semver>` | 锁定指定的 Mailwoman 软件包版本                                           |
| `-y, --yes`                    | 接受默认设置，不显示交互提示                                              |
| `--install` / `--no-install`   | 执行或跳过依赖安装                                                        |
| `--force`                      | 写入非空目标目录                                                          |
| `--list`                       | 列出可用模板并退出                                                        |
| `-v, --version`                | 输出版本号并退出                                                          |
| `-h, --help`                   | 输出帮助信息并退出                                                        |

## 下一步

生成脚手架后，进入新项目目录并启动对应模板的入口命令：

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

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可豁免 AGPL 的源代码共享义务——详见 [mailwoman.post/license](https://mailwoman.post/license)。
