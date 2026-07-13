const { withTenantContext } = require('../db/pool');

/**
 * يحمّل بيانات المكتب (الحالة، تاريخ انتهاء الاشتراك) في req.tenantContext
 * ليُستخدم لاحقاً من checkSubscriptionActive وغيرها.
 * يُستخدم بعد requireAuth مباشرة.
 */
async function loadTenantContext(req, res, next) {
  if (req.isSuperAdmin || !req.tenantId) {
    return next();
  }
  try {
    const tenant = await withTenantContext(req.tenantId, false, async (client) => {
      const { rows } = await client.query(
        'SELECT id, status, subscription_end, package_id FROM tenants WHERE id = $1',
        [req.tenantId]
      );
      return rows[0] || null;
    });

    if (!tenant) {
      return res.status(403).json({ error: 'المكتب غير موجود أو تم حذفه' });
    }

    req.tenantContext = tenant;
    return next();
  } catch (err) {
    return next(err);
  }
}

module.exports = { loadTenantContext };
