const express = require('express');
const bcrypt = require('bcrypt');
const { z } = require('zod');
const { withTenantContext } = require('../../db/pool');
const { requireAuth, checkSubscriptionActive } = require('../../middleware/auth');
const { loadTenantContext } = require('../../middleware/tenantContext');
const { requirePermission } = require('../../middleware/rbac');
const { writeAuditLog } = require('../../services/auditLog');

const router = express.Router();
router.use(requireAuth, loadTenantContext);

// قائمة مستخدمي المكتب الحالي
router.get('/', requirePermission('users.manage'), async (req, res, next) => {
  try {
    const users = await withTenantContext(req.tenantId, req.isSuperAdmin, async (client) => {
      const { rows } = await client.query(
        `SELECT u.id, u.full_name, u.email, u.phone, u.is_active, u.last_login_at, r.name AS role_name
         FROM users u LEFT JOIN roles r ON r.id = u.role_id
         WHERE u.tenant_id = $1 ORDER BY u.created_at DESC`,
        [req.tenantId]
      );
      return rows;
    });
    return res.json({ users });
  } catch (err) {
    return next(err);
  }
});

const createUserSchema = z.object({
  full_name: z.string().min(2),
  email: z.string().email(),
  phone: z.string().optional(),
  password: z.string().min(8),
  role_id: z.string().uuid(),
});

// إضافة مستخدم جديد للمكتب (يتحقق من حد عدد المستخدمين في الباقة)
router.post('/', checkSubscriptionActive, requirePermission('users.manage'), async (req, res, next) => {
  try {
    const data = createUserSchema.parse(req.body);

    const result = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows: limitRows } = await client.query(
        `SELECT p.max_users, (SELECT count(*) FROM users u WHERE u.tenant_id = $1) AS current_count
         FROM tenants t JOIN packages p ON p.id = t.package_id WHERE t.id = $1`,
        [req.tenantId]
      );
      const limit = limitRows[0];
      if (limit && Number(limit.current_count) >= Number(limit.max_users)) {
        const err = new Error('LIMIT_REACHED');
        err.code = 'LIMIT_REACHED';
        throw err;
      }

      // تأكد أن الدور المطلوب فعلاً تابع لهذا المكتب (لا يمكن استخدام دور مكتب آخر)
      const { rows: roleRows } = await client.query(
        `SELECT id FROM roles WHERE id = $1 AND tenant_id = $2`,
        [data.role_id, req.tenantId]
      );
      if (roleRows.length === 0) {
        const err = new Error('INVALID_ROLE');
        err.code = 'INVALID_ROLE';
        throw err;
      }

      const passwordHash = await bcrypt.hash(data.password, 12);
      const { rows } = await client.query(
        `INSERT INTO users (tenant_id, full_name, email, phone, password_hash, role_id, is_active)
         VALUES ($1,$2,$3,$4,$5,$6,true)
         RETURNING id, full_name, email, phone`,
        [req.tenantId, data.full_name, data.email, data.phone || null, passwordHash, data.role_id]
      );

      await writeAuditLog(client, {
        tenantId: req.tenantId,
        userId: req.user.sub,
        action: 'user.created',
        entityType: 'user',
        entityId: rows[0].id,
        newValue: { full_name: data.full_name, email: data.email, role_id: data.role_id },
        ipAddress: req.ip,
      });

      return rows[0];
    });

    return res.status(201).json({ user: result });
  } catch (err) {
    if (err.code === 'LIMIT_REACHED') {
      return res.status(402).json({ error: 'تم الوصول إلى الحد الأقصى لعدد المستخدمين في باقتك الحالية' });
    }
    if (err.code === 'INVALID_ROLE') {
      return res.status(400).json({ error: 'الدور المحدد غير موجود ضمن هذا المكتب' });
    }
    if (err.code === '23505') {
      return res.status(409).json({ error: 'البريد الإلكتروني مستخدم مسبقاً داخل هذا المكتب' });
    }
    if (err.name === 'ZodError') {
      return res.status(400).json({ error: 'بيانات غير صحيحة', details: err.issues });
    }
    return next(err);
  }
});

const updateUserSchema = z.object({
  full_name: z.string().min(2).optional(),
  phone: z.string().optional(),
  role_id: z.string().uuid().optional(),
  is_active: z.boolean().optional(),
});

router.patch('/:id', checkSubscriptionActive, requirePermission('users.manage'), async (req, res, next) => {
  try {
    const data = updateUserSchema.parse(req.body);
    const fields = [];
    const values = [];
    let idx = 1;
    for (const [key, value] of Object.entries(data)) {
      fields.push(`${key} = $${idx++}`);
      values.push(value);
    }
    if (fields.length === 0) return res.status(400).json({ error: 'لا يوجد بيانات للتحديث' });

    values.push(req.params.id, req.tenantId);
    const result = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows } = await client.query(
        `UPDATE users SET ${fields.join(', ')}, updated_at = now()
         WHERE id = $${idx++} AND tenant_id = $${idx}
         RETURNING id, full_name, email, is_active, role_id`,
        values
      );
      if (rows[0]) {
        await writeAuditLog(client, {
          tenantId: req.tenantId,
          userId: req.user.sub,
          action: 'user.updated',
          entityType: 'user',
          entityId: req.params.id,
          newValue: data,
          ipAddress: req.ip,
        });
      }
      return rows[0];
    });

    if (!result) return res.status(404).json({ error: 'المستخدم غير موجود' });
    return res.json({ user: result });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة' });
    return next(err);
  }
});

module.exports = router;
