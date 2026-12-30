# دليل إعداد قاعدة البيانات والترحيل المستقل — Nearby Ads

صُممت منصة **Nearby Ads – الإعلانات القريبة** بطبقة تجريد قاعدة بيانات (**Database Abstraction Layer**) تفصل منطق الأعمال بالكامل عن محرك التخزين الفعلي، مما يتيح التطوير بدون أي ارتباط سحابي إلزامي، والترحيل السلس لاحقاً إلى **MySQL 8.0+** أو **PostgreSQL 15+** عبر متغير بيئة واحد (`DB_DRIVER`).

## 1. أوضاع التشغيل المدعومة

| `DB_DRIVER` | الاستخدام | التفاصيل |
| :--- | :--- | :--- |
| `local` | بيئة التطوير الحالية | مخزن ملفّي محلي داخل الخادم (`data/nearby_ads_dev.json`) مع كتابة ذرية وعزل كامل عن الواجهة الأمامية |
| `mysql` | الإنتاج المستقل (PHP أو Node.js) | يتطلب MySQL 8.0+ مع InnoDB وترميز `utf8mb4` وفهارس جغرافية `SPATIAL INDEX` |
| `postgres` | الإنتاج المستقل (مع أو بدون PostGIS) | يتطلب PostgreSQL 15+ ويمكن تفعيل PostGIS عند توسع المنصة إلى كل المحافظات |

## 2. خطوات الترحيل إلى MySQL 8.0

1. إنشاء قاعدة البيانات:
   ```sql
   CREATE DATABASE nearby_ads CHARACTER SET utf8mb4 COLLATE utf8mb4_unicode_ci;
   ```
2. تنفيذ ملف المخطط والبيانات الأساسية:
   ```bash
   mysql -u YOUR_USER -p nearby_ads < database/mysql/001_schema.sql
   mysql -u YOUR_USER -p nearby_ads < database/mysql/002_seed_hilla.sql
   ```
3. تحديث ملف `.env`:
   ```env
   DB_DRIVER=mysql
   MYSQL_HOST=your-mysql-host
   MYSQL_PORT=3306
   MYSQL_DATABASE=nearby_ads
   MYSQL_USER=your-user
   MYSQL_PASSWORD=your-password
   ```
4. إعادة تشغيل الخادم (أو نشر ملفات `database/php-api/` على استضافة PHP 8.2 تدعم PDO MySQL).

## 3. خطوات الترحيل إلى PostgreSQL 15+

1. تنفيذ ملف المخطط والبيانات الأساسية:
   ```bash
   psql -h YOUR_HOST -U YOUR_USER -d nearby_ads -f database/postgres/001_schema.sql
   psql -h YOUR_HOST -U YOUR_USER -d nearby_ads -f database/postgres/002_seed_hilla.sql
   ```
2. تحديث ملف `.env`:
   ```env
   DB_DRIVER=postgres
   PG_HOST=your-pg-host
   PG_PORT=5432
   PG_DATABASE=nearby_ads
   PG_USER=your-user
   PG_PASSWORD=your-password
   PG_SSL=true
   ```

## 4. الحفاظ على الأمان عند الإنتاج

- لا تضع أي بيانات اتصال بقاعدة البيانات داخل ملفات الواجهة الأمامية (`src/`).
- استخدم متغير `SESSION_SECRET` قوي وعشوائي بطول 32 بايت على الأقل.
- احتفظ بمفاتيح **ZainCash** و**QiCard** في الخادم فقط ولا تعتمد أي دفعة كناجحة إلا بعد تحقق التوقيع الخادمي لـ Webhook.
- التزم بمبدأ تقليل البيانات: لا تخزّن مسار حركة المستخدم التفصيلي بصورة دائمة.
