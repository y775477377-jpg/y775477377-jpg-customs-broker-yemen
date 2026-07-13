# دليل المخلص الجمركي اليمني — Backend Phase 3

Backend SaaS متعدد المكاتب لإدارة المخلصين والإقرارات والتعرفة وحساب الرسوم. Phase 3 يضيف محرك حساب Data-Driven وCalculation Snapshot ودورة `draft -> calculated -> approved`، إضافة إلى office_code والجلسات الدوارة وفحص انتهاء الاشتراك بالتاريخ.

## التشغيل

1. ثبّت Node.js 18+ وPostgreSQL.
2. انسخ `.env.example` إلى `.env` وعدّل `DATABASE_URL` ومفاتيح JWT.
3. نفّذ `npm install`.
4. نفّذ `npm run migrate`.
5. نفّذ `npm run dev`.

## الفحص

- `npm run check`
- `npm test`

## الدخول

مستخدم المكتب: `office_code`, `email`, `password`.
Super Admin: `email`, `password` بدون office_code.

## Phase 3 APIs

- `POST /auth/refresh`, `/auth/logout`, `/auth/logout-all`
- `POST /admin/tariff-rule-sets`
- `POST /admin/tariff-rule-sets/:id/approve`
- `POST /admin/tariff-rules`
- `POST /declarations/:id/calculate`
- `POST /declarations/:id/approve`

راجع مجلد `docs/`. لا يحتوي المشروع على نسب تعرفة يمنية حقيقية أو بيانات رسمية؛ يجب تحميل التعرفة من مصدر معتمد قبل الاستخدام الفعلي.
