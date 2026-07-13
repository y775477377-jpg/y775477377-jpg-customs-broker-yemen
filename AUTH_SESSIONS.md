# Authentication and Sessions

Tenant users log in with `office_code + email + password`. Super Admin logs in without `office_code` and is restricted to a `tenant_id IS NULL` super-admin account.

Refresh tokens are represented by SHA-256 hashes in `user_sessions`. Refresh rotates the session token. Reuse of a replaced/revoked token revokes the entire token family. Logout and logout-all are available.
