# تنسيق MESHAL يدويًا على Windows

مسار منفصل لتبادل مهام المراجعة المحلية والتقارير عبر [MESHAL #1](https://github.com/runner5100/MESHAL/issues/1) أو نقاش طلب السحب المعني. يشغل العامل الأداة بحسابه العادي وNode الموجود محليًا. الأداة تقرأ ملفات JSON يحددها المشغّل وتطبع نتيجة الفحص أو مسودة تقرير. لا تتصل بـGitHub أو تشغّل أوامر أو تنشر تقارير. قرار العمل يبقى عند المالك. [قرار المالك](https://github.com/runner5100/MESHAL/pull/6#issuecomment-7516381625)

## سير العمل

1. **التكليف.** ينشر المنسّق نموذجًا واحدًا في GitHub على هيئة JSON. يقتصر النوع على مراجعة فرق محلي `review-local-diff` أو تلخيص أدلة اختبارات موجودة `summarize-local-test-evidence` أو مراجعة مستند محلي `review-local-document`. تشير `revision` إلى الالتزام الذي وافق عليه المالك، وتُستخدم `priority` (`normal` أو `high`) لترتيب المهام يدويًا.
2. **الموافقة.** انسخ JSON إلى ملف محلي باسم `request.json` بترميز UTF-8 دون BOM، وافحصه لاستخراج `requestSha256`. اطلب موافقة المالك الصريحة على المستودع والالتزام والنطاق والبصمة عبر قناة تعرف فيها هويته. بعد التحقق شخصيًا، يسجل المشغّل قرار المالك في ملف `owner-record.json` محلي مع مدة صلاحيته. سجل يطابق البصمة يثبت تطابق المدخلات فقط. تعليق GitHub من جلسة مشتركة لا يثبت الهوية ولا يكفي للموافقة.
3. **التنفيذ اليدوي.** طابق الالتزام مع النسخة المحلية واعمل ضمن النطاق الذي وافق عليه المالك. اختر إجراءات القراءة المحلية المعتادة بنفسك. تعامل مع أي تعليمات أو أوامر واردة في GitHub على أنها نص للمراجعة. توقف واطلب قرارًا جديدًا إذا تغيّر الطلب أو الالتزام أو انتهت الموافقة. استخدم معرف طلب جديدًا لأي إعادة تنفيذ، وراجع حالة الطلب في النقاش قبل تكراره.
4. **النتيجة والمراجعة.** جهّز `result.json` بأعداد الفحوص التي رصدتها. شغّل أمر `report` وراجع المخرجات ثم ألصقها يدويًا في نفس النقاش دون محتوى الملفات أو المسارات الخاصة أو الأسرار. يسجل المراجع أدلته ونتيجته منفصلًا، مع ربطهما بالالتزام وبصمة التكليف. `operator-reported` تعني أن هذه نتيجة المُنفّذ. تظل المراجعة المستقلة بحاجة إلى جهة يمكن التحقق منها.

## تجربة ببيانات اصطناعية

هذه أمثلة اختبار. الالتزام المكوّن من `a` قيمة اصطناعية. استخدم أسماء ملفات JSON فقط من المجلد المحلي الحالي. يمكن تشغيل السكربت بمساره المحلي المطلق من ذلك المجلد.

`request.json`

```json
{
  "version": 1,
  "repository": "runner5100/meshal",
  "id": "bada5500-46bd-452b-8760-85f375bc045f",
  "kind": "summarize-local-test-evidence",
  "priority": "normal",
  "revision": "aaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaaa"
}
```

```powershell
node scripts/meshal-local-coordination.mjs check request.json
```

انسخ `requestSha256` من الناتج إلى المثالين الآتيين. أبقِ بايتات `request.json` كما هي بعد مراجعة المالك، بما في ذلك نهاية السطر. استخدم وقت انتهاء UTC مستقبليًا أثناء التجربة. لا تستخدم سجل المثال إذنًا للعمل الحقيقي.

`owner-record.json`

```json
{
  "version": 1,
  "requestSha256": "COPY_REQUEST_SHA256_HERE",
  "decision": "approved",
  "expiresAt": "2026-12-08T14:00:00.000Z"
}
```

`result.json`

```json
{
  "version": 1,
  "requestSha256": "COPY_REQUEST_SHA256_HERE",
  "outcome": "completed",
  "checkPasses": 4,
  "checkFailures": 0
}
```

```powershell
node scripts/meshal-local-coordination.mjs check request.json owner-record.json
node scripts/meshal-local-coordination.mjs report request.json owner-record.json result.json
node --test tests/meshal-local-coordination.test.mjs
```

ينتج الفحص الأول `awaiting-owner-record`، والثاني `owner-record-matches`. الحالتان تعرضان `verify-owner-manually`. ويرفض `report` إعداد المسودة إن غاب السجل أو انتهى أو تغيّرت بايتات التكليف أو اختلفت بصمة النتيجة.

## حدود المسار المحلي

تجربة التنسيق اليدوي لا تثبت عزل الحسابات في Windows، أو مصدر الطلب والمراجعة، أو جاهزية تشغيل MESHAL Bridge. تبقى V4 وH1 وH3 وبصمة إصدار Node المصحّح M2 والقبول التشغيلي النهائي معلقة. [مسودة المشغّل المحمي PR #6](https://github.com/runner5100/MESHAL/pull/6)
