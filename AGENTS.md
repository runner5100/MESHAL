# MESHAL: دليل الوكلاء للمكتبة المركزية (Claude Code وCodex)

<!-- المصدر الوحيد للتعليمات المشتركة: يقرؤه Codex مباشرة، ويستورده CLAUDE.md بالسطر ‎@AGENTS.md. عدّل هنا فقط. -->

MESHAL مكتبة مركزية لقدرات Claude Code وOpenAI Codex: مهارات (Skills)، وإضافات (Plugins)، وhooks، ولاحقًا وكلاء (Agents) وخوادم MCP. تُستخدم في كل مشاريع المالك.
اكتب تقاريرك للمالك **بالعربية**. دليل الاستخدام المختصر في `docs/USAGE.md`.

## القواعد الثابتة (تعليمات المالك، لا تُتجاوز)

1. **لا تحذف أي مهارة ولا تعدّل محتواها**، ولا تغيّر إدخالاتها في `skills-lock.json`. الإضافة الجديدة تكون بجانب الموجود فقط.
2. **لا تغيّر إعدادات نماذج الذكاء الاصطناعي ولا مفاتيح API** دون موافقة صريحة من المالك في المحادثة. لا تضع `model` أو `env` أو `apiKeyHelper` أو `permissions` في أي إضافة.
3. **لا تتجاوز قيود الشبكة أو صلاحيات البيئة.** إذا حُظر موقع أو رُفض أمر، فتوقّف واشرح السبب واقترح الحل الرسمي، كتعديل إعدادات البيئة بموافقة المالك. لا تبحث عن طريق بديل يلتف على الحظر.
4. **فحص SkillSpector إلزامي قبل إضافة أي مهارة**، والإضافة تتم هنا فقط: `node bin/meshal.mjs add-skill`.
5. **Agent Reach للقراءة العامة فقط:** لا تسجيل دخول، ولا نسخ Cookies من المتصفح، ولا ضبط مفاتيح.
6. **FreeLLMAPI مؤجّلة:** لا تثبّتها ولا تربطها بـ Claude Code حتى يوافق المالك.
7. **لا تستخدم أنماط Lemo-OpusCar في أي مشروع تجاري.** كل ملفات Markdown فيها، ومنها كل `STYLE.md`، بترخيص CC-BY-NC-4.0 (غير تجاري). لهذا هي خارج الحزمة الافتراضية، ولا تُفعَّل إلا بالخيار `--with-lemo`.
8. **لا تبدأ فحصًا أمنيًا لأي مشروع** بمهارة `security-audit` أو `ponytail-audit` قبل موافقة المالك.
9. **الحفظ يعني الحفظ على GitHub:** نفّذ commit وpush إلى `main` في `runner5100/MESHAL`، ثم تحقّق قبل أن تقول "تم الحفظ":
   - أن `git ls-remote origin main` يطابق `git rev-parse HEAD`.
   - أن الملفات الجديدة ظاهرة على GitHub (`gh api repos/runner5100/MESHAL/contents/<path>`).

   إذا فشل الإرسال فاذكر السبب، ولا تعتبر الحفظ مكتملًا.
10. **ذاكرة المشاريع لا تُحفظ في MESHAL.** تعيش ذاكرة كل مشروع في `.project-memory/` داخل مستودع ذلك المشروع. ترفض الإضافة إنشاءها داخل مستودع MESHAL، ولا تُدفع (push) تلقائيًا أبدًا.

## العمل مع Codex

- Codex يقرأ هذا الملف (AGENTS.md) ومهارات `.agents/skills/` وفهرس `.claude-plugin/marketplace.json` نفسه. لا نسخة ثانية من أي مهارة.
- في المشاريع: `meshal enable --target codex|both` يكتب كتلة MESHAL في `.codex/config.toml` ويثبّت الإضافات بأمر Codex الرسمي. مصفوفة التوافق في `docs/CODEX.md`.
- hook الحماية مفعّل لـ Codex هنا عبر `.codex/hooks.json` (يحتاج مراجعة المالك وثقته من `/hooks` مرة واحدة). Codex لا يدعم "ask" في hooks، لذلك يتحوّل كل طلب موافقة إلى رفض، وينفّذ المالك العملية بنفسه.
- تشغيل النموذجين كفريق واحد: إضافة `meshal-team` (`meshal start "الهدف"`).

## بنية المكتبة

