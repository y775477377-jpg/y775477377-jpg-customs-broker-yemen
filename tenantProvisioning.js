/**
 * الأدوار الافتراضية التي تُنشأ تلقائياً عند إنشاء أي مكتب جديد،
 * مع الصلاحيات المبدئية لكل دور. مدير المكتب يستطيع لاحقاً تعديل
 * صلاحيات كل دور (باستثناء الأدوار المعلّمة is_system_role التي
 * لا يمكن حذفها، لكن يمكن تعديل صلاحياتها).
 */
const DEFAULT_ROLES = [
  {
    name: 'مدير المكتب',
    isSystemRole: true,
    permissions: [
      'users.manage', 'roles.manage', 'traders.view', 'traders.manage',
      'declarations.view', 'declarations.create', 'declarations.approve',
      'accounting.view', 'accounting.manage', 'reports.view', 'audit.view',
    ],
  },
  {
    name: 'مخلص جمركي',
    isSystemRole: true,
    permissions: [
      'traders.view', 'declarations.view', 'declarations.create',
      'declarations.approve', 'reports.view',
    ],
  },
  {
    name: 'موظف إدخال بيانات',
    isSystemRole: true,
    permissions: ['traders.view', 'declarations.view', 'declarations.create'],
  },
  {
    name: 'محاسب',
    isSystemRole: true,
    permissions: ['traders.view', 'accounting.view', 'accounting.manage', 'reports.view'],
  },
  {
    name: 'مشاهدة فقط',
    isSystemRole: true,
    permissions: ['traders.view', 'declarations.view', 'accounting.view', 'reports.view'],
  },
];

/**
 * تُستدعى ضمن نفس معاملة (transaction) إنشاء المكتب.
 * @param {import('pg').PoolClient} client
 * @param {string} tenantId
 * @returns {Promise<Record<string,string>>} خريطة اسم الدور -> role_id
 */
async function provisionDefaultRoles(client, tenantId) {
  const roleIds = {};

  for (const role of DEFAULT_ROLES) {
    const { rows } = await client.query(
      `INSERT INTO roles (tenant_id, name, is_system_role) VALUES ($1, $2, $3) RETURNING id`,
      [tenantId, role.name, role.isSystemRole]
    );
    const roleId = rows[0].id;
    roleIds[role.name] = roleId;

    if (role.permissions.length > 0) {
      const { rows: permRows } = await client.query(
        `SELECT id, code FROM permissions WHERE code = ANY($1::text[])`,
        [role.permissions]
      );
      for (const perm of permRows) {
        await client.query(
          `INSERT INTO role_permissions (role_id, permission_id) VALUES ($1, $2)
           ON CONFLICT DO NOTHING`,
          [roleId, perm.id]
        );
      }
    }
  }

  return roleIds;
}

module.exports = { provisionDefaultRoles, DEFAULT_ROLES };
