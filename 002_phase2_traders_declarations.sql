-- =====================================================================
-- دليل المخلص الجمركي اليمني — Phase 2
-- المنافذ الجمركية + التعرفة الجمركية + التجار + الإقرارات وأصنافها
-- =====================================================================

CREATE EXTENSION IF NOT EXISTS pg_trgm; -- للبحث التقريبي بالوصف (ILIKE سريع)

-- ---------------------------------------------------------------------
-- المنافذ / المكاتب الجمركية (عامة، تُدار من Super Admin)
-- ---------------------------------------------------------------------
CREATE TABLE customs_offices (
    id          UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    name        VARCHAR(200) NOT NULL,
    type        VARCHAR(20) NOT NULL CHECK (type IN ('entry','exit','both')),
    region      VARCHAR(150),
    is_active   BOOLEAN NOT NULL DEFAULT true,
    created_at  TIMESTAMPTZ NOT NULL DEFAULT now()
);

-- ---------------------------------------------------------------------
-- التعرفة الجمركية (عامة، تُدار من Super Admin) — البحث حسب البند/الوصف/الكلمات المفتاحية
-- ---------------------------------------------------------------------
CREATE TABLE tariff_codes (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    hs_code               VARCHAR(30) NOT NULL UNIQUE,
    description           TEXT NOT NULL,
    description_keywords  TEXT, -- كلمات مفتاحية إضافية مفصولة بمسافات لتحسين البحث
    unit_default          VARCHAR(30),
    is_active             BOOLEAN NOT NULL DEFAULT true,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_tariff_hs_code ON tariff_codes(hs_code);
CREATE INDEX idx_tariff_desc_trgm ON tariff_codes USING gin (description gin_trgm_ops);
CREATE INDEX idx_tariff_keywords_trgm ON tariff_codes USING gin (description_keywords gin_trgm_ops);

-- ---------------------------------------------------------------------
-- عدّادات مرقّمة لكل مكتب (لتوليد رقم إقرار داخلي تسلسلي دون تعارض)
-- ---------------------------------------------------------------------
CREATE TABLE tenant_counters (
    tenant_id     UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    counter_name  VARCHAR(50) NOT NULL,
    current_value BIGINT NOT NULL DEFAULT 0,
    PRIMARY KEY (tenant_id, counter_name)
);

-- دالة آمنة للتزامن (تُستخدم بدل SELECT ثم UPDATE لتفادي تضارب السباق Race Condition)
CREATE OR REPLACE FUNCTION next_tenant_counter(p_tenant_id UUID, p_counter_name VARCHAR)
RETURNS BIGINT AS $$
DECLARE
    v_value BIGINT;
BEGIN
    INSERT INTO tenant_counters (tenant_id, counter_name, current_value)
    VALUES (p_tenant_id, p_counter_name, 1)
    ON CONFLICT (tenant_id, counter_name)
    DO UPDATE SET current_value = tenant_counters.current_value + 1
    RETURNING current_value INTO v_value;
    RETURN v_value;
END;
$$ LANGUAGE plpgsql;

-- ---------------------------------------------------------------------
-- التجار / المستوردون
-- ---------------------------------------------------------------------
CREATE TABLE traders (
    id                  UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id           UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    name                VARCHAR(200) NOT NULL,
    tax_no              VARCHAR(100),
    commercial_register VARCHAR(100),
    phone               VARCHAR(50),
    address             TEXT,
    contact_person      VARCHAR(150),
    current_balance     NUMERIC(14,2) NOT NULL DEFAULT 0,
    notes               TEXT,
    is_active           BOOLEAN NOT NULL DEFAULT true,
    created_at          TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at          TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_traders_tenant ON traders(tenant_id);
CREATE INDEX idx_traders_name_trgm ON traders USING gin (name gin_trgm_ops);

ALTER TABLE traders ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_traders ON traders
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

-- ---------------------------------------------------------------------
-- الإقرارات الجمركية
-- ---------------------------------------------------------------------
CREATE TABLE declarations (
    id                    UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id             UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    internal_no           VARCHAR(50) NOT NULL,
    customs_manifest_no   VARCHAR(100),
    declaration_date      DATE NOT NULL DEFAULT CURRENT_DATE,
    trader_id             UUID NOT NULL REFERENCES traders(id),
    broker_user_id        UUID REFERENCES users(id),
    broker_license_no     VARCHAR(100),
    customs_office_id     UUID REFERENCES customs_offices(id),
    bill_of_lading_no     VARCHAR(100),
    container_no          VARCHAR(100),
    transport_type        VARCHAR(50),
    vehicle_plate_no      VARCHAR(50),
    origin_country        VARCHAR(100),
    export_country        VARCHAR(100),
    arrival_port_id       UUID REFERENCES customs_offices(id),
    declaration_type      VARCHAR(50),
    customs_regime        VARCHAR(50),
    invoice_no            VARCHAR(100),
    invoice_date          DATE,
    currency_code         VARCHAR(10) DEFAULT 'USD',
    exchange_rate         NUMERIC(14,4) DEFAULT 1,
    invoice_value         NUMERIC(16,2) DEFAULT 0,
    freight_value         NUMERIC(16,2) DEFAULT 0,
    insurance_value       NUMERIC(16,2) DEFAULT 0,
    other_expenses        NUMERIC(16,2) DEFAULT 0,
    customs_value         NUMERIC(16,2) DEFAULT 0,
    status                VARCHAR(30) NOT NULL DEFAULT 'draft'
                          CHECK (status IN ('draft','calculated','approved','cancelled')),
    notes                 TEXT,
    created_by            UUID REFERENCES users(id),
    approved_by           UUID REFERENCES users(id),
    approved_at           TIMESTAMPTZ,
    created_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at            TIMESTAMPTZ NOT NULL DEFAULT now(),
    UNIQUE(tenant_id, internal_no)
);

CREATE INDEX idx_declarations_tenant ON declarations(tenant_id);
CREATE INDEX idx_declarations_trader ON declarations(trader_id);
CREATE INDEX idx_declarations_status ON declarations(tenant_id, status);
CREATE INDEX idx_declarations_date ON declarations(tenant_id, declaration_date);

ALTER TABLE declarations ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_declarations ON declarations
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

-- ---------------------------------------------------------------------
-- أصناف الإقرار
-- (tenant_id مكرر هنا عمداً لتبسيط وتسريع RLS بدل الاعتماد على JOIN دائماً)
-- ---------------------------------------------------------------------
CREATE TABLE declaration_items (
    id                      UUID PRIMARY KEY DEFAULT gen_random_uuid(),
    tenant_id               UUID NOT NULL REFERENCES tenants(id) ON DELETE CASCADE,
    declaration_id          UUID NOT NULL REFERENCES declarations(id) ON DELETE CASCADE,
    tariff_code_id          UUID REFERENCES tariff_codes(id),
    goods_description       TEXT NOT NULL,
    origin_country          VARCHAR(100),
    quantity                NUMERIC(14,3) NOT NULL DEFAULT 0,
    unit                    VARCHAR(30),
    gross_weight            NUMERIC(14,3) DEFAULT 0,
    net_weight              NUMERIC(14,3) DEFAULT 0,
    item_value              NUMERIC(16,2) NOT NULL DEFAULT 0,
    currency_code           VARCHAR(10) DEFAULT 'USD',
    exchange_rate           NUMERIC(14,4) DEFAULT 1,
    value_in_local_currency NUMERIC(16,2) DEFAULT 0,
    duty_rate_snapshot      NUMERIC(7,4),   -- تُملأ لاحقاً من محرك الحساب (المرحلة 3)
    tax_rate_snapshot       NUMERIC(7,4),
    other_fees_snapshot     JSONB,
    exemption_snapshot      JSONB,
    total_item_fees         NUMERIC(16,2),
    created_at              TIMESTAMPTZ NOT NULL DEFAULT now(),
    updated_at              TIMESTAMPTZ NOT NULL DEFAULT now()
);

CREATE INDEX idx_decl_items_tenant ON declaration_items(tenant_id);
CREATE INDEX idx_decl_items_declaration ON declaration_items(declaration_id);
CREATE INDEX idx_decl_items_tariff ON declaration_items(tariff_code_id);

ALTER TABLE declaration_items ENABLE ROW LEVEL SECURITY;
CREATE POLICY tenant_isolation_declaration_items ON declaration_items
    USING (
        tenant_id = current_setting('app.current_tenant_id', true)::uuid
        OR current_setting('app.is_super_admin', true) = 'true'
    );

-- إضافة صلاحيات جديدة خاصة بهذه المرحلة (إن لم تكن موجودة أصلاً ضمن القائمة الأساسية)
INSERT INTO permissions (code, module, description) VALUES
    ('customs_offices.manage', 'admin', 'إدارة المنافذ الجمركية (Super Admin)')
ON CONFLICT (code) DO NOTHING;
