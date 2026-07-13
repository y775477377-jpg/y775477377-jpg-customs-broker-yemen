# Production Database Roles

Do not run the API as the table owner. Use a migration owner and a separate application role.

Example (replace passwords/database name):

```sql
CREATE ROLE customs_migrator LOGIN PASSWORD 'CHANGE_ME';
CREATE ROLE customs_app LOGIN PASSWORD 'CHANGE_ME';
GRANT CONNECT ON DATABASE customs_broker TO customs_app;
GRANT USAGE ON SCHEMA public TO customs_app;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO customs_app;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO customs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE customs_migrator IN SCHEMA public GRANT SELECT, INSERT, UPDATE, DELETE ON TABLES TO customs_app;
ALTER DEFAULT PRIVILEGES FOR ROLE customs_migrator IN SCHEMA public GRANT USAGE, SELECT ON SEQUENCES TO customs_app;
```

Run migrations as `customs_migrator`; run the API as `customs_app`. Phase 3 uses `FORCE ROW LEVEL SECURITY` on tenant operational tables. Super Admin access is explicit through `app.is_super_admin` policies.
