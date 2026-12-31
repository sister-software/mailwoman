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

需要 Node.js 24+（`^24.24 || >=26.15.1`）。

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

采用 `MIT` 许可（详见 [`LICENSE`](./LICENSE)）。生成的模板所安装的 Mailwoman 运行时包仍采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可——详见 [mailwoman.post/license](https://mailwoman.post/license)。
