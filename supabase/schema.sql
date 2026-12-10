-- SRKP Rental Tool — Supabase PostgreSQL Schema & Storage Setup
-- Run this script in the Supabase SQL Editor before connecting the frontend.

-- 1. Settings Table (Admin PIN & Estate Config)
CREATE TABLE IF NOT EXISTS public.settings (
  key TEXT PRIMARY KEY,
  value TEXT NOT NULL,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

INSERT INTO public.settings (key, value) VALUES
  ('master_admin_pin', 'SRKP2026ADMN'),
  ('merchant_name', 'SRKP Enterprise Estate'),
  ('owner_whatsapp_phone', '+919845011223')
ON CONFLICT (key) DO NOTHING;

-- 2. Properties Table
CREATE TABLE IF NOT EXISTS public.properties (
  id TEXT PRIMARY KEY,
  name TEXT NOT NULL,
  address TEXT NOT NULL DEFAULT '',
  floor TEXT NOT NULL DEFAULT 'Ground Floor',
  eb_rr_number TEXT NOT NULL DEFAULT '',
  water_rr_number TEXT NOT NULL DEFAULT '',
  water_rr_number2 TEXT NOT NULL DEFAULT '',
  base_rent NUMERIC(12, 2) NOT NULL DEFAULT 0,
  security_deposit NUMERIC(12, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'VACANT' CHECK (status IN ('VACANT', 'OCCUPIED'))
);

-- 3. Tenants Table
CREATE TABLE IF NOT EXISTS public.tenants (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  full_name TEXT NOT NULL,
  phone_whatsapp TEXT NOT NULL DEFAULT '',
  email TEXT NOT NULL DEFAULT '',
  lease_start_date DATE NOT NULL DEFAULT CURRENT_DATE,
  lease_end_date DATE,
  agreed_rent NUMERIC(12, 2) NOT NULL DEFAULT 0,
  deposit_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_charge NUMERIC(10, 2) NOT NULL DEFAULT 45,
  common_eb_mode TEXT NOT NULL DEFAULT 'shared' CHECK (common_eb_mode IN ('shared', 'fixed', 'exempt')),
  fixed_common_eb_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_active BOOLEAN NOT NULL DEFAULT TRUE,
  move_out_date DATE,
  deductions JSONB NOT NULL DEFAULT '[]'::jsonb,
  final_refund_amount NUMERIC(12, 2) NOT NULL DEFAULT 0
);

-- 4. Maintenance Bills Table (1 bill per property per month; billing_month formatted as YYYY-MM-01)
CREATE TABLE IF NOT EXISTS public.maintenance_bills (
  id TEXT PRIMARY KEY,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  billing_month DATE NOT NULL,
  eb_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  eb_receipt_url TEXT NOT NULL DEFAULT '',
  additional_charges JSONB NOT NULL DEFAULT '[]'::jsonb,
  total_maintenance NUMERIC(12, 2) NOT NULL DEFAULT 0,
  CONSTRAINT uq_maintenance_property_month UNIQUE (property_id, billing_month)
);

-- 5. Utility Readings Table (billing_month formatted as YYYY-MM-01)
CREATE TABLE IF NOT EXISTS public.utility_readings (
  id TEXT PRIMARY KEY,
  tenant_id TEXT REFERENCES public.tenants(id) ON DELETE SET NULL,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  billing_month DATE NOT NULL,
  eb_prev_reading NUMERIC(12, 2) NOT NULL DEFAULT 0,
  eb_curr_reading NUMERIC(12, 2) NOT NULL DEFAULT 0,
  eb_bill_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  eb_screenshot_url TEXT NOT NULL DEFAULT '',
  water_prev_reading NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_curr_reading NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_net_units NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_calculated_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_screenshot_url TEXT NOT NULL DEFAULT '',
  CONSTRAINT uq_utility_property_month UNIQUE (property_id, billing_month)
);

-- 6. Invoices Table (prevent duplicate bills per tenant & month; billing_month formatted as YYYY-MM-01)
CREATE TABLE IF NOT EXISTS public.invoices (
  id TEXT PRIMARY KEY,
  invoice_number TEXT NOT NULL UNIQUE,
  tenant_id TEXT NOT NULL REFERENCES public.tenants(id) ON DELETE CASCADE,
  property_id TEXT NOT NULL REFERENCES public.properties(id) ON DELETE CASCADE,
  billing_month DATE NOT NULL,
  rent_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  eb_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  water_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  maintenance_share NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_payable NUMERIC(12, 2) NOT NULL DEFAULT 0,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  balance_due NUMERIC(12, 2) NOT NULL DEFAULT 0,
  paid_date DATE,
  payment_mode TEXT,
  payment_notes TEXT NOT NULL DEFAULT '',
  payment_status TEXT NOT NULL DEFAULT 'Unpaid',
  CONSTRAINT uq_invoice_tenant_month UNIQUE (tenant_id, billing_month)
);

ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS balance_due NUMERIC(12, 2) NOT NULL DEFAULT 0;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS paid_date DATE;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS payment_mode TEXT;
ALTER TABLE public.invoices ADD COLUMN IF NOT EXISTS payment_notes TEXT NOT NULL DEFAULT '';

-- 6b. Invoice Payments Table (append-only chronological payment history per invoice)
CREATE TABLE IF NOT EXISTS public.invoice_payments (
  id TEXT PRIMARY KEY DEFAULT gen_random_uuid()::text,
  invoice_id TEXT NOT NULL REFERENCES public.invoices(id) ON DELETE CASCADE,
  amount_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  payment_mode TEXT NOT NULL DEFAULT 'GPay' CHECK (payment_mode IN ('GPay', 'PhonePe', 'Credit', 'Cash')),
  paid_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'Partially Paid' CHECK (status IN ('Partially Paid', 'Partially Paid & Closed', 'Paid & Closed')),
  notes TEXT NOT NULL DEFAULT '',
  created_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE INDEX IF NOT EXISTS idx_invoice_payments_invoice_date
  ON public.invoice_payments (invoice_id, paid_date ASC, created_at ASC);

-- 7. Expenses Table (for Expenses & Add Expenses screen)
CREATE TABLE IF NOT EXISTS public.expenses (
  id TEXT PRIMARY KEY,
  property_id TEXT,
  expense_date DATE NOT NULL DEFAULT CURRENT_DATE,
  category TEXT NOT NULL DEFAULT 'Other',
  title TEXT NOT NULL DEFAULT '',
  amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  notes TEXT NOT NULL DEFAULT ''
);

-- 8. Secure Admin PIN Verification RPC (allows verifying PIN during Admin Sign-Up without exposing settings publicly)
CREATE OR REPLACE FUNCTION public.verify_master_admin_pin(pin_input TEXT)
RETURNS BOOLEAN
LANGUAGE SQL
SECURITY DEFINER
SET search_path = public
AS $$
  SELECT EXISTS (
    SELECT 1
    FROM public.settings
    WHERE key = 'master_admin_pin'
      AND UPPER(TRIM(value)) = UPPER(TRIM(COALESCE(pin_input, '')))
  );
$$;

REVOKE ALL ON FUNCTION public.verify_master_admin_pin(TEXT) FROM PUBLIC;
GRANT EXECUTE ON FUNCTION public.verify_master_admin_pin(TEXT) TO anon, authenticated;

-- 9. Row-Level Security (RLS)
ALTER TABLE public.settings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.properties ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.tenants ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.maintenance_bills ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.utility_readings ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoices ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.invoice_payments ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.expenses ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated read settings" ON public.settings;
CREATE POLICY "Authenticated read settings"
  ON public.settings FOR SELECT
  TO authenticated
  USING (true);

DROP POLICY IF EXISTS "Authenticated write settings" ON public.settings;
CREATE POLICY "Authenticated write settings"
  ON public.settings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage properties" ON public.properties;
CREATE POLICY "Authenticated manage properties"
  ON public.properties FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage tenants" ON public.tenants;
CREATE POLICY "Authenticated manage tenants"
  ON public.tenants FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage maintenance_bills" ON public.maintenance_bills;
CREATE POLICY "Authenticated manage maintenance_bills"
  ON public.maintenance_bills FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage utility_readings" ON public.utility_readings;
CREATE POLICY "Authenticated manage utility_readings"
  ON public.utility_readings FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage invoices" ON public.invoices;
CREATE POLICY "Authenticated manage invoices"
  ON public.invoices FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage invoice_payments" ON public.invoice_payments;
CREATE POLICY "Authenticated manage invoice_payments"
  ON public.invoice_payments FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage expenses" ON public.expenses;
CREATE POLICY "Authenticated manage expenses"
  ON public.expenses FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

-- 10. Storage Bucket: bill-screenshots
INSERT INTO storage.buckets (id, name, public)
VALUES ('bill-screenshots', 'bill-screenshots', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read bill screenshots" ON storage.objects;
CREATE POLICY "Public read bill screenshots"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'bill-screenshots');

DROP POLICY IF EXISTS "Authenticated upload bill screenshots" ON storage.objects;
CREATE POLICY "Authenticated upload bill screenshots"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'bill-screenshots');

DROP POLICY IF EXISTS "Authenticated update bill screenshots" ON storage.objects;
CREATE POLICY "Authenticated update bill screenshots"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'bill-screenshots');

DROP POLICY IF EXISTS "Authenticated delete bill screenshots" ON storage.objects;
CREATE POLICY "Authenticated delete bill screenshots"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'bill-screenshots');

