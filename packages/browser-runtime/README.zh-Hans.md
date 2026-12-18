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

# @mailwoman/browser-runtime

直接在浏览器或 Web Worker 中运行 Mailwoman 的神经地址解析器和地理编码器 — 无需服务端往返，由 WebAssembly SIMD 和经过 SHA-256 校验的离线国家数据包提供支持。

`@mailwoman/browser-runtime` 负责获取带版本号的发布清单，流式加载打包的 `model.mwn1` 权重、精简 FST 与二进制词典并进行完整性校验，同时将推理保持在主线程之外。

## 安装

```sh
npm install @mailwoman/browser-runtime
```

## 快速开始（Web Worker 解析器）

使用 `ParserWorkerClient` 将 WASM 推理移出主线程。创建一个单行 Worker 入口文件：

```ts
// parser.worker.ts
import "@mailwoman/browser-runtime/parser-worker/worker"
```

然后从应用中启动该 Worker，加载默认发布清单并在本地解析地址：

```ts
import { fetchReleasesManifest } from "@mailwoman/browser-runtime"
import { GLOBAL_RELEASE_LOCALE } from "@mailwoman/browser-runtime/classify"
import { ParserWorkerClient } from "@mailwoman/browser-runtime/parser-worker/client"

const worker = new Worker(new URL("./parser.worker.ts", import.meta.url), { type: "module" })
using client = new ParserWorkerClient(worker)

const manifest = await fetchReleasesManifest(GLOBAL_RELEASE_LOCALE)
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (manifest && release) {
	const controller = new AbortController()
	await client.loadRelease(
		release,
		{
			signal: controller.signal,
			setProgress: (message) => console.log(message),
			setStepLabels: () => {},
			setStepIndex: () => {},
			setBackend: () => {},
		},
		{ locale: manifest.locale }
	)

	const result = await client.classify("1600 Amphitheatre Parkway, Mountain View, CA 94043")
	console.log(result.nodes)
}
```

想要一个已接入此 Worker 的完整 Vite + TypeScript 启动模板？运行 `npm create mailwoman -- --template checkout-browser`。

## 离线国家数据包

使用 SHA-256 校验将单个国家的模型、WASM 内核、精简 FST、邮编二进制文件及可选 SQLite 图层预缓存到浏览器 Cache API 中：

```ts
import {
	buildOfflineCountryPackManifest,
	createOfflineCacheFetch,
	fetchReleasesManifest,
	precacheOfflineCountryPack,
} from "@mailwoman/browser-runtime"

const manifest = await fetchReleasesManifest()
const release = manifest?.releases.find((entry) => entry.version === manifest.defaultVersion)

if (release) {
	const pack = buildOfflineCountryPackManifest({ release, country: "GB" })
	const receipt = await precacheOfflineCountryPack(pack, globalThis.caches, globalThis.fetch)
	console.log(`Cached ${receipt.assetCount} verified assets (${receipt.totalBytes} bytes)`)

	// Strict offline fetch wrapper — answers from cache or throws NetworkOfflineError
	const offlineFetch = createOfflineCacheFetch(globalThis.caches, pack.cacheName)
}
```

## 核心导出

| 导出 / 子路径                                     | 用途                                                             |
| ------------------------------------------------- | ---------------------------------------------------------------- |
| `fetchReleasesManifest`                           | 获取并规范化指定区域设置的 `releases.json` 清单                  |
| `loadReleaseAssets`                               | 加载分类器、校准器、FST、配对索引以及可选的范围地名库            |
| `buildOfflineCountryPackManifest`                 | 为单个 ISO 3166-1 alpha-2 国家构建确定性的资源清单               |
| `precacheOfflineCountryPack`                      | 下载、执行 SHA-256 校验并将国家数据包缓存到 `CacheStorage`       |
| `createOfflineCacheFetch`                         | 将预缓存存储封装为 `fetch`，未命中时抛出 `NetworkOfflineError`   |
| `@mailwoman/browser-runtime/parser-worker/client` | 支持进度转发与 `Symbol.dispose` 的 `ParserWorkerClient` RPC 封装 |
| `@mailwoman/browser-runtime/parser-worker/worker` | 用于神经推理与 FST 自动补全的自注册 Web Worker 处理器            |

## 许可证

采用 `AGPL-3.0-only OR LicenseRef-Commercial` 双重许可。商业许可免除 AGPL 的源码共享义务 — 详见 [mailwoman.post/license](https://mailwoman.post/license)。
