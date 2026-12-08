# اختبار Windows وفصل هويات MESHAL Bridge

## ما يمكن تشغيله الآن

```powershell
$ps51 = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe'
$nodeExe = (Get-Command node.exe).Source
$vendor = Get-ChildItem -LiteralPath (Join-Path $PSHOME 'Modules') -Recurse -File -Filter InstallPSResourceGetPolicyDefinitions.ps1 | Select-Object -First 1
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows.test.ps1
pwsh -NoProfile -File tests/bridge-windows.test.ps1
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows-integration.ps1 -Mode HostSmoke
pwsh -NoProfile -File tests/bridge-windows-integration.ps1 -Mode HostSmoke
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows-authenticode.ps1 -SignedVendorScript $vendor.FullName
pwsh -NoProfile -File tests/bridge-windows-authenticode.ps1 -SignedVendorScript $vendor.FullName
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows-runtime.ps1 -NodeExecutable $nodeExe
pwsh -NoProfile -File tests/bridge-windows-runtime.ps1 -NodeExecutable $nodeExe
node --test tests/bridge-authorization.test.mjs tests/bridge-app.test.mjs
```

يشغّل `HostSmoke` في المضيفين فحوصًا على `ProgramData` و`Program Files` الفعليين وفحص الرمز الفعلي ووراثة DACL ورفض مقبض الكتابة. ويختبر سياسة JSON مثبتة البصمة، وتحميل وحدات Windows PowerShell 5.1 من مكانها الموثوق، ورفض توقيع غير صالح. يقارن تعريف Bridge بتصدير COM في الذاكرة ويختبر `IdleSettings` من مهمة Windows موجودة للقراءة فقط. تُمرَّر التعريفات إلى المجدول بـ`TASK_VALIDATE_ONLY` دون تسجيل. التصدير الناتج عن استيراد **مهمة Bridge التجريبية نفسها** في VM يبقى مطلوبًا. [تعريف IdleSettings](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-idlesettings-settingstype-element)

يقرأ `bridge-windows-authenticode.ps1` ملف Microsoft موقّعًا مسبقًا ويقارن بصمة البايتات الخام في المضيفين. يمكن تمرير سكربت مورّد آخر موقّع مسبقًا بتوقيع مضمّن صالح عند غياب العينة. يختبر نسخة مؤقتة، ورفض الموقّع الخطأ والمصدر الخطأ والمتن المعدّل حتى مع توفير بصمة المتن الجديد. لا ينفّذ الملف أو يعيد توقيعه. [تحقق Authenticode في PowerShell 5.1](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.security/get-authenticodesignature?view=powershell-5.1)

يطلق `bridge-windows-runtime.ps1` نسخة مطابقة بايتًا لمدخل Node الفعلي عبر الأنبوب. يحمّل سطر أمر **الاختبار** فقط محاكاة `fetch` دون شبكة. يثبت الاختبار رفض الوسيط الزائد والمسار النسبي، وصحة توقيع الاختبار بعد عبور المفتاح الاصطناعي الأنبوب، ووجود علامة الاستهلاك بعد الطلب. تتطلب الإعادة `BRIDGE_APPROVAL_ALREADY_USED` ورمز الخروج 3 دون أي طلب إضافي أو كتابة نقطة استئناف. وتُفحص واجهة توقيع Node على الثنائية الموجودة كشاهد اختبار، بينما يبقى ملف الإصدار الفعلي `pending`.

راجعت وظائف بدء المشغّل حسب ترتيبها. تُختبر واجهات تحميل الوحدات والمسارات وقراءة السياسة والرمز وACL وتوقيع Windows في المضيفين. يُختبر منطق بناء بيئة Node والأنبوب ومدخل JavaScript في عملية حقيقية. يبقى جمعها تحت `AllSigned` داخل شجرة حماية Bridge المملوكة لمسؤول VM، وفحص الملف تحت هويتي الخدمة والعامل الفعليتين، جزءًا من القبول المعزول اللاحق.

## تجربة كاملة على جهاز Windows قابل للتخلص منه

**هذه المراحل تحتاج موافقة منفصلة من المالك.** استخدم VM دون بيانات المشاريع أو مفاتيحها وخذ نقطة استعادة. جهّز في VM فقط حساب خدمة وحساب عامل قياسيين مختلفين. استخدم بصمات التجربة وملفاتها، واترك الشبكة مغلقة. المعامل `-ApprovedDisposableVm` تأكيد تشغيلي، ويصاحبه فحص نموذج الجهاز الافتراضي. لا تعتمد عليه وحده لإثبات العزل.

