# اختبار Windows وفصل هويات MESHAL Bridge

## ما يمكن تشغيله الآن

```powershell
$ps51 = Join-Path ([Environment]::SystemDirectory) 'WindowsPowerShell/v1.0/powershell.exe'
$nodeExe = (Get-Command node.exe).Source
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows.test.ps1
pwsh -NoProfile -File tests/bridge-windows.test.ps1
pwsh -NoProfile -File tests/bridge-windows-integration.ps1 -Mode HostSmoke
& $ps51 -NoProfile -NonInteractive -File tests/bridge-windows-runtime.ps1 -NodeExecutable $nodeExe
pwsh -NoProfile -File tests/bridge-windows-runtime.ps1 -NodeExecutable $nodeExe
node --test tests/bridge-authorization.test.mjs tests/bridge-app.test.mjs
```

يشغّل `HostSmoke` فحوصًا على `ProgramData` و`Program Files` الفعليين، وفحصهما مجددًا من داخل `Invoke-BridgePreview.ps1 -CheckHost` تحت Windows PowerShell 5.1. ويختبر إنشاء مجلد ذريًا ووراثة DACL ورفض مقبض الكتابة، ورفض سياسة تغيّرت بصمتها وتوقيع Authenticode غير صالح، وتحميل الوحدات من مكانها الموثوق مع وجود بيان وحدة خامل في البيئة. يقارن تعريف Bridge بتصدير COM في الذاكرة دون تسجيل، ويختبر جزء `IdleSettings` من تصدير مهمة Windows موجودة للقراءة فقط. يستدعي المجدول بـ`TASK_VALIDATE_ONLY` دون تسجيل مهمة. التصدير الناتج عن استيراد **مهمة Bridge التجريبية نفسها** في VM يبقى مطلوبًا. [تعريف IdleSettings](https://learn.microsoft.com/en-us/windows/win32/taskschd/taskschedulerschema-idlesettings-settingstype-element)

يشغّل اختبار `bridge-windows-runtime.ps1` عملية Node حقيقية عبر منطق التشغيل والأنبوب الخاص نفسه في المشغّل. يستدعي كود `runProtectedPreview` وقارئ المفتاح من الأنبوب، بمفتاح اختبار مؤقت وتفويض مصنوع للتجربة و`fetch` وهمي. يتأكد من غياب متغير البيئة التجريبي في العملية التابعة وقبول المعاينة ورفض الإعادة دون كتابة نقطة استئناف. تقتصر أذونات الملفات في هذا الفحص على ملفات يملكها المختبِر. يظل فحص DACL تحت حسابي الخدمة والعامل الفعليين، والتمهيد `AllSigned` تحت حساب الخدمة، خاصين بتجربة VM اللاحقة. يبقى تثبيت Node في حالة `pending`، وتُستخدم النسخة الموجودة في فحوص عدم الاتصال فقط.

## تجربة كاملة على جهاز Windows قابل للتخلص منه

**هذه المراحل تحتاج موافقة منفصلة من المالك.** استخدم VM دون بيانات المشاريع أو مفاتيحها وخذ نقطة استعادة. جهّز في VM فقط حساب خدمة وحساب عامل قياسيين مختلفين. استخدم بصمات التجربة وملفاتها، واترك الشبكة مغلقة. المعامل `-ApprovedDisposableVm` تأكيد تشغيلي، ويصاحبه فحص نموذج الجهاز الافتراضي. لا تعتمد عليه وحده لإثبات العزل.

1. بعد الموافقة المنفصلة، وقّع نسختين منفصلتين من `tests/bridge-windows-fixture-task.ps1` و`scripts/bridge/windows/BridgeBoundary.ps1` بشهادة توقيع اختبارات موثوقة في VM. احتفظ بالبصمة SHA-256 لبايتات شهادة DER مستقلة عن ملفات التوقيع. استخدم ناشرًا موثوقًا مسبقًا تحت حساب الخدمة، وراجع أي سياسة `MachinePolicy` أو `UserPolicy` تتقدم على `AllSigned` المطلوب للعملية. لا تغيّر سياسة التنفيذ العامة أو مخازن الشهادات على الجهاز الفعلي. لا تنتقل مفاتيح توقيع المختبر إلى المشروع. تُرفض النسخ التي يختلف متنها عن هذه المسودة أو تختلف بصمة شهادة موقّعها.
2. من جلسة مالك VM الإدارية، أعطِ `Prepare` معرّفًا عشوائيًا بطول 32 خانة سداسية، ومعرّفَي SID المؤقتين وملفَي التوقيع. ينشئ البرنامج مجلد مختبر بملفات خاملة ومجلد حالة وملف XML، وينشئ مجلدًا مخصصًا في المجدول دون تسجيل مهمة. أسماء الملفات محصورة ومعرّف المختبر يمنع التداخل. مثال استدعاء باستخدام متغيرات محلية.

   ```powershell
   $lab = @{ApprovedDisposableVm = $true; LabId = $testLabId; ServiceSid = $testServiceSid; WorkerSid = $testWorkerSid}
   ./tests/bridge-windows-integration.ps1 @lab -Mode Prepare -SignedProbe $signedProbe -SignedBoundary $signedBoundary -SignerCertificateSha256 $fixtureSignerHash
   ```

3. افتح واجهة Task Scheduler في VM واستورد `fixture-task.xml` من مجلد الاختبار باسم `InertBatchProbe`. حافظ على نوع `Password` و`LeastPrivilege`، وتأكد من حق **Log on as a batch job**. اكتب كلمة مرور حساب الاختبار في نافذة Windows المحلية وحدها. راجع DACL المجلد والمهمة بحيث يقتصر التحكم على Administrators وSYSTEM. fixture الاختبار هو المهمة الوحيدة المفعّلة في المختبر، ويكتب حالة محلية اختبارية ثم يخرج. [سياقات تشغيل المهام](https://learn.microsoft.com/en-us/windows/win32/taskschd/security-contexts-for-running-tasks) · [سياسة AllSigned](https://learn.microsoft.com/en-us/powershell/module/microsoft.powershell.core/about/about_execution_policies)
4. شغّل `-Mode Service` من جلسة هوية الخدمة الاختبارية، ثم سجّل خروجها. شغّل `-Mode OwnerRun -SignerCertificateSha256 $fixtureSignerHash` من المالك للتحقق من XML المصدّر بعد الاستيراد، وإثبات أن المهمة الموقّعة تعمل دون جلسة تفاعلية وأن رمز التشغيل محدود. تنفّذ المهمة نفسها فحوص الآباء وACL المجلد والملف الموروث وفتح مقبض الاصطناع تحت Windows PowerShell 5.1. شغّل `-Mode Worker` تحت العامل الاختباري لإثبات رفض فتح الملف وتغيير الأذونات، ورفض تشغيل أو تعديل أو حذف المهمة. عُد إلى المالك وشغّل `-Mode Cleanup` بعد خروج المهمة. إذا بقي مسار أو مهمة مجهولان، افحصهما واستعد نقطة VM بدل حذف غير مقيد. سجل فقط حالات النجاح أو التعذر من دون SIDs ومسارات أو حسابات أو اعتمادات.

تثبت هذه المراحل تسجيل مهمة خاملة وتشغيلها بعد تسجيل الخروج وحدود العامل والخدمة عند إجرائها فعلًا. يبقى فحص التثبيت النهائي ومهمة Bridge الحقيقية مؤجلًا إلى نسخة Node المصححة واعتماد المراجع والمالك. تظل مهمة المعاينة الفعلية معطّلة.

## خطة انتقال المالك لمعالجة H1 وH3

| الخطوة | الإجراء | ما يجب إثباته قبل التوسّع |
|---|---|---|
| 1 | احتفظ بحساب Windows الحالي للإدارة المحلية. جهّز حساب عامل قياسيًا جديدًا وخدمة منفصلة بعد موافقة منفصلة. ابدأ على VM أو نسخة اختبار من مشروع واحد، واترك مجلدات المشاريع الحالية وجلساتها تحت المالك. | يفحص المثبّت العضويات المحلية المباشرة والمتداخلة. يبقى فحص رمزي العامل والخدمة الفعليين، بما فيه تشغيل الخدمة بنوع Password، شرط قبول. يشمل الفحص Administrators وBackup Operators وHyper-V Administrators، وصلاحيات Debug وBackup وRestore وTakeOwnership وManageVolume وRelabel وSecurity وSystemEnvironment وTrustedCredManAccess حتى لو ظهرت معطّلة. |
| 2 | استخدم checkout مستقلًا للمشروع التجريبي. سجّل الدخول من واجهات ChatGPT وCodex وClaude الرسمية باشتراكاتك الحالية حيث تسمح سياسة الاشتراك، وحافظ على الجلسات الحالية حتى اكتمال التجربة. لا تنسخ `.gitconfig` أو أدلة الجلسات أو خزائن الرموز أو ملفات تعريف المالك. | لا تفعيل API مدفوع ولا نقل اشتراك أو إلغاء خطط. يستطيع العامل تشغيل الفحوص المحلية، ولا يستطيع فتح اعتماد الخدمة أو الإدارة أو GitHub الخاص بالمالك. عكس التجربة يقتصر على checkout وحساب التجربة وفق موافقة المالك. |
| 3 | أبقِ اعتماد GitHub واسع النطاق في جلسة مالك منفصلة. استخدم للمعاينة App محدودة النطاق. يوقع المالك تفويض النص الدقيق بمفتاح يبقى خارج العمال والخدمة. أي فصل أو تدوير للحسابات الحالية يُنفّذ بعد جرد خاص وموافقة صريحة وتجربة مشروع واحد. | قدّم سجل قناة الإنشاء أو دليلًا مستقلًا يربط طلب ChatGPT بالنسخة الأصلية ومعرّف المرسل. إذا تعذر الدليل فلا تعدّ مطابقة هوية GitHub إثباتًا للقناة. |
| 4 | احتفظ للمراجع بهوية GitHub مخصصة خارج بيئات العمال، أو بمفتاح توقيع مستقل يحتفظ به صاحب المراجعة. اربط تقرير المراجع بالتزام Git وبصمة الحزمة والتجربة الفعلية. دوّن الإسناد الذي يمكن إثباته. | تعليق صادر من `gh` المشترك لا يثبت من نفذ المراجعة. يتطلب الادعاء بأنها من Claude أثرًا مستقلاً من الجلسة وإقرار المراجع بالنتيجة المربوطة بالبصمة. لا يُعامل تقرير التنفيذ الذاتي مراجعة مستقلة. |

لا يبدأ التحويل للحسابات أو الاعتمادات إلا بتفويض منفصل. يمكن تجربة المشروعات بالنسخ المعزولة مع بقاء المستودعات الأصلية والاشتراكات والجلسات الحالية متاحة. تُعاد فحوص العزل قبل نقل أي حمل آخر.
