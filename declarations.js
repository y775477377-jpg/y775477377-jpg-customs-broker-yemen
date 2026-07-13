const express = require('express');
const { z } = require('zod');
const { withTenantContext } = require('../../db/pool');
const { requireAuth, checkSubscriptionActive } = require('../../middleware/auth');
const { loadTenantContext } = require('../../middleware/tenantContext');
const { requirePermission } = require('../../middleware/rbac');
const { writeAuditLog } = require('../../services/auditLog');
const { calculateDeclaration, currentDeclarationHash } = require('../../services/customsCalculationEngine');
const { ApiError, errorResponse } = require('../../utils/apiError');

const router = express.Router();
router.use(requireAuth, loadTenantContext);

const itemSchema = z.object({
  tariff_code_id: z.string().uuid().optional(),
  goods_description: z.string().min(1),
  origin_country: z.string().optional(),
  quantity: z.number().nonnegative().default(0),
  unit: z.string().optional(),
  gross_weight: z.number().nonnegative().optional(),
  net_weight: z.number().nonnegative().optional(),
  item_value: z.number().nonnegative().default(0),
  currency_code: z.string().optional(),
  exchange_rate: z.number().positive().optional(),
});

const declarationSchema = z.object({
  customs_manifest_no: z.string().optional(),
  declaration_date: z.string().optional(),
  trader_id: z.string().uuid(),
  broker_license_no: z.string().optional(),
  customs_office_id: z.string().uuid().optional(),
  bill_of_lading_no: z.string().optional(),
  container_no: z.string().optional(),
  transport_type: z.string().optional(),
  vehicle_plate_no: z.string().optional(),
  origin_country: z.string().optional(),
  export_country: z.string().optional(),
  arrival_port_id: z.string().uuid().optional(),
  declaration_type: z.string().optional(),
  customs_regime: z.string().optional(),
  invoice_no: z.string().optional(),
  invoice_date: z.string().optional(),
  currency_code: z.string().optional(),
  exchange_rate: z.number().positive().optional(),
  invoice_value: z.number().nonnegative().optional(),
  freight_value: z.number().nonnegative().optional(),
  insurance_value: z.number().nonnegative().optional(),
  other_expenses: z.number().nonnegative().optional(),
  notes: z.string().optional(),
  items: z.array(itemSchema).optional().default([]),
});

// إنشاء إقرار جديد (مع أصناف اختيارية دفعة واحدة) — يولّد رقماً داخلياً تسلسلياً آمناً
router.post('/', checkSubscriptionActive, requirePermission('declarations.create'), async (req, res, next) => {
  const parsed = declarationSchema.safeParse(req.body);
  if (!parsed.success) {
    return res.status(400).json({ error: 'بيانات غير صحيحة', details: parsed.error.issues });
  }
  const data = parsed.data;

  try {
    const declaration = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows: counterRows } = await client.query('SELECT next_tenant_counter($1, $2) AS n', [
        req.tenantId,
        'declaration',
      ]);
      const internalNo = `D-${new Date().getFullYear()}-${String(counterRows[0].n).padStart(5, '0')}`;

      // القيمة الجمركية الأولية = الفاتورة + الشحن + التأمين + مصاريف أخرى
      // (هذه قيمة مبدئية فقط؛ الحساب الدقيق حسب الصنف يتم في محرك الحساب - المرحلة 3)
      const invoiceValue = data.invoice_value || 0;
      const freight = data.freight_value || 0;
      const insurance = data.insurance_value || 0;
      const other = data.other_expenses || 0;
      const customsValue = invoiceValue + freight + insurance + other;

      const { rows } = await client.query(
        `INSERT INTO declarations (
           tenant_id, internal_no, customs_manifest_no, declaration_date, trader_id,
           broker_user_id, broker_license_no, customs_office_id, bill_of_lading_no, container_no,
           transport_type, vehicle_plate_no, origin_country, export_country, arrival_port_id,
           declaration_type, customs_regime, invoice_no, invoice_date, currency_code, exchange_rate,
           invoice_value, freight_value, insurance_value, other_expenses, customs_value,
           status, notes, created_by
         ) VALUES (
           $1,$2,$3,COALESCE($4,CURRENT_DATE),$5,
           $6,$7,$8,$9,$10,
           $11,$12,$13,$14,$15,
           $16,$17,$18,$19,COALESCE($20,'USD'),COALESCE($21,1),
           $22,$23,$24,$25,$26,
           'draft',$27,$28
         ) RETURNING *`,
        [
          req.tenantId, internalNo, data.customs_manifest_no, data.declaration_date, data.trader_id,
          req.user.sub, data.broker_license_no, data.customs_office_id, data.bill_of_lading_no, data.container_no,
          data.transport_type, data.vehicle_plate_no, data.origin_country, data.export_country, data.arrival_port_id,
          data.declaration_type, data.customs_regime, data.invoice_no, data.invoice_date, data.currency_code, data.exchange_rate,
          invoiceValue, freight, insurance, other, customsValue,
          data.notes, req.user.sub,
        ]
      );
      const decl = rows[0];

      for (const item of data.items) {
        const valueInLocal = (item.item_value || 0) * (item.exchange_rate || data.exchange_rate || 1);
        await client.query(
          `INSERT INTO declaration_items (
             tenant_id, declaration_id, tariff_code_id, goods_description, origin_country,
             quantity, unit, gross_weight, net_weight, item_value, currency_code, exchange_rate,
             value_in_local_currency
           ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13)`,
          [
            req.tenantId, decl.id, item.tariff_code_id || null, item.goods_description, item.origin_country,
            item.quantity, item.unit, item.gross_weight, item.net_weight, item.item_value,
            item.currency_code || data.currency_code || 'USD', item.exchange_rate || data.exchange_rate || 1,
            valueInLocal,
          ]
        );
      }

      await writeAuditLog(client, {
        tenantId: req.tenantId, userId: req.user.sub, action: 'declaration.created',
        entityType: 'declaration', entityId: decl.id,
        newValue: { internal_no: internalNo, trader_id: data.trader_id }, ipAddress: req.ip,
      });

      return decl;
    });

    return res.status(201).json({ declaration });
  } catch (err) {
    return next(err);
  }
});

