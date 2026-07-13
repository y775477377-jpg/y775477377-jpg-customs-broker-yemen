const express = require('express');
const { z } = require('zod');
const { withTenantContext } = require('../../db/pool');
const { requireAuth, checkSubscriptionActive } = require('../../middleware/auth');
const { loadTenantContext } = require('../../middleware/tenantContext');
const { requirePermission } = require('../../middleware/rbac');
const { writeAuditLog } = require('../../services/auditLog');

const router = express.Router();
router.use(requireAuth, loadTenantContext);

// قائمة التجار مع بحث اختياري بالاسم/السجل التجاري
router.get('/', requirePermission('traders.view'), async (req, res, next) => {
  try {
    const { q } = req.query;
    const traders = await withTenantContext(req.tenantId, req.isSuperAdmin, async (client) => {
      if (q) {
        const { rows } = await client.query(
          `SELECT id, name, tax_no, commercial_register, phone, current_balance, is_active
           FROM traders
           WHERE tenant_id = $1 AND (name ILIKE $2 OR commercial_register ILIKE $2 OR tax_no ILIKE $2)
           ORDER BY name ASC LIMIT 50`,
          [req.tenantId, `%${q}%`]
        );
        return rows;
      }
      const { rows } = await client.query(
        `SELECT id, name, tax_no, commercial_register, phone, current_balance, is_active
         FROM traders WHERE tenant_id = $1 ORDER BY created_at DESC LIMIT 200`,
        [req.tenantId]
      );
      return rows;
    });
    return res.json({ traders });
  } catch (err) {
    return next(err);
  }
});

// ملف تاجر واحد (تفاصيل أساسية؛ الإقرارات/الحسابات تُجلب من مساراتها الخاصة لاحقاً)
router.get('/:id', requirePermission('traders.view'), async (req, res, next) => {
  try {
    const trader = await withTenantContext(req.tenantId, req.isSuperAdmin, async (client) => {
      const { rows } = await client.query(
        `SELECT * FROM traders WHERE id = $1 AND tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      return rows[0];
    });
    if (!trader) return res.status(404).json({ error: 'التاجر غير موجود' });
    return res.json({ trader });
  } catch (err) {
    return next(err);
  }
});

const traderSchema = z.object({
  name: z.string().min(2),
  tax_no: z.string().optional(),
  commercial_register: z.string().optional(),
  phone: z.string().optional(),
  address: z.string().optional(),
  contact_person: z.string().optional(),
  notes: z.string().optional(),
});

router.post('/', checkSubscriptionActive, requirePermission('traders.manage'), async (req, res, next) => {
  try {
    const data = traderSchema.parse(req.body);
    const trader = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows } = await client.query(
        `INSERT INTO traders (tenant_id, name, tax_no, commercial_register, phone, address, contact_person, notes)
         VALUES ($1,$2,$3,$4,$5,$6,$7,$8) RETURNING *`,
        [req.tenantId, data.name, data.tax_no, data.commercial_register, data.phone, data.address, data.contact_person, data.notes]
      );
      await writeAuditLog(client, {
        tenantId: req.tenantId, userId: req.user.sub, action: 'trader.created',
        entityType: 'trader', entityId: rows[0].id, newValue: data, ipAddress: req.ip,
      });
      return rows[0];
    });
    return res.status(201).json({ trader });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة', details: err.issues });
    return next(err);
  }
});

router.patch('/:id', checkSubscriptionActive, requirePermission('traders.manage'), async (req, res, next) => {
  try {
    const data = traderSchema.partial().parse(req.body);
    const fields = Object.keys(data);
    if (fields.length === 0) return res.status(400).json({ error: 'لا يوجد بيانات للتحديث' });

    const setClause = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
    const values = fields.map((f) => data[f]);
    values.push(req.params.id, req.tenantId);

    const trader = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows } = await client.query(
        `UPDATE traders SET ${setClause}, updated_at = now()
         WHERE id = $${fields.length + 1} AND tenant_id = $${fields.length + 2} RETURNING *`,
        values
      );
      if (rows[0]) {
        await writeAuditLog(client, {
          tenantId: req.tenantId, userId: req.user.sub, action: 'trader.updated',
          entityType: 'trader', entityId: req.params.id, newValue: data, ipAddress: req.ip,
        });
      }
      return rows[0];
    });

    if (!trader) return res.status(404).json({ error: 'التاجر غير موجود' });
    return res.json({ trader });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة' });
    return next(err);
  }
});

module.exports = router;
