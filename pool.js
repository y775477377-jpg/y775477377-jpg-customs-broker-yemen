const { Pool } = require('pg');

const pool = new Pool({
  connectionString: process.env.DATABASE_URL,
  ssl: process.env.PGSSL === 'true' ? { rejectUnauthorized: false } : false,
});

/**
 * ينفّذ استعلاماً ضمن سياق مستأجر محدد (tenant) بحيث تُطبَّق سياسات
 * Row Level Security تلقائياً ولا يمكن للاستعلام رؤية بيانات مكتب آخر
 * حتى لو كان هناك خطأ منطقي في طبقة التطبيق.
 *
 * @param {string|null} tenantId - معرف المكتب، أو null إذا كانت الجلسة Super Admin
 * @param {boolean} isSuperAdmin
 * @param {(client: import('pg').PoolClient) => Promise<any>} fn
 */
async function withTenantContext(tenantId, isSuperAdmin, fn) {
  const client = await pool.connect();
  try {
    await client.query('BEGIN');
    // SET LOCAL يقتصر أثره على المعاملة الحالية فقط (آمن للاستخدام المتزامن)
    await client.query('SELECT set_config($1, $2, true)', [
      'app.current_tenant_id',
      tenantId || '00000000-0000-0000-0000-000000000000',
    ]);
    await client.query('SELECT set_config($1, $2, true)', [
      'app.is_super_admin',
      isSuperAdmin ? 'true' : 'false',
    ]);
    const result = await fn(client);
    await client.query('COMMIT');
    return result;
  } catch (err) {
    await client.query('ROLLBACK');
    throw err;
  } finally {
    client.release();
  }
}

module.exports = { pool, withTenantContext };
