<p align="center">
  <a href="./README.md"><img src="https://img.shields.io/badge/lang-English-334155?style=flat-square" alt="English"></a>
  <a href="./README.de.md"><img src="https://img.shields.io/badge/lang-Deutsch-334155?style=flat-square" alt="Deutsch"></a>
  <a href="./README.es.md"><img src="https://img.shields.io/badge/lang-Espa%C3%B1ol-334155?style=flat-square" alt="Español"></a>
  <a href="./README.fr.md"><img src="https://img.shields.io/badge/lang-Fran%C3%A7ais-334155?style=flat-square" alt="Français"></a>
  <a href="./README.it.md"><img src="https://img.shields.io/badge/lang-Italiano-334155?style=flat-square" alt="Italiano"></a>
  <a href="./README.pt-BR.md"><img src="https://img.shields.io/badge/lang-Portugu%C3%AAs%20(BR)-334155?style=flat-square" alt="Português (Brasil)"></a>
  <a href="./README.ar.md"><img src="https://img.shields.io/badge/lang-%D8%A7%D9%84%D8%B9%D8%B1%D8%A8%D9%8A%D8%A9-1d40bc?style=flat-square" alt="العربية"></a>
  <a href="./README.zh-Hans.md"><img src="https://img.shields.io/badge/lang-%E7%AE%80%E4%BD%93%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="简体中文"></a>
  <a href="./README.zh-Hant.md"><img src="https://img.shields.io/badge/lang-%E7%B9%81%E9%AB%94%E4%B8%AD%E6%96%87-334155?style=flat-square" alt="繁體中文"></a>
  <a href="./README.ja.md"><img src="https://img.shields.io/badge/lang-%E6%97%A5%E6%9C%AC%E8%AA%9E-334155?style=flat-square" alt="日本語"></a>
  <a href="./README.ko.md"><img src="https://img.shields.io/badge/lang-%ED%95%9C%EA%B5%AD%EC%96%B4-334155?style=flat-square" alt="한국어"></a>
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

يتطلب Node.js 24+ (`^24.22.3 || >=26.13.1`).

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

ترخيص مزدوج بموجب `AGPL-3.0-only OR LicenseRef-Commercial`. يُعفي الترخيص التجاري من التزامات مشاركة الشيفرة المصدرية بموجب AGPL — راجع [mailwoman.post/license](https://mailwoman.post/license).

</div>
