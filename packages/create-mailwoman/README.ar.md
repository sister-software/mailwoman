<p align="center">
  <a href="./README.md"><img src="../../docs/static/img/badges/lang-en-inactive.svg" alt="English"></a>
  <a href="./README.de.md"><img src="../../docs/static/img/badges/lang-de-inactive.svg" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="../../docs/static/img/badges/lang-es-inactive.svg" alt="Español"></a>
  <a href="./README.fr.md"><img src="../../docs/static/img/badges/lang-fr-inactive.svg" alt="Français"></a>
  <a href="./README.it.md"><img src="../../docs/static/img/badges/lang-it-inactive.svg" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="../../docs/static/img/badges/lang-pt-BR-inactive.svg" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="../../docs/static/img/badges/lang-ar-active.svg" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="../../docs/static/img/badges/lang-zh-Hans-inactive.svg" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="../../docs/static/img/badges/lang-zh-Hant-inactive.svg" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="../../docs/static/img/badges/lang-ja-inactive.svg" alt="日本語"></a>
  <a href="./README.ko.md"><img src="../../docs/static/img/badges/lang-ko-inactive.svg" alt="한국어"></a>
</p>

<div dir="rtl">

# create-mailwoman

انتقل من مجلد فارغ إلى مشروع Mailwoman جاهز للعمل بأمر واحد. اختر من بين خمسة قوالب جاهزة للإنتاج تغطي تحليل العناوين عبر WASM في المتصفح، وواجهات Docker APIs، ووكلاء الترميز الجغرافي المتوافقين، وإزالة التكرار في أنظمة CRM، وطبقات العناوين الخاصة (BYOD).

## البداية السريعة

شغّل المعالج التفاعلي:

```sh
npm create mailwoman
```

أو مرّر الخيارات لإنشاء المشروع دون أسئلة تفاعلية:

```sh
npm create mailwoman my-app -- --template checkout-browser --yes
```

يتطلب Node.js 24+ (`^24.24 || >=26.15.1`).

## القوالب

| القالب               | ما تحصل عليه                                                                                                                                                  |
| -------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `checkout-browser`   | محلل عناوين بحقل واحد للمتصفح باستخدام Vite + TypeScript يعمل بواسطة [`@mailwoman/browser-runtime`](https://www.npmjs.com/package/@mailwoman/browser-runtime) |
| `api-docker`         | حزمة Docker Compose للصورة `ghcr.io/sister-software/mailwoman` مع نقاط تحميل بيانات للقراءة فقط وسكربت اختبار دخاني (smoke test)                              |
| `drop-in-proxy`      | خادم متوافق مع Nominatim أو Photon أو libpostal مع سكربت لمقارنة حركة المرور الظلية (shadow traffic)                                                          |
| `warehouse-dedupe`   | تحليل دفعي لعناوين CRM بصيغتي CSV وJSONL وإزالة التكرار بخوارزمية Fellegi-Sunter باستخدام `mailwoman` و`@mailwoman/match`                                     |
| `byod-address-layer` | أداة خاصة لبناء طبقة عناوين SQLite (`custom-address-points` و`os-addressbase`)، وخادم OGC API، وتفويض اختياري عبر `--with-os` إلى Ordnance Survey             |

تحمل ملفات البدء المولّدة الترخيص `UNLICENSED` افتراضيًا حتى لا يضع الهيكل الأولي شيفرة تطبيقك تحت رخصة AGPL أبدًا. وتحتفظ حزم Mailwoman المستخدمة وقت التشغيل بترخيصها المزدوج الخاص.

## خيارات سطر الأوامر

| الخيار                         | الوصف                                                                         |
| ------------------------------ | ----------------------------------------------------------------------------- |
| `-t, --template <name>`        | اسم قالب البدء                                                                |
| `--adapter <name>`             | محوّل الوكيل لقالب `drop-in-proxy` (`nominatim`, `photon`, `libpostal`, `all`) |
| `--with-os`                    | تضمين المساعد الاختياري لـ Ordnance Survey Data Hub في `byod-address-layer`    |
| `--pm <manager>`               | مدير الحزم للتثبيت (`npm`, `yarn`, `pnpm`, `bun`)                             |
| `--mailwoman-version <semver>` | تثبيت إصدار محدد من حزم Mailwoman                                             |
| `-y, --yes`                    | قبول الإعدادات الافتراضية دون أسئلة تفاعلية                                     |
| `--install` / `--no-install`   | تنفيذ تثبيت الاعتماديات أو تخطّيه                                               |
| `--force`                      | الكتابة داخل مجلد هدف غير فارغ                                                |
| `--list`                       | عرض القوالب المتاحة والخروج                                                   |
| `-v, --version`                | طباعة رقم الإصدار والخروج                                                      |
| `-h, --help`                   | طباعة المساعدة والخروج                                                        |

## الخطوات التالية

بعد إنشاء المشروع، انتقل إلى المجلد الجديد وشغّل أمر البدء الخاص بالقالب:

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

## الترخيص

مرخّص بموجب `MIT` (راجع [`LICENSE`](./LICENSE)). تبقى حزم تشغيل Mailwoman المثبّتة بواسطة القوالب المولّدة تحت الترخيص المزدوج `AGPL-3.0-only OR LicenseRef-Commercial` — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
