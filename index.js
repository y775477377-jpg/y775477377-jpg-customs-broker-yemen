require('dotenv').config();
const express = require('express');
const helmet = require('helmet');
const cors = require('cors');
const rateLimit = require('express-rate-limit');

const authRoutes = require('./routes/auth');
const adminTenantsRoutes = require('./routes/admin/tenants');
const adminTariffRoutes = require('./routes/admin/tariff');
const tenantUsersRoutes = require('./routes/tenant/users');
const tenantTradersRoutes = require('./routes/tenant/traders');
const tenantDeclarationsRoutes = require('./routes/tenant/declarations');
const tenantTariffRoutes = require('./routes/tenant/tariff');

const app = express();

app.use(helmet());
app.use(cors()); // يُقيَّد لاحقاً بقائمة نطاقات محددة في الإنتاج (CORS allowlist)
app.use(express.json({ limit: '2mb' }));

// حد عام لمعدل الطلبات لتقليل مخاطر الهجمات الآلية
app.use(
  rateLimit({
    windowMs: 15 * 60 * 1000,
    max: 300,
    standardHeaders: true,
    legacyHeaders: false,
  })
);

// حد أكثر تشدداً لمسارات تسجيل الدخول تحديداً (لمنع محاولات تخمين كلمة المرور)
app.use(
  '/auth/login',
  rateLimit({ windowMs: 15 * 60 * 1000, max: 20, standardHeaders: true, legacyHeaders: false })
);

app.get('/health', (req, res) => res.json({ status: 'ok', time: new Date().toISOString() }));

app.use('/auth', authRoutes);
app.use('/admin/tenants', adminTenantsRoutes);
app.use('/admin', adminTariffRoutes);
app.use('/tenant/users', tenantUsersRoutes);
app.use('/traders', tenantTradersRoutes);
app.use('/declarations', tenantDeclarationsRoutes);
app.use('/tariff-codes', tenantTariffRoutes);

// معالج أخطاء موحّد (لا يُسرّب تفاصيل داخلية في بيئة الإنتاج)
app.use((err, req, res, next) => {
  console.error(err);
  const isProd = process.env.NODE_ENV === 'production';
  res.status(500).json({
    error: 'حدث خطأ غير متوقع في الخادم',
    details: isProd ? undefined : err.message,
  });
});

const PORT = process.env.PORT || 4000;
app.listen(PORT, () => {
  console.log(`دليل المخلص الجمركي اليمني - API يعمل على المنفذ ${PORT}`);
});