// قائمة الإقرارات مع فلاتر
router.get('/', requirePermission('declarations.view'), async (req, res, next) => {
  try {
    const { trader_id, status, from, to } = req.query;
    const declarations = await withTenantContext(req.tenantId, req.isSuperAdmin, async (client) => {
      const conditions = ['d.tenant_id = $1'];
      const values = [req.tenantId];
      let idx = 2;

      if (trader_id) { conditions.push(`d.trader_id = $${idx++}`); values.push(trader_id); }
      if (status) { conditions.push(`d.status = $${idx++}`); values.push(status); }
      if (from) { conditions.push(`d.declaration_date >= $${idx++}`); values.push(from); }
      if (to) { conditions.push(`d.declaration_date <= $${idx++}`); values.push(to); }

      const { rows } = await client.query(
        `SELECT d.id, d.internal_no, d.declaration_date, d.status, d.customs_value,
                d.invoice_no, t.name AS trader_name
         FROM declarations d
         JOIN traders t ON t.id = d.trader_id
         WHERE ${conditions.join(' AND ')}
         ORDER BY d.created_at DESC LIMIT 100`,
        values
      );
      return rows;
    });
    return res.json({ declarations });
  } catch (err) {
    return next(err);
  }
});

// تفاصيل إقرار مع أصنافه
router.get('/:id', requirePermission('declarations.view'), async (req, res, next) => {
  try {
    const result = await withTenantContext(req.tenantId, req.isSuperAdmin, async (client) => {
      const { rows: declRows } = await client.query(
        `SELECT d.*, t.name AS trader_name FROM declarations d
         JOIN traders t ON t.id = d.trader_id
         WHERE d.id = $1 AND d.tenant_id = $2`,
        [req.params.id, req.tenantId]
      );
      if (!declRows[0]) return null;

      const { rows: itemRows } = await client.query(
        `SELECT di.*, tc.hs_code, tc.description AS tariff_description
         FROM declaration_items di
         LEFT JOIN tariff_codes tc ON tc.id = di.tariff_code_id
         WHERE di.declaration_id = $1
         ORDER BY di.created_at ASC`,
        [req.params.id]
      );

      return { ...declRows[0], items: itemRows };
    });

    if (!result) return res.status(404).json({ error: 'الإقرار غير موجود' });
    return res.json({ declaration: result });
  } catch (err) {
    return next(err);
  }
});

