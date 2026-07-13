async function writeAuditLog(client, { tenantId, userId, action, entityType, entityId, oldValue, newValue, ipAddress }) {
  await client.query(
    `INSERT INTO audit_logs (tenant_id, user_id, action, entity_type, entity_id, old_value, new_value, ip_address)
     VALUES ($1, $2, $3, $4, $5, $6, $7, $8)`,
    [
      tenantId || null,
      userId || null,
      action,
      entityType || null,
      entityId || null,
      oldValue ? JSON.stringify(oldValue) : null,
      newValue ? JSON.stringify(newValue) : null,
      ipAddress || null,
    ]
  );
}

module.exports = { writeAuditLog };
