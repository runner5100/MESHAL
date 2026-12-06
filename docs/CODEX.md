# MESHAL مع OpenAI Codex

يشرح هذا الملف كيف تعمل مكتبة MESHAL في Codex، ومدى توافق كل إضافة معه، وما الذي يبقى خاصًّا بـ Claude Code.
كل ما يرد هنا مأخوذ من توثيق Codex الرسمي (learn.chatgpt.com) ومن شيفرة Codex المفتوحة، ومن تشغيل فعلي لـ Codex CLI 0.174.0 على هذه المكتبة.
اختبارات التوافق المذكورة لم تستدعِ أي نموذج. ثم شُغّل Codex فعليًّا بحساب المالك (خطة ChatGPT، دون API) في 2026-12-05 و06، ونتائجه في `docs/TEAM.md` (قسم «نتائج حقيقية»).

## كيف يقرأ Codex المكتبة (مصدر واحد، بلا نسخ مكررة)

| الجزء | Claude Code | Codex | الدليل |
|---|---|---|---|
| فهرس الإضافات | `.claude-plugin/marketplace.json` | الملف نفسه (يدعمه Codex للتوافق) | ثبّت Codex 0.174.0 من الفهرس 31 إضافة من 32 |
| ملف الإضافة | `.claude-plugin/plugin.json` | الملف نفسه | التثبيت أعلاه |
| المهارات | `skills/<name>/SKILL.md` | المعيار نفسه (agentskills.io) | ظهرت المهارات في prompt Codex الفعلي (`codex debug prompt-input`) |
| التعليمات | `CLAUDE.md`، ويستورد `@AGENTS.md` | `AGENTS.md` | ظهرت القواعد مرة واحدة في prompt Codex |
| hooks | `hooks/hooks.json` | الملف نفسه، ويضبط Codex `CLAUDE_PLUGIN_ROOT` | اختبارات `tests/guard.test.mjs` و`tests/memory.test.mjs` بمدخلات Codex |
| ذاكرة المشروع | `.project-memory/` | المجلد نفسه، مع تسجيل هوية النموذج | `tests/memory.test.mjs` |

## التفعيل في مشروع

```bash
meshal enable --target codex     # أو --target both لـ Claude Code وCodex معًا
```

1. يكتب الأمر كتلة MESHAL في نهاية `.codex/config.toml` داخل المشروع، ولا يغيّر أي سطر آخر في الملف. تحتوي الكتلة على:
   - `[marketplaces.meshal]` من GitHub، مثبّتًا على إصدار (tag).
   - سطر `[plugins."<name>@meshal"] enabled = true` لكل إضافة.
2. ثم يشغّل أمر Codex الرسمي `codex plugin marketplace upgrade meshal`، فيجلب Codex ذلك الإصدار ويثبّت الإضافات المفعّلة.

وتعمل الأوامر الأخرى بالطريقة نفسها: `meshal on|off <plugin>` و`update` و`rollback` و`disable`. اختُبرت كلها على Codex CLI الحقيقي في `tests/codex.test.mjs`.

**شرط من Codex نفسه:** يقرأ Codex إعدادات المشروع فقط في مشروع وثق به المالك. افتح Codex مرة واحدة في مجلد المشروع، واقبل "trust this project"، ثم شغّل `meshal update --target codex`. لا تمنح MESHAL هذه الثقة نيابة عن المالك.

خارج المشروع لا يظهر شيء من MESHAL في Codex، وقد اختُبر ذلك.

**hooks في Codex:** لا يشغّل Codex أي hook قبل أن يراجعه المالك ويثق به من `/hooks`، ويتحقق من ذلك ببصمة (hash). معنى ذلك أن حماية `meshal-core` لا تعمل في Codex قبل هذه الخطوة. وحتى بعدها، الحماية الأساسية في Codex هي آلياته الرسمية: صندوق العزل (`sandbox`)، وسياسة الموافقات، والشبكة المغلقة افتراضيًّا.

## مصفوفة التوافق (33 إضافة)

| الفئة | العدد | الإضافات |
|---|---|---|
| متوافقة كليًّا | 15 | canvas-design، find-skills، frontend-design، hyperframes، luxury-web-design، ponytail، ponytail-audit، ponytail-debt، ponytail-gain، ponytail-help، ponytail-review، skill-inspector، test-driven-development، writing-plans، agent-reach |
| متوافقة جزئيًّا | 4 | ui-ux-pro-max، security-audit، security-guidance، vercel |
| تحتاج طبقة توافق (بُنيت في 1.3.0) | 3 | meshal-core، persistent-project-memory، meshal-team |
| تحتاج صلاحيات خارجية | 6 | supabase، sentry، github، context7، playwright، serena |
| غير مدعومة في Codex | 5 | feature-dev، pr-review-toolkit، typescript-lsp، ralph-loop، automation-recommender |

### التفاصيل والأدلة