// تعديل بيانات الإقرار الرئيسية (مسموح فقط طالما لم يُعتمد بعد)
router.patch('/:id', checkSubscriptionActive, requirePermission('declarations.create'), async (req, res, next) => {
  try {
    const data = declarationSchema.partial().omit({ items: true }).parse(req.body);
    const fields = Object.keys(data);
    if (fields.length === 0) return res.status(400).json({ error: 'لا يوجد بيانات للتحديث' });

    const result = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows: existingRows } = await client.query(
        'SELECT status FROM declarations WHERE id = $1 AND tenant_id = $2',
        [req.params.id, req.tenantId]
      );
      if (!existingRows[0]) return { notFound: true };
      if (existingRows[0].status === 'approved') return { locked: true };

      const setClause = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
      const values = fields.map((f) => data[f]);
      values.push(req.params.id, req.tenantId);

      const { rows } = await client.query(
        `UPDATE declarations SET ${setClause}, updated_at = now()
         WHERE id = $${fields.length + 1} AND tenant_id = $${fields.length + 2} RETURNING *`,
        values
      );

      if (existingRows[0].status === 'calculated') {
        await client.query("UPDATE declarations SET status='draft' WHERE id=$1", [req.params.id]);
        await client.query('UPDATE declaration_calculation_snapshots SET invalidated_at=COALESCE(invalidated_at,now()) WHERE declaration_id=$1 AND invalidated_at IS NULL', [req.params.id]);
        await writeAuditLog(client, { tenantId:req.tenantId,userId:req.user.sub,action:'CALCULATION_INVALIDATED',entityType:'declaration',entityId:req.params.id,newValue:{reason:'declaration_updated'},ipAddress:req.ip });
      }
      await writeAuditLog(client, {
        tenantId: req.tenantId, userId: req.user.sub, action: 'declaration.updated',
        entityType: 'declaration', entityId: req.params.id, newValue: data, ipAddress: req.ip,
      });

      return { declaration: rows[0] };
    });

    if (result.notFound) return res.status(404).json({ error: 'الإقرار غير موجود' });
    if (result.locked) return res.status(409).json({ error: 'لا يمكن تعديل إقرار تم اعتماده مسبقاً' });
    return res.json({ declaration: result.declaration });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة' });
    return next(err);
  }
});

// إضافة صنف جديد لإقرار قائم (طالما لم يُعتمد)
router.post('/:id/items', checkSubscriptionActive, requirePermission('declarations.create'), async (req, res, next) => {
  const parsed = itemSchema.safeParse(req.body);
  if (!parsed.success) return res.status(400).json({ error: 'بيانات غير صحيحة', details: parsed.error.issues });
  const item = parsed.data;

  try {
    const result = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows: declRows } = await client.query(
        'SELECT status, exchange_rate, currency_code FROM declarations WHERE id = $1 AND tenant_id = $2',
        [req.params.id, req.tenantId]
      );
      if (!declRows[0]) return { notFound: true };
      if (declRows[0].status === 'approved') return { locked: true };

      const exchangeRate = item.exchange_rate || declRows[0].exchange_rate || 1;
      const valueInLocal = (item.item_value || 0) * exchangeRate;

      if (declRows[0].status === 'calculated') {
        await client.query("UPDATE declarations SET status='draft' WHERE id=$1", [req.params.id]);
        await client.query('UPDATE declaration_calculation_snapshots SET invalidated_at=COALESCE(invalidated_at,now()) WHERE declaration_id=$1 AND invalidated_at IS NULL', [req.params.id]);
      }
      const { rows } = await client.query(
        `INSERT INTO declaration_items (
           tenant_id, declaration_id, tariff_code_id, goods_description, origin_country,
           quantity, unit, gross_weight, net_weight, item_value, currency_code, exchange_rate,
           value_in_local_currency
         ) VALUES ($1,$2,$3,$4,$5,$6,$7,$8,$9,$10,$11,$12,$13) RETURNING *`,
        [
          req.tenantId, req.params.id, item.tariff_code_id || null, item.goods_description, item.origin_country,
          item.quantity, item.unit, item.gross_weight, item.net_weight, item.item_value,
          item.currency_code || declRows[0].currency_code, exchangeRate, valueInLocal,
        ]
      );
      return { item: rows[0] };
    });

    if (result.notFound) return res.status(404).json({ error: 'الإقرار غير موجود' });
    if (result.locked) return res.status(409).json({ error: 'لا يمكن التعديل على إقرار معتمد' });
    return res.status(201).json({ item: result.item });
  } catch (err) {
    return next(err);
  }
});