| المسار | المحتوى |
|---|---|
| `.claude-plugin/marketplace.json` | فهرس المكتبة (متجر إضافات رسمي باسم `meshal`)، يُولَّد بـ `node scripts/build-catalog.mjs` |
| `plugins/meshal-core/` | القواعد الأمنية لكل المشاريع (hook يمنع الأوامر الخطرة)، وتذكير قصير عند بدء الجلسة، ومهارة التوجيه `meshal-router`، ومثبّت SkillSpector بإصدار مثبّت |
| `plugins/<مهارة>/` | إضافة مستقلة لكل مهارة: `skills/<مهارة>/` (ملفات المصدر دون تعديل) و`LICENSE` و`UPSTREAM.md` |
| `catalog/external.json` | إضافات خارجية مثبّتة على commit محدد من مصدرها الرسمي (لا تُنسخ ملفاتها) |
| `catalog/meta.json` | المجموعات (profiles) والإضافات الاختيارية (opt-in) وما تحتاجه كل إضافة لتعمل |
| `.agents/skills/<مهارة>` | روابط توافق إلى `plugins/<مهارة>/skills/<مهارة>`، ليعمل هذا المستودع نفسه كما كان |
| `bin/meshal.mjs` و`bin/codex.mjs` | أداة الأوامر (Node، بلا اعتماديات) لـ Claude Code وCodex |
| `plugins/meshal-team/` | تشغيل Claude Code وCodex كفريق واحد (`meshal start`)، التفاصيل في `docs/TEAM.md` |
| `tests/` | اختبارات المكتبة: `node --test tests/*.test.mjs` |
| `docs/` | دليل الاستخدام، والتوسعة، والتراخيص، وإعداد الأدوات، وسجل الفحص |

المشاريع الأخرى تستخدم المكتبة عبر أوامر Claude Code الرسمية (`claude plugin ...`) بنطاق المشروع، وكل مشروع مثبّت على إصدار (tag) خاص به.

## اختيار المهارة حسب المهمة

الجدول الكامل للمهارات والإضافات في مهارة `meshal-router`، والتفاصيل في `docs/PLUGINS.md` (`plugins/meshal-core/skills/meshal-router/SKILL.md`). في هذا المستودع تُستدعى المهارات بأسمائها المباشرة، مثل `ponytail`. أما في المشاريع المفعّل فيها MESHAL فتُستدعى بصيغة `plugin:skill`، مثل `ponytail:ponytail`.

## العمل على المكتبة

- **إضافة مهارة:** `node bin/meshal.mjs add-skill <owner/repo> <skill> [--category name]`
  - تفحص بـ SkillSpector، ثم تتحقق من الترخيص، ثم تغلّف المهارة كإضافة.
  - إذا كانت النتيجة `CAUTION` أو `DO_NOT_INSTALL`: اقرأ كل نتيجة في الشيفرة الأصلية، واعرض حكمك على المالك. لا تستخدم `--reviewed "السبب"` إلا بعد موافقته.
- **تعديل مهارة أو إضافة:** ارفع `version` في `plugin.json` الخاصة بها، وإلا فلن تصل التحديثات إلى المشاريع.
- **قبل أي إصدار:** شغّل `node bin/meshal.mjs doctor` و`node --test tests/*.test.mjs`، فلا يُنشر إصدار فيه مشكلة أو اختبار فاشل.
- **النشر:** `node bin/meshal.mjs release vX.Y.Z --notes "..." --push`، ثم تحقّق حسب القاعدة 9. الإصدارات تتزايد فقط؛ لا تحذف tag ولا تعدّله، لأن المشاريع مثبّتة عليها وتتراجع إليها.
- **الإضافات الخارجية والوكلاء وخوادم MCP:** اتبع `docs/EXTENDING.md`.

## الأدوات المستقلة وبدء الجلسة

- يثبّت `scripts/setup-tools.sh` أداتي SkillSpector وAgent Reach بإصدارات مثبّتة، ويحظر تسجيل الدخول في Agent Reach. يشغّله سكربت إعداد بيئة MESHAL السحابية تلقائيًا.
- في المشاريع الأخرى تثبّت hooks الإضافات الأداة نفسها في الخلفية عند بدء الجلسة.
- تفاصيل الأدوات في `docs/TOOLS-SETUP.md`.

## قواعد يفرضها hook

`plugins/meshal-core/hooks/guard.mjs` (مفعّل هنا عبر `.claude/settings.json` لـ Claude و`.codex/hooks.json` لـ Codex، وفي كل مشروع عبر إضافة `meshal-core`) يمنع:
- تثبيت المهارات مباشرة (`npx skills add`)، إلا عبر `add-skill` داخل MESHAL.
- تثبيت أي إضافة خارجية أو إضافة متجرها (`claude plugin install` و`claude plugin marketplace add`)، باستثناء إضافات MESHAL.
- أوامر `agent-reach login` و`configure` و`browser use|profiles`.
- تثبيت FreeLLMAPI أو تشغيلها.
- أداة Serena لتنفيذ أوامر الشل.

ويطلب موافقة المالك (ask) قبل:
- النشر على Vercel.
- ترحيل قاعدة بيانات حقيقية أو تعديل الأسرار.
- النشر عبر `gh` (دمج pull request، إنشاء إصدار، تشغيل workflow).
- أي أداة كتابة لـ Supabase أو Vercel أو GitHub أو Sentry.

ويحدّ hook آخر (`ralph-guard.mjs`) من حلقات Ralph Loop.

لا تحاول الالتفاف على الـ hook. إذا احتاجت مهمة أحد هذه الأوامر فاطلب موافقة المالك، ودعه ينفّذها بنفسه.
