# إعداد الأدوات المستقلة

المهارات محفوظة كإضافات في `plugins/`، ولها روابط في `.agents/skills/` و`.claude/skills/` حتى تعمل داخل هذا المستودع. وتُفعَّل في المشاريع الأخرى بأداة `meshal` (`docs/USAGE.md`).
الإصدارات مثبّتة: SkillSpector عند الـ commit `aadffa3` (v2.13.7)، وAgent Reach عند v1.6.1، واعتمادياتهما مقيّدة بملفات constraints.
أما الأدوات التالية فهي برامج تُثبَّت على الجهاز نفسه، فلا يحفظها Git.

**التثبيت التلقائي:** يثبّت السكربت `scripts/setup-tools.sh` أداتي SkillSpector وAgent Reach، ويحظر تسجيل الدخول في Agent Reach. السكربت آمن عند تكرار تشغيله، ولا يُفشل الجلسة إن تعذّرت خطوة. يمكن تشغيله يدويًا:

```bash
bash scripts/setup-tools.sh
```

وفي جلسات Claude السحابية يُشغَّل تلقائيًا عند بدء كل جلسة إذا أضيف إلى سكربت إعداد البيئة (Setup script) بهذا السطر:

```bash
if [ -f meshal/scripts/setup-tools.sh ]; then bash meshal/scripts/setup-tools.sh; fi
```

آخر تحديث: 2026-11-30.

---

## 1. SkillSpector (NVIDIA): فاحص أمان المهارات

يفحص أي مهارة قبل تثبيتها بحثًا عن ثغرات وأنماط خبيثة، ويعطي درجة خطر من 0 إلى 100 وتوصية (SAFE / CAUTION / DO_NOT_INSTALL).
المهارة المرافقة `skill-inspector` محفوظة في المستودع، وتحتاج هذه الأداة لتعمل.

التثبيت (يحتاج Python 3.12 أو 3.13 و`uv`):

```bash
uv tool install --python 3.13 git+https://github.com/NVIDIA/skillspector.git
```

التحقق:

```bash
skillspector --version
```

الاستخدام بالفحص الثابت فقط، دون نموذج ذكاء اصطناعي ودون مفاتيح API:

```bash
skillspector scan <مجلد-المهارة-أو-رابط-المستودع> --no-llm
```

> التحليل الدلالي الاختياري (بدون `--no-llm`) يحتاج مزوّد نموذج ومفتاح API (مثل `SKILLSPECTOR_PROVIDER` و`ANTHROPIC_API_KEY`). **لم يُضبط أي مفتاح**، ولا يُضبط إلا بموافقة صاحب المستودع.

---

## 2. Agent Reach: قراءة المنصات للوكيل

أداة سطر أوامر تتيح للوكيل البحث والقراءة في GitHub وYouTube وB站 وV2EX والويب، وبعد تسجيل الدخول في X وReddit وغيرها. القراءة فقط، دون نشر أو تعليق.
المهارة `agent-reach` محفوظة في المستودع، وتحتاج هذه الأداة لتعمل.

> ⚠️ حزمة PyPI المسماة `agent-reach` **ليست** هذا المشروع. ثبّت من رابط GitHub أدناه فقط.

التثبيت:

```bash
uv tool install https://github.com/Panniantong/Agent-Reach/releases/latest/download/agent-reach.zip
```

```bash
agent-reach setup
```

التحقق:

```bash
agent-reach doctor
```

**الوصول إلى Cookies وتسجيل الدخول معطّل.** يشغّل `scripts/setup-tools.sh` الأمر الرسمي `agent-reach logout <قناة>` لكل قناة تدعم تسجيل الدخول (twitter وreddit وfacebook وinstagram وbilibili وxiaohongshu وlinkedin وboss وxueqiu). يحذف هذا الأمر أي جلسة محفوظة ويضع القناة في حالة `blocked`، فلا تنسخ الأداة Cookies من أي متصفح. ويمنع hook المكتبة (`plugins/meshal-core/hooks/guard.mjs`) الأوامر `agent-reach login` و`browser use` و`browser profiles` و`configure`. القراءة العامة دون تسجيل دخول تبقى متاحة. قد تخالف قراءة بعض المنصات آليًا شروط استخدامها.

---

## 3. Lemo-OpusCar: إضافة (Plugin) لصناعة الأفلام بالكود

مثبّتة كإضافة Claude Code على مستوى المشروع، ومسجّلة في `.claude/settings.json`، فيعرضها Claude Code تلقائيًا عند فتح المستودع (قد يطلب الموافقة على الإضافة أول مرة).