1. بعد الموافقة المنفصلة، وقّع نسختين منفصلتين من `tests/bridge-windows-fixture-task.ps1` و`scripts/bridge/windows/BridgeBoundary.ps1` بشهادة توقيع اختبارات موثوقة في VM. احتفظ بالبصمة SHA-256 لبايتات شهادة DER مستقلة عن ملفات التوقيع. استخدم ناشرًا موثوقًا مسبقًا تحت حساب الخدمة، وراجع أي سياسة `MachinePolicy` أو `UserPolicy` تتقدم على `AllSigned` المطلوب للعملية. لا تغيّر سياسة التنفيذ العامة أو مخازن الشهادات على الجهاز الفعلي. لا تنتقل مفاتيح توقيع المختبر إلى المشروع. تُرفض النسخ التي يختلف متنها عن هذه المسودة أو تختلف بصمة شهادة موقّعها.
2. من جلسة مالك VM الإدارية، أعطِ `Prepare` معرّفًا عشوائيًا بطول 32 خانة سداسية، ومعرّفَي SID المؤقتين وملفَي التوقيع. ينشئ البرنامج مجلد مختبر بملفات خاملة ومجلد حالة وملف XML، وينشئ مجلدًا مخصصًا في المجدول دون تسجيل مهمة. أسماء الملفات محصورة ومعرّف المختبر يمنع التداخل. مثال استدعاء باستخدام متغيرات محلية.

   ```powershell
   $lab = @{ApprovedDisposableVm = $true; LabId = $testLabId; ServiceSid = $testServiceSid; WorkerSid = $testWorkerSid}
   ./tests/bridge-windows-integration.ps1 @lab -Mode Prepare -SignedProbe $signedProbe -SignedBoundary $signedBoundary -SignerCertificateSha256 $fixtureSignerHash
   ```

