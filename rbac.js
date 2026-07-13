const { withTenantContext } = require('../db/pool');

/**
 * يتحقق أن المستخدم الحالي يملك صلاحية معينة (permission code)
 * ضمن دوره داخل مكتبه. لا ينطبق على Super Admin (يملك كل شيء ضمنياً).
 *
 * مثال استخدام: router.post('/traders', requireAuth, loadTenantContext,
 *                requirePermission('traders.manage'), handler)
 */
function requirePermission(permissionCode) {
  return async (req, res, next) => {
    if (req.isSuperAdmin) return next();

    if (!req.user.role_id) {
      return res.status(403).json({ error: 'لا يوجد دور محدد لهذا المستخدم' });
    }

    try {
      const allowed = await withTenantContext(req.tenantId, false, async (client) => {
        const { rows } = await client.query(
          `SELECT 1
           FROM role_permissions rp
           JOIN permissions p ON p.id = rp.permission_id
           WHERE rp.role_id = $1 AND p.code = $2`,
          [req.user.role_id, permissionCode]
        );
        return rows.length > 0;
      });

      if (!allowed) {
        return res.status(403).json({ error: 'لا تملك صلاحية تنفيذ هذا الإجراء' });
      }
      return next();
    } catch (err) {
      return next(err);
    }
  };
}

module.exports = { requirePermission };
