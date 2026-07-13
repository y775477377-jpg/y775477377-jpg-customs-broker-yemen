-- =====================================================================
-- دليل المخلص الجمركي اليمني — Phase 1
-- المكاتب (Tenants) + المستخدمون + الأدوار والصلاحيات + الباقات + سجل التدقيق
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS "pgcrypto"; -- لدعم gen_random_uuid()

-- ---------------------------------------------------------------------
-- الباقات (تُدار من Super Admin - عامة، بدون tenant_id)
-- ---------------------------------------------------------------------
CREATE TABLE packages (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name            VARCHAR(150) NOT NULL,
    price           NUMERIC(12,2) NOT NULL DEFAULT 0,
    duration_days   INTEGER NOT NULL DEFAULT 30,
    max_users       INTEGER NOT NULL DEFAULT 5,
    max_branches    INTEGER NOT NULL DEFAULT 1,
    usage_limits    JSONB NOT NULL DEFAULT '{}'::jsonb,
    features        JSONB NOT NULL DEFAULT '{}'::jsonb,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- المكاتب (Tenants)
-- ---------------------------------------------------------------------
CREATE TABLE tenants (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    office_name         VARCHAR(200) NOT NULL,
    broker_name         VARCHAR(200) NOT NULL,
    license_no          VARCHAR(100),
    phone               VARCHAR(50),
    logo_url            TEXT,
    address             TEXT,
    package_id          UUID REFERENCES packages(id),
    subscription_start  TIMESTAMPTZ,
    subscription_end    TIMESTAMPTZ,
    status              VARCHAR(20) NOT NULL DEFAULT 'active'
                        CHECK (status IN ('active','suspended','expired')),
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tenants_status ON tenants(status);
CREATE INDEX idx_tenants_subscription_end ON tenants(subscription_end);

-- ---------------------------------------------------------------------
-- الأدوار (كل مكتب له أدواره الخاصة، بالإضافة لأدوار نظام افتراضية عند إنشاء المكتب)
-- ---------------------------------------------------------------------
CREATE TABLE roles (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name            VARCHAR(100) NOT NULL,
    is_system_role  BOOLEAN NOT NULL DEFAULT false, -- مدير المكتب/المخلص/محاسب... لا يمكن حذفها
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(tenant_id, name)
);

-- ---------------------------------------------------------------------
-- الصلاحيات (قائمة عامة ثابتة على مستوى النظام كله، وليست خاصة بمكتب)
-- ---------------------------------------------------------------------
CREATE TABLE permissions (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    code        VARCHAR(150) UNIQUE NOT NULL, -- مثال: declarations.create
    module      VARCHAR(100) NOT NULL,
    description TEXT
);

CREATE TABLE role_permissions (
    role_id       UUID NOT NULL REFERENCES roles(id) ON DELETE CASCADE,
    permission_id UUID NOT NULL REFERENCES permissions(id) ON DELETE CASCADE,
    PRIMARY KEY (role_id, permission_id)
);

-- ---------------------------------------------------------------------
-- المستخدمون
-- tenant_id = NULL يعني أنه مستخدم Super Admin (خارج نطاق أي مكتب)
-- ---------------------------------------------------------------------
CREATE TABLE users (
    id              UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id       UUID REFERENCES tenants(id) ON DELETE CASCADE,
    full_name       VARCHAR(200) NOT NULL,
    email           VARCHAR(200) NOT NULL,
    phone           VARCHAR(50),
    password_hash   TEXT NOT NULL,
    role_id         UUID REFERENCES roles(id),
    is_super_admin  BOOLEAN NOT NULL DEFAULT false,
    is_active       BOOLEAN NOT NULL DEFAULT true,
    last_login_at   TIMESTAMPTZ,
    created_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    -- البريد فريد داخل نطاق المكتب فقط (وليس عالمياً) لأن كل مكتب معزول منطقياً
    UNIQUE(tenant_id, email)
);

CREATE INDEX idx_users_tenant ON users(tenant_id);

-- ---------------------------------------------------------------------
-- مدفوعات الاشتراك
-- ---------------------------------------------------------------------
CREATE TABLE subscription_payments (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    package_id   UUID REFERENCES packages(id),
    amount       NUMERIC(12,2) NOT NULL,
    paid_at      TIMESTAMPTZ NOT NULL DEFAULT now(),
    payment_method VARCHAR(50),
    recorded_by  UUID REFERENCES users(id)
);

CREATE INDEX idx_sub_payments_tenant ON subscription_payments(tenant_id);

-- ---------------------------------------------------------------------
-- سجل التدقيق (Audit Log)
-- ---------------------------------------------------------------------
CREATE TABLE audit_logs (
    id           UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id    UUID REFERENCES tenants(id),
    user_id      UUID REFERENCES users(id),
    action       VARCHAR(150) NOT NULL,
    entity_type  VARCHAR(100),
    entity_id    UUID,
    old_value    JSONB,
    new_value    JSONB,
    ip_address   VARCHAR(64),
    created_at   TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_audit_tenant ON audit_logs(tenant_id);
CREATE INDEX idx_audit_entity ON audit_logs(entity_type, entity_id);

-- =====================================================================
-- Row Level Security — خط الدفاع الثاني لعزل المكاتب (بعد منطق التطبيق)
-- التطبيق يستدعي: SET LOCAL app.current_tenant_id = '<uuid>'; قبل كل استعلام
-- =====================================================================

ALTER TABLE roles ENABLE ROW LEVEL SECURITY;
ALTER TABLE users ENABLE ROW LEVEL SECURITY;
ALTER TABLE subscription_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE audit_logs ENABLE ROW LEVEL SECURITY;

-- سياسة: يمكن رؤية/تعديل الصف فقط إذا كان tenant_id يطابق الجلسة الحالية
-- أو إذا كانت الجلسة معلّمة كـ Super Admin (app.is_super_admin = 'true')
CREATE POLICY tenant_isolation_roles ON roles
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

CREATE POLICY tenant_isolation_users ON users
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR tenant_id IS NULL  -- صفوف مستخدمي Super Admin أنفسهم
        OR current_setting('app.is_super_admin', true) = 'true'
    );

CREATE POLICY tenant_isolation_subscription_payments ON subscription_payments
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

CREATE POLICY tenant_isolation_audit_logs ON audit_logs
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

-- ملاحظة: جدول tenants و packages نفسها لا تُفعَّل عليها RLS لأنها تُدار حصراً
-- من Super Admin عبر طبقة الصلاحيات في التطبيق (Middleware requireSuperAdmin).

-- =====================================================================
-- بيانات أولية: الصلاحيات الأساسية + الأدوار الافتراضية تُنشأ عند إنشاء كل مكتب
-- (راجع src/services/tenantProvisioning.js)
-- =====================================================================

INSERT INTO permissions (code, module, description) VALUES
    ('tenants.manage',        'admin',        'إدارة المكاتب (Super Admin فقط)'),
    ('packages.manage',       'admin',        'إدارة الباقات (Super Admin فقط)'),
    ('users.manage',          'users',        'إدارة مستخدمي المكتب'),
    ('roles.manage',          'users',        'إدارة الأدوار والصلاحيات داخل المكتب'),
    ('traders.view',          'traders',      'مشاهدة ملفات التجار'),
    ('traders.manage',        'traders',      'إنشاء/تعديل التجار'),
    ('declarations.view',     'declarations', 'مشاهدة الإقرارات'),
    ('declarations.create',   'declarations', 'إنشاء وتعديل الإقرارات'),
    ('declarations.approve',  'declarations', 'اعتماد الإقرارات'),
    ('tariff.manage',         'tariff',       'إدارة التعرفة الجمركية (Super Admin)'),
    ('accounting.view',       'accounting',   'مشاهدة الحسابات'),
    ('accounting.manage',     'accounting',   'إنشاء سندات وفواتير'),
    ('reports.view',          'reports',      'مشاهدة التقارير'),
    ('audit.view',            'audit',        'مشاهدة سجل التدقيق')
ON CONFLICT (code) DO NOTHING;