التثبيت اليدوي إن لزم:

```bash
claude plugin marketplace add lemomo-ai/lemo-opuscar --scope project
```

```bash
claude plugin install lemo-opuscar@lemolab --scope project
```

متطلبات التشغيل: Node 20+، وffmpeg 7+، وPython 3.11+ (أو `uv`). عند أول استخدام تنزّل الإضافة مكتبة الأنماط إلى `~/lemo-opuscar`.
**ffmpeg 6.x (مثل الموجود في Ubuntu 24.04) قديم جدًا للتصيير**: استخدم نسخة static حديثة، مثل `ffmpeg-release-amd64-static.tar.xz` من johnvansickle.com أو بناء `linux64-gpl-7.1` من BtbN/FFmpeg-Builds على GitHub.
في الجلسة السحابية الحالية، شبكة البيئة تحظر هذين المصدرين، فبقي الإصدار 6.1. لتفعيله يضيف المالك أحد المضيفين إلى قائمة المواقع المسموحة في إعدادات البيئة.

الترخيص: الشيفرة MIT، لكن **كل ملفات Markdown، ومنها كل `STYLE.md` والأدلة، بترخيص CC-BY-NC-4.0 (غير تجاري)**. لذلك لا تُستخدم أنماطها في المشاريع التجارية (القاعدة 7 في `CLAUDE.md`).

---

## 4. Ponytail: مثبّتة كمهارات فقط

المهارات الست (`ponytail` و`ponytail-audit` و`ponytail-debt` و`ponytail-gain` و`ponytail-help` و`ponytail-review`) محفوظة في المستودع، ولا تحتاج تثبيتًا إضافيًا.

اختياري: نسخة الإضافة (Plugin) تضيف hooks تعمل في كل جلسة وكل subagent، وسطر حالة (statusline)، وسجلًا للمهام في `~/.config/ponytail`. **لم تُثبَّت.** لتثبيتها من داخل Claude Code أرسل الأمرين التاليين كرسالتين منفصلتين:

```
/plugin marketplace add DietrichGebert/ponytail
```

```
/plugin install ponytail@ponytail
```

---

## 5. FreeLLMAPI: مؤجّلة بطلب المالك

خادم وسيط يجمع الطبقات المجانية لعشرات مزوّدي النماذج خلف واجهة OpenAI/Anthropic واحدة. ليس مهارة.
**لم يُثبَّت لأن:**
- تشغيله يحتاج إضافة مفاتيح API لمزوّدي النماذج.
- ربطه بـ Claude Code (`npx freellmapi setup-claude ...`) يغيّر نقطة الاتصال والنموذج الذي يستخدمه Claude Code.

وكلاهما تغيير في إعدادات النماذج والمفاتيح يتطلب موافقة صاحب المستودع. قد يخالف تجميع الطبقات المجانية أيضًا شروط بعض المزوّدين.

إن تمت الموافقة لاحقًا، فطريقة التثبيت الرسمية (تحتاج Docker)، ويُفضَّل قراءة السكربت قبل تشغيله: https://freellmapi.co/install.sh

```bash
curl -fsSL https://freellmapi.co/install.sh | bash
```

ثم افتح `http://localhost:3001` وأضف المفاتيح من صفحة Keys.

---

## نتائج فحص SkillSpector قبل التثبيت (فحص ثابت `--no-llm`)

| المهارة / الشيفرة | الدرجة | التوصية | الحكم بعد مراجعة النتائج يدويًا |
|---|---|---|---|
| ponytail (6 مهارات) | 0 | SAFE | آمنة |
| agent-reach (المهارة) | 0 | SAFE | آمنة |
| skill-inspector | 60 | DO_NOT_INSTALL | إنذارات كاذبة: نص يمنع تشغيل مولّد الملفات، وذِكر اسم `SKILL.md` |
| lemo-opuscar (المهارة) | 31 | CAUTION | إنذار كاذب: `rm -rf .venv` لإعادة بناء بيئة Python تالفة داخل المكتبة |
| lemo-opuscar (core و tools) | 100 / 76 | DO_NOT_INSTALL | إنذارات كاذبة: ملفات glTF ثلاثية الأبعاد، وبايتات عشوائية داخل صورة JPEG، ورسالة طباعة |
| agent-reach (الحزمة كاملة) | 100 | DO_NOT_INSTALL | معظمها كاذب (قوائم حظر SSRF، واتصال محلي بمتصفحها، وملفات pyc)، والميزة الحقيقية الحساسة هي نسخ cookies (انظر أعلاه) |
