const express = require('express');
const { z } = require('zod');
const { pool } = require('../../db/pool');
const { requireAuth, requireSuperAdmin } = require('../../middleware/auth');
const { writeAuditLog } = require('../../services/auditLog');

const router = express.Router();
router.use(requireAuth, requireSuperAdmin);

const tariffSchema = z.object({
  hs_code: z.string().min(2),
  description: z.string().min(2),
  description_keywords: z.string().optional(),
  unit_default: z.string().optional(),
});

router.post('/tariff-codes', async (req, res, next) => {
  const client = await pool.connect();
  try {
    const data = tariffSchema.parse(req.body);
    await client.query('BEGIN');
    const { rows } = await client.query(
      `INSERT INTO tariff_codes (hs_code, description, description_keywords, unit_default)
       VALUES ($1,$2,$3,$4) RETURNING *`,
      [data.hs_code, data.description, data.description_keywords, data.unit_default]
    );
    await writeAuditLog(client, {
      userId: req.user.sub, action: 'tariff_code.created',
      entityType: 'tariff_code', entityId: rows[0].id, newValue: data, ipAddress: req.ip,
    });
    await client.query('COMMIT');
    return res.status(201).json({ tariff_code: rows[0] });
  } catch (err) {
    await client.query('ROLLBACK');
    if (err.code === '23505') return res.status(409).json({ error: 'رقم البند موجود مسبقاً' });
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة', details: err.issues });
    return next(err);
  } finally {
    client.release();
  }
});

router.patch('/tariff-codes/:id', async (req, res, next) => {
  try {
    const data = tariffSchema.partial().parse(req.body);
    const fields = Object.keys(data);
    if (fields.length === 0) return res.status(400).json({ error: 'لا يوجد بيانات للتحديث' });
    const setClause = fields.map((f, i) => `${f} = $${i + 1}`).join(', ');
    const values = fields.map((f) => data[f]);
    values.push(req.params.id);

    const { rows } = await pool.query(
      `UPDATE tariff_codes SET ${setClause}, updated_at = now() WHERE id = $${fields.length + 1} RETURNING *`,
      values
    );
    if (!rows[0]) return res.status(404).json({ error: 'البند غير موجود' });
    return res.json({ tariff_code: rows[0] });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة' });
    return next(err);
  }
});

router.get('/tariff-codes', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM tariff_codes ORDER BY hs_code ASC LIMIT 500');
    return res.json({ tariff_codes: rows });
  } catch (err) {
    return next(err);
  }
});

const officeSchema = z.object({
  name: z.string().min(2),
  type: z.enum(['entry', 'exit', 'both']),
  region: z.string().optional(),
});

router.post('/customs-offices', async (req, res, next) => {
  try {
    const data = officeSchema.parse(req.body);
    const { rows } = await pool.query(
      `INSERT INTO customs_offices (name, type, region) VALUES ($1,$2,$3) RETURNING *`,
      [data.name, data.type, data.region]
    );
    return res.status(201).json({ customs_office: rows[0] });
  } catch (err) {
    if (err.name === 'ZodError') return res.status(400).json({ error: 'بيانات غير صحيحة' });
    return next(err);
  }
});

router.get('/customs-offices', async (req, res, next) => {
  try {
    const { rows } = await pool.query('SELECT * FROM customs_offices WHERE is_active = true ORDER BY name ASC');
    return res.json({ customs_offices: rows });
  } catch (err) {
    return next(err);
  }
});

const ruleSetSchema=z.object({name:z.string().min(2),version:z.number().int().positive(),valid_from:z.string(),valid_to:z.string().nullable().optional()});
router.post('/tariff-rule-sets',async(req,res,next)=>{try{const d=ruleSetSchema.parse(req.body);const {rows}=await pool.query(`INSERT INTO tariff_rule_sets(name,version,valid_from,valid_to,created_by) VALUES($1,$2,$3,$4,$5) RETURNING *`,[d.name,d.version,d.valid_from,d.valid_to||null,req.user.sub]);return res.status(201).json({rule_set:rows[0]});}catch(e){if(e.name==='ZodError')return res.status(400).json({error:'بيانات غير صحيحة',details:e.issues});next(e);}});
router.post('/tariff-rule-sets/:id/approve',async(req,res,next)=>{try{const {rows}=await pool.query(`UPDATE tariff_rule_sets SET status='approved',approved_by=$1,approved_at=now() WHERE id=$2 AND status='draft' RETURNING *`,[req.user.sub,req.params.id]);if(!rows[0])return res.status(409).json({error:'مجموعة القواعد غير موجودة أو ليست مسودة'});return res.json({rule_set:rows[0]});}catch(e){next(e);}});
const ruleSchema=z.object({rule_set_id:z.string().uuid(),tariff_code_id:z.string().uuid(),customs_office_id:z.string().uuid().nullable().optional(),origin_country:z.string().nullable().optional(),declaration_type:z.string().nullable().optional(),customs_regime:z.string().nullable().optional(),priority:z.number().int().default(0),valid_from:z.string(),valid_to:z.string().nullable().optional(),components:z.array(z.object({fee_type_code:z.string(),calculation_method:z.enum(['PERCENT_OF_CUSTOMS_VALUE','PERCENT_OF_PREVIOUS_COMPONENT','PERCENT_OF_BASE_PLUS_COMPONENTS','FIXED_PER_DECLARATION','FIXED_PER_ITEM','PER_QUANTITY','PER_WEIGHT']),rate:z.number().nonnegative().default(0),fixed_amount:z.number().nonnegative().default(0),calculation_order:z.number().int().default(10),rounding_rule:z.enum(['HALF_UP','UP','DOWN','NONE']).default('HALF_UP'),minimum_amount:z.number().nullable().optional(),maximum_amount:z.number().nullable().optional(),currency_code:z.string().default('YER')})).min(1)});
router.post('/tariff-rules',async(req,res,next)=>{const client=await pool.connect();try{const d=ruleSchema.parse(req.body);await client.query('BEGIN');const {rows}=await client.query(`INSERT INTO tariff_rules(rule_set_id,tariff_code_id,customs_office_id,origin_country,declaration_type,customs_regime,priority,valid_from,valid_to) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9) RETURNING *`,[d.rule_set_id,d.tariff_code_id,d.customs_office_id||null,d.origin_country||null,d.declaration_type||null,d.customs_regime||null,d.priority,d.valid_from,d.valid_to||null]);for(const c of d.components){const ft=(await client.query('SELECT id FROM fee_types WHERE code=$1 AND is_active=true',[c.fee_type_code])).rows[0];if(!ft)throw new Error(`Unknown fee type ${c.fee_type_code}`);await client.query(`INSERT INTO rule_fee_components(tariff_rule_id,fee_type_id,calculation_method,rate,fixed_amount,calculation_order,rounding_rule,minimum_amount,maximum_amount,currency_code) VALUES($1,$2,$3,$4,$5,$6,$7,$8,$9,$10)`,[rows[0].id,ft.id,c.calculation_method,c.rate,c.fixed_amount,c.calculation_order,c.rounding_rule,c.minimum_amount||null,c.maximum_amount||null,c.currency_code]);}await client.query('COMMIT');return res.status(201).json({tariff_rule:rows[0]});}catch(e){await client.query('ROLLBACK');if(e.name==='ZodError')return res.status(400).json({error:'بيانات غير صحيحة',details:e.issues});next(e);}finally{client.release();}});

module.exports = router;