router.delete('/:id/items/:itemId', checkSubscriptionActive, requirePermission('declarations.create'), async (req, res, next) => {
  try {
    const result = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows: declRows } = await client.query(
        'SELECT status FROM declarations WHERE id = $1 AND tenant_id = $2',
        [req.params.id, req.tenantId]
      );
      if (!declRows[0]) return { notFound: true };
      if (declRows[0].status === 'approved') return { locked: true };

      if (declRows[0].status === 'calculated') {
        await client.query("UPDATE declarations SET status='draft' WHERE id=$1", [req.params.id]);
        await client.query('UPDATE declaration_calculation_snapshots SET invalidated_at=COALESCE(invalidated_at,now()) WHERE declaration_id=$1 AND invalidated_at IS NULL', [req.params.id]);
      }
      await client.query(
        'DELETE FROM declaration_items WHERE id = $1 AND declaration_id = $2 AND tenant_id = $3',
        [req.params.itemId, req.params.id, req.tenantId]
      );
      return { ok: true };
    });

    if (result.notFound) return res.status(404).json({ error: 'الإقرار غير موجود' });
    if (result.locked) return res.status(409).json({ error: 'لا يمكن التعديل على إقرار معتمد' });
    return res.status(204).send();
  } catch (err) {
    return next(err);
  }
});

// حساب Preview وحفظ Snapshot؛ لا يعتمد الإقرار
router.post('/:id/calculate', checkSubscriptionActive, requirePermission('declarations.create'), async (req,res,next) => {
  try {
    const allocationMethod = z.enum(['BY_ITEM_VALUE','BY_NET_WEIGHT','BY_GROSS_WEIGHT']).default('BY_ITEM_VALUE').parse(req.body.allocation_method);
    const snapshot = await withTenantContext(req.tenantId,false,async client => {
      const result = await calculateDeclaration(client,req.params.id,req.tenantId,req.user.sub,allocationMethod);
      await writeAuditLog(client,{tenantId:req.tenantId,userId:req.user.sub,action:'DECLARATION_CALCULATED',entityType:'declaration',entityId:req.params.id,newValue:{snapshot_id:result.id,version:result.calculation_version},ipAddress:req.ip});
      return result;
    });
    return res.json({snapshot});
  } catch(err) { if(err instanceof ApiError)return errorResponse(res,err.status,err.code,err.message,err.details); if(err.name==='ZodError')return errorResponse(res,400,'VALIDATION_ERROR','طريقة التوزيع غير صحيحة'); return next(err); }
});

// الاعتماد يتطلب Snapshot حديثاً مطابقاً لبيانات الإقرار
router.post('/:id/approve', checkSubscriptionActive, requirePermission('declarations.approve'), async (req,res,next) => {
  try {
    const declaration=await withTenantContext(req.tenantId,false,async client=>{
      const d=(await client.query('SELECT * FROM declarations WHERE id=$1 AND tenant_id=$2 FOR UPDATE',[req.params.id,req.tenantId])).rows[0];
      if(!d) throw new ApiError(404,'DECLARATION_NOT_FOUND','الإقرار غير موجود');
      if(d.status!=='calculated') throw new ApiError(409,'CALCULATION_REQUIRED','يجب حساب الإقرار قبل اعتماده');
      const snap=(await client.query('SELECT * FROM declaration_calculation_snapshots WHERE declaration_id=$1 AND invalidated_at IS NULL ORDER BY calculation_version DESC LIMIT 1',[d.id])).rows[0];
      if(!snap) throw new ApiError(409,'CALCULATION_REQUIRED','لا توجد نسخة حساب صالحة');
      const hash=await currentDeclarationHash(client,d.id,req.tenantId);
      if(hash!==snap.declaration_data_hash) throw new ApiError(409,'STALE_CALCULATION','تغيرت بيانات الإقرار ويجب إعادة الحساب');
      const row=(await client.query("UPDATE declarations SET status='approved',approved_by=$1,approved_at=now(),updated_at=now() WHERE id=$2 RETURNING *",[req.user.sub,d.id])).rows[0];
      await writeAuditLog(client,{tenantId:req.tenantId,userId:req.user.sub,action:'DECLARATION_APPROVED',entityType:'declaration',entityId:d.id,newValue:{snapshot_id:snap.id},ipAddress:req.ip}); return row;
    }); return res.json({declaration});
  } catch(err){if(err instanceof ApiError)return errorResponse(res,err.status,err.code,err.message,err.details);return next(err);}
});

module.exports = router;
