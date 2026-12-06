# اختبار القبول على Windows (MESHAL v1.3.0)

اختبار مختصر على جهازك يتأكد أن MESHAL يعمل على Windows مع PowerShell وVS Code، قبل اعتماد الإصدار ونشره.

- **المدة:** نحو 15 دقيقة، ويضاف 3 إلى 10 دقائق إن اخترت التشغيل الحقيقي في الخطوة 3.
- **ما يتغيّر على جهازك:** ينشئ الاختبار مجلد تدريب جديدًا فقط، ولا يلمس مشاريعك.
- **الاستهلاك:** لا يستدعي أي نموذج إلا بعد أن تجيب بـ `y`، ويستخدم اشتراكيك فقط، دون API مدفوع.

افتح **PowerShell** من قائمة Start (اكتب PowerShell واضغط Enter). انسخ كل أمر كما هو، والصقه بالزر الأيمن، ثم اضغط Enter.

## الخطوة 1: الأدوات (مرة واحدة)

تحقق أولًا مما هو مثبّت:

```powershell
node -v; git --version; claude --version; codex --version
```

**النتيجة المتوقعة:** أربعة أسطر فيها أرقام إصدارات، وأولها يبدأ بـ `v22` أو أعلى.

إذا ظهر خطأ لأداة ما فثبّتها:

| الأداة | طريقة التثبيت |
|---|---|
| Node.js | من nodejs.org: زر **LTS**، ثم التالي حتى النهاية. أغلق PowerShell وافتحه من جديد بعد التثبيت |
| Git | من git-scm.com: Download for Windows، مع الإعدادات الافتراضية |
| Claude Code | الأمر `npm install -g @anthropic-ai/claude-code`، ثم `claude` لتسجيل الدخول باشتراكك |
| Codex | الأمر `npm install -g @openai/codex`، ثم `codex login` واختر **Sign in with ChatGPT** |
| VS Code | من code.visualstudio.com. ثم من Extensions (Ctrl+Shift+X) ثبّت **Claude Code** (Anthropic) و**Codex** (OpenAI) |

لا تسجّل دخول Codex بمفتاح API. الاختبار يرفض ذلك لأنه مدفوع.

## الخطوة 2: تنزيل نسخة الاختبار من MESHAL

```powershell
git clone -b v1.3.0-dev https://github.com/runner5100/MESHAL "$HOME\MESHAL"
```

إذا ظهرت رسالة أن المجلد موجود، فحدّثه بدل ذلك:

```powershell
cd "$HOME\MESHAL"; git fetch origin; git checkout v1.3.0-dev; git pull
```

## الخطوة 3: تشغيل الاختبار الآلي

```powershell
powershell -ExecutionPolicy Bypass -File "$HOME\MESHAL\scripts\windows-acceptance.ps1"
```

يعرض الاختبار كل خطوة باللون الأخضر (PASS) أو الأحمر (FAIL) أو الأصفر (SKIP)، ويطرح سؤالين:

- **الخطوة 7:** كلمة واحدة من كل نموذج، تؤكد أن MESHAL يشغّلهما على Windows. الاستهلاك ضئيل جدًّا. ننصح بـ `y`.
- **الخطوة 8:** مهمة حقيقية صغيرة ينفذها الفريق كاملًا: تخطيط، ثم بناء، ثم اختبار، ثم دمج في فرع محلي. تستغرق 3 إلى 10 دقائق من اشتراكيك. أجب `y` إن أردت اختبارًا كاملًا.

| الخطوة | ما تتحقق منه |
|---|---|
| 1 | الأدوات الأربع موجودة، وNode بإصدار 22 أو أعلى |
| 2 | Codex مسجّل الدخول بحساب ChatGPT، لا بمفتاح مدفوع |
| 3 | اختبارات المكتبة نفسها تنجح على Windows |
| 4 | إنشاء مشروع تدريب صغير في `meshal-practice-…` داخل مجلدك الشخصي |
| 5 | `meshal enable` يفعّل MESHAL لـ Claude Code وCodex في مشروع التدريب (بالإصدار المنشور v1.2.0) |
| 6 | فريق meshal-team يجد Claude Code وCodex وأمر الاختبار |
| 7 | النموذجان يعملان من MESHAL على Windows (اختياري) |
| 8 | تشغيل حقيقي للفريق، ثم تقرير التقدّم بأقسامه الخمسة (اختياري) |