3. افتح واجهة Task Scheduler في VM واستورد `fixture-task.xml` من مجلد الاختبار باسم `InertBatchProbe`. حافظ على نوع `Password` و`LeastPrivilege`، وتأكد من حق **Log on as a batch job**. اكتب كلمة مرور حساب الاختبار في نافذة Windows المحلية وحدها. راجع DACL المجلد والمهمة بحيث يقتصر التحكم على Administrators وSYSTEM. fixture الاختبار هو المهمة الوحيدة المفعّلة في المختبر، ويكتب حالة محلية اختبارية ثم يخرج. [سياقات تشغيل المهام](https://learn.microsoft.com/en-us/windows/win32/taskschd/security-contexts-for-running-tasks) · [سياسة AllSigned](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies)
4. شغّل `-Mode Service` من جلسة هوية الخدمة الاختبارية، ثم سجّل خروجها. شغّل `-Mode OwnerRun -SignerCertificateSha256 $fixtureSignerHash` من المالك للتحقق من XML المصدّر بعد الاستيراد، وإثبات أن المهمة الموقّعة تعمل دون جلسة تفاعلية وأن رمز التشغيل محدود. تستدعي المهمة نفسها `Get-BridgeVerifiedScriptSha256` على سكربت المهمة والمساعد تحت Windows PowerShell 5.1 وتتحقق من ACL قبل فتح مقبض الملف الاصطناعي. مرّر بصمة شهادة المختبر نفسها إلى `Worker` و`Cleanup` كي يتحققا من تعريف المهمة عند قراءته. أثبت رفض العامل، ثم نفّذ التنظيف بعد خروج المهمة. إذا بقي مسار أو مهمة مجهولان، افحصهما واستعد نقطة VM بدل حذف غير مقيد. سجل فقط حالات النجاح أو التعذر من دون SIDs ومسارات أو حسابات أو اعتمادات.

تثبت هذه المراحل تسجيل مهمة خاملة وتشغيلها بعد تسجيل الخروج وحدود العامل والخدمة عند إجرائها فعلًا. يبقى فحص التثبيت النهائي ومهمة Bridge الحقيقية مؤجلًا إلى نسخة Node المصححة واعتماد المراجع والمالك. تظل مهمة المعاينة الفعلية معطّلة.

### V4 وفحص تصدير تعريف Bridge بعد الاستيراد

استخدم مجلد مجدول جديدًا للـVM فقط باسم `MESHAL-Bridge-Lab-<id>` وDACL المراجَع. بعد موافقة المالك، اطبع التعريف نفسه بـ`MESHAL-Bridge-Setup.ps1 -Mode TaskXml -ServiceSid $testServiceSid -RunnerPolicySha256 $fixturePolicyHash`. استخدم بصمة اختبار ولا تضع أي مفتاح أو اعتماد App في VM. استورد التعريف من واجهة Windows باسم `ReadOnlyPreview` وأبقِه معطّلًا وبلا تشغيل عند الطلب. صدّر XML المهمة المستوردة من واجهة Windows إلى ملف اختبار معروف، ثم نفّذ تحت مالك VM.

```powershell
./tests/bridge-windows-integration.ps1 @lab -Mode VerifyPreviewExport `
  -RunnerPolicySha256 $fixturePolicyHash -ExportedPreviewXml $uiExport
```

يقرأ الفحص ملف التصدير والتعريف المسجّل عبر COM، ويطابق كليهما مع النسخة المراجَعة ويفحص ACL والحالة المعطّلة. النجاح المتوقع `LAB_IMPORTED_DISABLED_BRIDGE_XML_V12_AND_ACL_OK`. إذا غيّر خيار **Configure for** النسخة `1.2` أو أضاف إعدادًا أو حقًا، سجّل الاختلاف للمراجعة وأبقِ المهمة معطّلة. لا توسّع قائمة السماح اعتمادًا على مهام مصنع أو على تصدير COM غير مسجّل. تخلّص من VM أو استعد نقطة الاستعادة بعد الفحص المأذون به.

## خطة انتقال المالك لمعالجة H1 وH3

| الخطوة | الإجراء | ما يجب إثباته قبل التوسّع |
|---|---|---|
| 1 | احتفظ بحساب Windows الحالي للإدارة المحلية. جهّز حساب عامل قياسيًا جديدًا وخدمة منفصلة بعد موافقة منفصلة. ابدأ على VM أو نسخة اختبار من مشروع واحد، واترك مجلدات المشاريع الحالية وجلساتها تحت المالك. | يرفض المثبّت العضوية المباشرة وأي عضو في مجموعة محظورة يتعذّر ربطه بحساب محلي محدد. يشمل ذلك المبادئ العامة والحسابات أو المجموعات الخارجية. يبقى فحص الرمزين الفعليين، بما فيه تشغيل الخدمة بنوع Password، شرطًا مثبتًا لعدم اكتساب صلاحيات أو عضويات محظورة. |
| 2 | استخدم checkout مستقلًا للمشروع التجريبي. سجّل الدخول من واجهات ChatGPT وCodex وClaude الرسمية باشتراكاتك الحالية حيث تسمح سياسة الاشتراك، وحافظ على الجلسات الحالية حتى اكتمال التجربة. لا تنسخ `.gitconfig` أو أدلة الجلسات أو خزائن الرموز أو ملفات تعريف المالك. | لا تفعيل API مدفوع ولا نقل اشتراك أو إلغاء خطط. يستطيع العامل تشغيل الفحوص المحلية، ولا يستطيع فتح اعتماد الخدمة أو الإدارة أو GitHub الخاص بالمالك. عكس التجربة يقتصر على checkout وحساب التجربة وفق موافقة المالك. |
| 3 | أبقِ اعتماد GitHub واسع النطاق في جلسة مالك منفصلة. استخدم للمعاينة App محدودة النطاق. يوقع المالك تفويض النص الدقيق بمفتاح يبقى خارج العمال والخدمة. أي فصل أو تدوير للحسابات الحالية يُنفّذ بعد جرد خاص وموافقة صريحة وتجربة مشروع واحد. | قدّم سجل قناة الإنشاء أو دليلًا مستقلًا يربط طلب ChatGPT بالنسخة الأصلية ومعرّف المرسل. إذا تعذر الدليل فلا تعدّ مطابقة هوية GitHub إثباتًا للقناة. |
| 4 | احتفظ للمراجع بهوية GitHub مخصصة خارج بيئات العمال، أو بمفتاح توقيع مستقل يحتفظ به صاحب المراجعة. اربط تقرير المراجع بالتزام Git وبصمة الحزمة والتجربة الفعلية. دوّن الإسناد الذي يمكن إثباته. | تعليق صادر من `gh` المشترك لا يثبت من نفذ المراجعة. يتطلب الادعاء بأنها من Claude أثرًا مستقلاً من الجلسة وإقرار المراجع بالنتيجة المربوطة بالبصمة. لا يُعامل تقرير التنفيذ الذاتي مراجعة مستقلة. |

لا يبدأ التحويل للحسابات أو الاعتمادات إلا بتفويض منفصل. يمكن تجربة المشروعات بالنسخ المعزولة مع بقاء المستودعات الأصلية والاشتراكات والجلسات الحالية متاحة. تُعاد فحوص العزل قبل نقل أي حمل آخر.
