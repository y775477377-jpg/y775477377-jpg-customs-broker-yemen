# النشر من الهاتف

## Render
1. ارفع هذا المشروع إلى مستودع Git خاص.
2. من Render اختر New > Blueprint.
3. اربط المستودع.
4. سيقرأ Render ملف render.yaml وينشئ Web Service وPostgreSQL.
5. افتح Shell للخدمة وشغّل:
   npm run migrate
6. أنشئ Super Admin بالطريقة الموثقة في README أو seed المتاح بالمشروع.
7. انسخ عنوان HTTPS النهائي للخدمة.

## تطبيق Flutter
ابنِ التطبيق مع:
flutter build apk --release --dart-define=API_BASE_URL=https://YOUR-API-HOST

لا تضع DATABASE_URL أو أسرار JWT داخل تطبيق الهاتف.