-- 11. Storage Bucket: meter-readings
INSERT INTO storage.buckets (id, name, public)
VALUES ('meter-readings', 'meter-readings', true)
ON CONFLICT (id) DO NOTHING;

DROP POLICY IF EXISTS "Public read meter readings" ON storage.objects;
CREATE POLICY "Public read meter readings"
  ON storage.objects FOR SELECT
  USING (bucket_id = 'meter-readings');

DROP POLICY IF EXISTS "Authenticated upload meter readings" ON storage.objects;
CREATE POLICY "Authenticated upload meter readings"
  ON storage.objects FOR INSERT
  TO authenticated
  WITH CHECK (bucket_id = 'meter-readings');

DROP POLICY IF EXISTS "Authenticated update meter readings" ON storage.objects;
CREATE POLICY "Authenticated update meter readings"
  ON storage.objects FOR UPDATE
  TO authenticated
  USING (bucket_id = 'meter-readings');

DROP POLICY IF EXISTS "Authenticated delete meter readings" ON storage.objects;
CREATE POLICY "Authenticated delete meter readings"
  ON storage.objects FOR DELETE
  TO authenticated
  USING (bucket_id = 'meter-readings');

-- 12. Debt & Capital Tables (Gold Loans, Chit Funds, Family Capital, Lease Allocations)
CREATE TABLE IF NOT EXISTS public.gold_loans (
  id TEXT PRIMARY KEY,
  lender_name TEXT NOT NULL,
  account_number TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT 'Common' CHECK (owner IN ('Common', 'Mom', 'Karthik')),
  purpose_category TEXT NOT NULL DEFAULT 'Property Construction',
  purpose_note TEXT NOT NULL DEFAULT '',
  gold_weight_grams NUMERIC(10, 2) NOT NULL DEFAULT 0,
  initial_principal NUMERIC(12, 2) NOT NULL DEFAULT 0,
  principal_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  interest_rate_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  monthly_interest NUMERIC(12, 2) NOT NULL DEFAULT 0,
  renewal_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Settled')),
  last_interest_paid_date DATE,
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.chit_funds (
  id TEXT PRIMARY KEY,
  chit_name TEXT NOT NULL,
  account_number TEXT NOT NULL DEFAULT '',
  organizer TEXT NOT NULL DEFAULT '',
  owner TEXT NOT NULL DEFAULT 'Common' CHECK (owner IN ('Common', 'Mom', 'Karthik')),
  purpose_category TEXT NOT NULL DEFAULT 'Investment / Savings',
  purpose_note TEXT NOT NULL DEFAULT '',
  total_value NUMERIC(12, 2) NOT NULL DEFAULT 0,
  monthly_installment NUMERIC(12, 2) NOT NULL DEFAULT 0,
  total_months INTEGER NOT NULL DEFAULT 20,
  paid_months INTEGER NOT NULL DEFAULT 0,
  total_paid NUMERIC(12, 2) NOT NULL DEFAULT 0,
  dividend_earned NUMERIC(12, 2) NOT NULL DEFAULT 0,
  is_prized BOOLEAN NOT NULL DEFAULT FALSE,
  prized_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  next_due_date DATE NOT NULL DEFAULT CURRENT_DATE,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Settled')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.family_capital (
  id TEXT PRIMARY KEY,
  person_or_source TEXT NOT NULL,
  entry_type TEXT NOT NULL DEFAULT 'Capital Put In' CHECK (entry_type IN ('Capital Put In', 'Personal Borrowing')),
  owner TEXT NOT NULL DEFAULT 'Common' CHECK (owner IN ('Common', 'Mom', 'Karthik')),
  purpose_category TEXT NOT NULL DEFAULT 'Property Construction',
  purpose_note TEXT NOT NULL DEFAULT '',
  total_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  remaining_amount NUMERIC(12, 2) NOT NULL DEFAULT 0,
  entry_date DATE NOT NULL DEFAULT CURRENT_DATE,
  interest_rate_pct NUMERIC(6, 2) NOT NULL DEFAULT 0,
  status TEXT NOT NULL DEFAULT 'Active' CHECK (status IN ('Active', 'Settled')),
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

CREATE TABLE IF NOT EXISTS public.lease_allocations (
  tenant_id TEXT PRIMARY KEY REFERENCES public.tenants(id) ON DELETE CASCADE,
  owner TEXT NOT NULL DEFAULT 'Common' CHECK (owner IN ('Common', 'Mom', 'Karthik')),
  purpose_category TEXT NOT NULL DEFAULT 'Property Construction',
  purpose_note TEXT NOT NULL DEFAULT '',
  updated_at TIMESTAMPTZ NOT NULL DEFAULT NOW()
);

ALTER TABLE public.gold_loans ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.chit_funds ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.family_capital ENABLE ROW LEVEL SECURITY;
ALTER TABLE public.lease_allocations ENABLE ROW LEVEL SECURITY;

DROP POLICY IF EXISTS "Authenticated manage gold_loans" ON public.gold_loans;
CREATE POLICY "Authenticated manage gold_loans"
  ON public.gold_loans FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage chit_funds" ON public.chit_funds;
CREATE POLICY "Authenticated manage chit_funds"
  ON public.chit_funds FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage family_capital" ON public.family_capital;
CREATE POLICY "Authenticated manage family_capital"
  ON public.family_capital FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);

DROP POLICY IF EXISTS "Authenticated manage lease_allocations" ON public.lease_allocations;
CREATE POLICY "Authenticated manage lease_allocations"
  ON public.lease_allocations FOR ALL
  TO authenticated
  USING (true)
  WITH CHECK (true);