**النتيجة المتوقعة في النهاية:** `ALL CHECKS PASSED`. يُحفظ تقرير على سطح المكتب باسم `meshal-windows-report-….txt`، ولا يحتوي إلا النتائج وأرقام الإصدارات: لا مفاتيح، ولا بريد، ولا محتوى ملفات.

## الخطوة 4: فحص VS Code (يدوي، 5 دقائق)

1. **افتح مشروع التدريب:** في آخر الاختبار يطبع PowerShell سطرًا أصفر يبدأ بـ `code`. انسخه والصقه، ثم اضغط Enter.

   **المتوقع:** تُفتح نافذة VS Code على المجلد. إن سألك: Do you trust the authors? فاختر Yes.
2. **Claude Code:** افتح لوحة Claude من الشريط الجانبي، واكتب:

   ```text
   ما مهارات MESHAL المتاحة في هذا المشروع؟
   ```

   **المتوقع:** يذكر مهارات MESHAL (مثل `meshal-router`). قد يطلب إعادة تشغيل اللوحة مرة واحدة.
3. **Codex:** افتح لوحة Codex. إن سألك عن الثقة بالمجلد (trust) فوافق. ثم افتح الطرفية **داخل VS Code** (Ctrl+\`)، فهي تفتح في مجلد التدريب نفسه. إن استخدمت نافذة PowerShell منفصلة فانتقل أولًا إلى مجلد التدريب بالأمر `cd` والمسار الذي طبعه الاختبار. ثم شغّل:

   ```powershell
   node "$HOME\MESHAL\bin\meshal.mjs" enable --target codex --profile minimal --version v1.2.0
   ```

   **المتوقع:** سطر يبدأ بـ `✓ Codex:` وينتهي بـ `installed`. بعد ذلك اسأل Codex السؤال نفسه، والمتوقع أن يذكر مهارات MESHAL.
4. **تقرير التقدّم من الطرفية نفسها** (إن شغّلت الخطوة 8):

   ```powershell
   node "$HOME\MESHAL\bin\meshal.mjs" progress
   ```

   **المتوقع:** خمسة أسطر: Engineering وTested وReviewed وDecisions وReadiness.
5. **ملاحظة للفهم:** لوحتا Claude وCodex في النافذة نفسها لا تتحدثان معًا تلقائيًّا. العمل كفريق يبدأ من الطرفية بالأمر `meshal start`.

## الخطوة 5: أرسل النتيجة

أرسل في المحادثة:

1. ملف التقرير من سطح المكتب، أو انسخ محتواه.
2. نتيجة فحوص VS Code الخمسة: نجح أو لم ينجح، مع لقطة شاشة لأي خطأ.

## إذا ظهرت مشكلة

| ما يظهر | ما تفعله |
|---|---|
| `running scripts is disabled on this system` | تأكد أنك نسخت أمر الخطوة 3 كاملًا مع `-ExecutionPolicy Bypass` |
| `missing: claude` أو `missing: codex` | ثبّت الأداة (الخطوة 1)، ثم أغلق PowerShell وافتحه من جديد |
| فشل الخطوة 2 | شغّل `codex login` واختر Sign in with ChatGPT |
| فشل الخطوة 3 | لا تحاول الإصلاح. أرسل التقرير، ففيه أسماء الاختبارات التي فشلت |
| فشل الخطوة 5 وفيها كلمة trust | افتح المجلد في VS Code، ووافق على الثقة في لوحة Codex، ثم أعد الاختبار |
| `this is your home folder, not a project` | أنت في مجلدك الشخصي لا في مشروع. انتقل إلى مجلد المشروع بالأمر `cd` ثم أعد الأمر |
| فشل الخطوة 7 أو 8 | أرسل التقرير. تحقق أيضًا من حدود استخدامك (`/usage` في Claude، و`/status` في Codex) |

## التنظيف (اختياري، بعد إرسال النتيجة)

من داخل مجلد التدريب (في الطرفية):

```powershell
node "$HOME\MESHAL\bin\meshal.mjs" disable
```

ثم احذف المجلد `meshal-practice-…` من مجلدك الشخصي. لا شيء آخر يحتاج حذفًا.
