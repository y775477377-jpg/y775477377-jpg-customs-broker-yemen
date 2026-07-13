const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const { pool, withTenantContext } = require('../../db/pool');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { provisionDefaultRoles } = require('../../services/tenantProvisioning');
const { writeAuditLog } = require('../../services/auditLog');

const router = express.Router();
router.use(requireAuth, requireSuperAdmin);

const createTenantSchema = z.object({
  office_name: z.string().min(2),
  office_code: z.string().min(2).max(40).regex(/^[A-Za-z0-9_-]+$/).transform(v => v.toUpperCase()),
  broker_name: z.string().min(2),
  license_no: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  package_id: z.string().uuid(),
  admin_full_name: z.string().min(2),
  admin_email: z.string().email(),
  admin_password: z.string().min(8),
});

// إنشاء مكتب جديد + مدير المكتب الأول + الأدوار الافتراضية، كل ذلك ضمن معاملة واحدة
router.post('/', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const data = createTenantSchema.parse(req.body);

    await client.query('BEGIN');
    await client.query("SELECT set_config('app.is_super_admin', 'true', true)");

    const { rows: pkgRows } = await client.query('SELECT duration_days FROM packages WHERE id = $1', [data.package_id]);
    if (pkgRows.length === 0) {
      await client.query('ROLLBACK');
      return res.status(400).json({ error: 'الباقة المحددة غير موجودة' });
    }
    const durationDays = pkgRows[0].duration_days;

    const { rows: tenantRows } = await client.query(
      `INSERT INTO tenants (office_name, office_code, broker_name, license_no, phone, address, package_id,
                             subscription_start, subscription_end, status)
       VALUES ($1,$2,$3,$4,$5,$6,$7, now(), now() + ($8 || ' days')::interval, 'active')
       RETURNING id, office_name, office_code, status, subscription_start, subscription_end`,
      [data.office_name, data.office_code, data.broker_name, data.license_no, data.phone, data.address, data.package_id, durationDays]
    );
    const tenant = tenantRows[0];

    const roleIds = await provisionDefaultRoles(client, tenant.id);

    const passwordHash = await bcrypt.hash(data.admin_password, 12);
    const { rows: userRows } = await client.query(
      `INSERT INTO users (tenant_id, full_name, email, password_hash, role_id, is_active)
       VALUES ($1,$2,$3,$4,$5,true) RETURNING id, full_name, email`,
      [tenant.id, data.admin_full_name, data.admin_email, passwordHash, roleIds['مدير المكتب']]
    );

    await writeAuditLog(client, {
      tenantId: tenant.id,
      userId: req.user.sub,
      action: 'tenant.created',
      entityType: 'tenant',
      entityId: tenant.id,
      newValue: tenant,
      ipAddress: req.ip,
    });

    await client.query('COMMIT');
    return res.status(201).json({ tenant, admin_user: userRows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') {
      return res.status(409).json({ error: 'البريد الإلكتروني مستخدم مسبقاً' });
    }
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: 'بيانات غير صحيحة', details: err.issues });
    }
    return next(err);
  } finally {
    client.release();
  }
});

// الباقات المتاحة للمالك عند إنشاء أو تجديد مكتب
router.get('/packages', async (req, res, next) => {
  try {
    const result = await withTenantContext(null, true, async (client) => {
      const { rows } = await client.query(
        `SELECT id, name, duration_days, price, max_users, max_declarations_per_month, is_active
         FROM packages
         WHERE is_active = true
         ORDER BY price ASC, duration_days ASC`
      );
      return rows;
    });
    return res.json({ packages: result });
  } catch (err) {
    return next(err);
  }
});

// قائمة كل المكاتب
router.get('/', async (req, res, next) => {
  try {
    const result = await withTenantContext(null, true, async (client) => {
      const { rows } = await client.query(
        `SELECT t.id, t.office_name, t.office_code, t.broker_name, t.license_no, t.phone, t.status,
                t.subscription_start, t.subscription_end, p.name AS package_name,
                (SELECT count(*) FROM users u WHERE u.tenant_id = t.id) AS users_count
         FROM tenants t
         LEFT JOIN packages p ON p.id = t.package_id
         ORDER BY t.created_at DESC`
      );
      return rows;
    });
    return res.json({ tenants: result });
  } catch (err) {
    return next(err);
  }
});

