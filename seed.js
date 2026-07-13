require('dotenv').config();
const bcrypt = require('bcrypt');
const { Pool } = require('pg');

async function run() {
  const pool = new Pool({
    connectionString: process.env.DATABASE_URL,
    ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
  });
  const client = await pool.connect();
  try {
    await client.query("SELECT set_config('app.is_super_admin', 'true', true)");

    // باقات افتراضية (يمكن تعديلها لاحقاً من لوحة Super Admin)
    const packages = [
      { name: 'الباقة الأساسية', price: 30, duration_days: 30, max_users: 3, max_branches: 1 },
      { name: 'الباقة المتقدمة', price: 60, duration_days: 30, max_users: 10, max_branches: 2 },
      { name: 'باقة الشركات', price: 120, duration_days: 30, max_users: 50, max_branches: 5 },
    ];
    for (const p of packages) {
      await client.query(
        `INSERT INTO packages (name, price, duration_days, max_users, max_branches)
         VALUES ($1,$2,$3,$4,$5) ON CONFLICT DO NOTHING`,
        [p.name, p.price, p.duration_days, p.max_users, p.max_branches]
      );
    }

    // مستخدم Super Admin الأول (tenant_id = NULL)
    const email = process.env.SUPER_ADMIN_EMAIL;
    const password = process.env.SUPER_ADMIN_PASSWORD;
    if (!email || !password) {
      console.log('تخطي إنشاء Super Admin: لم يتم تحديد SUPER_ADMIN_EMAIL/PASSWORD في .env');
      return;
    }
    const { rows } = await client.query('SELECT id FROM users WHERE email = $1 AND tenant_id IS NULL', [email]);
    if (rows.length > 0) {
      console.log('حساب Super Admin موجود مسبقاً.');
      return;
    }
    const hash = await bcrypt.hash(password, 12);
    await client.query(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, is_super_admin, is_active)
       VALUES (NULL, 'مالك النظام', $1, $2, true, true)`,
      [email, hash]
    );
    console.log(`تم إنشاء حساب Super Admin: ${email}`);
  } finally {
    client.release();
    await pool.end();
  }
}

run().catch((err) => {
  console.error('فشل التهيئة الأولية:', err);
  process.exit(1);
});