| الإضافة | الفئة | السبب والدليل | البديل أو ما يلزم |
|---|---|---|---|
| canvas-design، find-skills، frontend-design، hyperframes، luxury-web-design، writing-plans، test-driven-development، skill-inspector | كليًّا | مهارات فقط، ثُبّتت وظهرت في prompt Codex | لا شيء |
| ponytail وعائلتها (6) | كليًّا | مهارات فقط | لا شيء |
| agent-reach | كليًّا | مهارة، وhook عند بدء الجلسة يثبّت الأداة | قراءة عامة فقط، وتسجيل الدخول محظور |
| ui-ux-pro-max | جزئيًّا | يشير SKILL.md إلى سكربتات عبر `${CLAUDE_PLUGIN_ROOT}`، وهذا المتغير لا يُضبط لـ Codex إلا داخل hooks | يجد Codex السكربتات نسبيًّا من مجلد المهارة، أما قواعد التصميم فتعمل كاملة |
| security-audit | جزئيًّا | يستخدم أداة Task/subagent_type الخاصة بـ Claude للتوازي | يعمل في Codex تسلسليًّا، ولا يُشغَّل إلا بموافقة المالك (القاعدة 8) |
| security-guidance | جزئيًّا | hook من نوع PostToolUse يتوقع `file_path` و`content`، بينما يرسل Codex نص `apply_patch` | لا تحذيرات من تعديلات Codex. البديل: بوابة الجودة في meshal-team، فهي تفحص الأسرار والثغرات بمراجعة مستقلة |
| vercel | جزئيًّا | 50 مهارة تعمل. لا يدعم Codex الأوامر (4) والوكلاء (3)، ولا تعمل hooks بدء الجلسة وانتهائها كما في Claude | MCP يحتاج تسجيل دخول Vercel (OAuth) |
| meshal-core | طبقة توافق | لا يدعم Codex طلب "ask" في hooks، ويمرّر الأمر في هذه الحالة (fail open)، وهذا ثابت في `pre_tool_use.rs` | يحوّل guard كل "ask" إلى "deny" في Codex ولدى العمّال. اختُبر ذلك |
| persistent-project-memory | طبقة توافق | يعدّل Codex الملفات عبر `apply_patch`، ويختلف شكل نتيجة Bash عنه في Claude | تحليل `apply_patch`، وتوحيد نتيجة Bash، وتسجيل الوكيل والنموذج في كل حدث. اختُبر ذلك |
| meshal-team | طبقة توافق | يشغّل `codex exec --json --sandbox …` و`claude -p --output-format json` | انظر `docs/TEAM.md` |
| github | صلاحيات خارجية + طبقة | لا تقرأ ملفات MCP في إضافات Codex رمز الوصول من متغير بيئة | تضيف كتلة MESHAL `[mcp_servers.meshal-github]` مع `bearer_token_env_var = "GITHUB_PERSONAL_ACCESS_TOKEN"`. يبقى الرمز في بيئة المالك ولا يُنسخ. القراءة فقط |
| supabase، sentry | صلاحيات خارجية | المهارات تعمل، وMCP يحتاج تسجيل دخول المالك (OAuth) | أي كتابة تحتاج موافقة المالك |
| context7، playwright | صلاحيات خارجية (اختيارية) | MCP عمل وسُجّل في Codex. يعمل context7 مجانًا بحدود، ويُنزّل playwright متصفحًا عند أول استخدام | لا شيء إلزامي |
| serena | صلاحيات خارجية (opt-in) | تحتاج `uv`، وأداة الشل فيها محظورة | للمشاريع الكبيرة فقط |
| feature-dev، pr-review-toolkit | غير مدعومة | أوامر ووكلاء فقط، ولا يدعم Codex أوامر الإضافات ولا وكلاءها | meshal-team، أو writing-plans مع test-driven-development، أو ponytail-review |
| typescript-lsp | غير مدعومة | لا يدعم Codex خوادم LSP في الإضافات | `npx --no-install tsc --noEmit` |
| ralph-loop | غير مدعومة | يقرأ سجل محادثة Claude بصيغته الخاصة | meshal-team (محاولات محدودة) |
| automation-recommender | غير مدعومة | يرفض Codex تثبيتها: اسمها في plugin.json (`claude-code-setup`) لا يطابق اسمها في الفهرس، ومحتواها خاص بـ Claude Code | لا يوجد |

لا تُفعَّل الإضافات غير المدعومة لـ Codex. يحدد ذلك مفتاح `targets` في `catalog/meta.json`، ويقرؤه `meshal enable --target codex`.

## داخل VS Code وخارجه

| الأمر | داخل VS Code | خارجه |
|---|---|---|
| إضافة Claude Code الرسمية (`anthropic.claude-code`) وإضافة Codex الرسمية (`openai.chatgpt`) | تعملان في النافذة نفسها، وتقرأ كل واحدة منهما إعدادات المشروع والمهارات والذاكرة نفسها | - |
| تواصل النموذجين | **لا يحدث تلقائيًّا لأنهما في المحرر نفسه.** التنسيق الحقيقي تتولاه `meshal start` | `meshal start` في الطرفية (PowerShell أو غيرها) |
| الذاكرة المشتركة والتسليم (handoff) | تلقائيان عبر hooks (بعد ثقة المالك في Codex) | `memory` CLI |

Windows: كلا الأداتين تعمل أصليًّا مع PowerShell، ولا حاجة إلى WSL أو Docker. لم تُختبر MESHAL على Windows في هذه البيئة لأنها Linux. الاختبارات جاهزة، والتشغيل على جهاز المالك مذكور في `docs/TEAM.md`.