// المكاتب التي سينتهي اشتراكها قريباً (خلال 7 أيام)
router.get('/expiring-soon', async (req, res, next) => {
  try {
    const result = await withTenantContext(null, true, async (client) => {
      const { rows } = await client.query(
        `SELECT id, office_name, subscription_end
         FROM tenants
         WHERE status = 'active' AND subscription_end BETWEEN now() AND now() + interval '7 days'
         ORDER BY subscription_end ASC`
      );
      return rows;
    });
    return res.json({ tenants: result });
  } catch (err) {
    return next(err);
  }
});

const statusSchema = z.object({ status: z.enum(['active', 'suspended', 'expired']) });

// تفعيل/إيقاف/تعطيل مكتب
router.patch('/:id/status', async (req, res, next) => {
  try {
    const { status } = statusSchema.parse(req.body);
    const result = await withTenantContext(null, true, async (client) => {
      const { rows } = await client.query(
        `UPDATE tenants SET status = $1, updated_at = now() WHERE id = $2 RETURNING id, status`,
        [status, req.params.id]
      );
      if (rows[0]) {
        await writeAuditLog(client, {
          tenantId: req.params.id,
          userId: req.user.sub,
          action: 'tenant.status_changed',
          entityType: 'tenant',
          entityId: req.params.id,
          newValue: { status },
          ipAddress: req.ip,
        });
      }
      return rows[0];
    });
    if (!result) return res.status(404).json({ error: 'المكتب غير موجود' });
    return res.json({ tenant: result });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'حالة غير صحيحة' });
    return next(err);
  }
});

const extendSchema = z.object({
  new_end_date: z.string().datetime().optional(),
  extend_days: z.number().int().positive().optional(),
  package_id: z.string().uuid().optional(),
  payment_amount: z.number().nonnegative().optional(),
  payment_method: z.string().optional(),
});

// تمديد الاشتراك / تغيير الباقة / تسجيل دفعة
router.post('/:id/extend-subscription', async (req, res, next) => {
  try {
    const data = extendSchema.parse(req.body);
    const result = await withTenantContext(null, true, async (client) => {
      let updateFields = [];
      let values = [];
      let idx = 1;

      if (data.new_end_date) {
        updateFields.push(`subscription_end = $${idx++}`);
        values.push(data.new_end_date);
      } else if (data.extend_days) {
        updateFields.push(`subscription_end = GREATEST(subscription_end, now()) + ($${idx++} || ' days')::interval`);
        values.push(data.extend_days);
      }
      if (data.package_id) {
        updateFields.push(`package_id = $${idx++}`);
        values.push(data.package_id);
      }
      updateFields.push(`status = 'active'`, `updated_at = now()`);

      values.push(req.params.id);
      const { rows } = await client.query(
        `UPDATE tenants SET ${updateFields.join(', ')} WHERE id = $${idx} RETURNING id, status, subscription_end, package_id`,
        values
      );
      const tenant = rows[0];

      if (tenant && data.payment_amount) {
        await client.query(
          `INSERT INTO subscription_payments (tenant_id, package_id, amount, payment_method, recorded_by)
           VALUES ($1,$2,$3,$4,$5)`,
          [req.params.id, data.package_id || tenant.package_id, data.payment_amount, data.payment_method || null, req.user.sub]
        );
      }

      if (tenant) {
        await writeAuditLog(client, {
          tenantId: req.params.id,
          userId: req.user.sub,
          action: 'tenant.subscription_extended',
          entityType: 'tenant',
          entityId: req.params.id,
          newValue: { ...data },
          ipAddress: req.ip,
        });
      }
      return tenant;
    });

    if (!result) return res.status(404).json({ error: 'المكتب غير موجود' });
    return res.json({ tenant: result });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة', details: err.issues });
    return next(err);
  }
});

module.exports = router;
