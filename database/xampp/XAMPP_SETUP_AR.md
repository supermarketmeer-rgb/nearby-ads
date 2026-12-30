# دليل تشغيل قاعدة البيانات على XAMPP (`C:\xampp\htdocs`)

> **ملاحظة مهمة:** بيئة المعاينة الحالية تعمل على خادم Linux سحابي ولا تستطيع الوصول إلى القرص المحلي `C:\xampp\htdocs` على جهازك مباشرة. لذلك تم تجهيز جميع الملفات المتوافقة مع **XAMPP (Apache + PHP + MariaDB/MySQL)** داخل المجلد `database/xampp/` وداخل تبويب **الجدوى والتصدير ← تصدير SQL وPHP 8.2** لتنزيلها وتشغيلها محلياً بسهولة.

## 1. ترتيب المجلد بعد فك الضغط داخل `C:\xampp\htdocs`

```text
C:\xampp\htdocs\nearby-ads\
├── .htaccess                  (حماية الملفات الحساسة وتوجيه /api/*)
├── install.php                (معالج التنصيب التلقائي — يُقفل تلقائياً بعد الانتهاء)
├── dashboard.php              (لوحة التشغيل المرئية العربية بلغة PHP 8.2)
├── config.php                 (الإعدادات الأساسية)
├── config.local.php           (يتولد تلقائياً بواسطة install.php)
├── db.php                     (طبقة اتصال PDO MySQL/MariaDB)
├── auth.php                   (المصادقة JWT والصلاحيات)
├── geofence_engine.php        (محرك Geofencing المستقل)
├── index.php                  (واجهة REST API الكاملة)
└── sql\
    ├── 001_schema_mariadb.sql
    └── 002_seed_hilla.sql
```

## 2. التشغيل السريع باستخدام معالج `install.php` (موصى به)

1. افتح **XAMPP Control Panel** وشغّل كلّاً من **Apache** و**MySQL**.
2. فك ضغط ملف `nearby-ads-xampp.zip` وضع المجلد `nearby-ads` داخل `C:\xampp\htdocs\`.
3. افتح المتصفح على:
   `http://localhost/nearby-ads/install.php`
4. سيفحص المعالج إصدار PHP وامتدادات PDO تلقائياً، ثم ينشئ قاعدة البيانات `nearby_ads` ويستورد جميع الجداول وبيانات مدينة الحلة وينشئ حساب المدير العام وملف `config.local.php` ويُقفل نفسه بملف `install.lock`.
5. بعد الانتهاء، افتح لوحة التشغيل المرئية عبر:
   `http://localhost/nearby-ads/dashboard.php`

## 3. الاستيراد اليدوي عبر phpMyAdmin (خيار بديل)

1. افتح `http://localhost/phpmyadmin`.
2. اضغط **Import (استيراد)** واستورد أولاً `sql/001_schema_mariadb.sql` ثم `sql/002_seed_hilla.sql`.

## 4. تنبيه أمني مهم

- بعد انتهاء التنصيب يُنصح بحذف `install.php` ومجلد `sql\` من `htdocs`.
- قبل النشر الفعلي على الإنترنت، غيّر مستخدم MySQL من `root` بدون كلمة مرور إلى مستخدم مخصص بكلمة مرور قوية.
