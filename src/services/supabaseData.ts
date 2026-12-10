import { requireSupabaseClient } from '../lib/supabase';
import {
  AdditionalChargeItem,
  AppSettings,
  ChitFundRecord,
  CommonEbMode,
  DeductionRow,
  EbCollectionMode,
  EstateDataset,
  ExpenseCategory,
  ExpenseRecord,
  FamilyCapitalEntryType,
  FamilyCapitalRecord,
  FundPurposeCategory,
  GoldLoanRecord,
  HouseMaintenanceBill,
  InvoicePaymentRecord,
  InvoiceRecord,
  LeaseAllocationRecord,
  LeaseType,
  PaymentMode,
  PaymentStatus,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityProvider,
  UtilityReading,
  WealthOwner,
  WealthStatus,
} from '../types/estate';
import {
  buildDefaultWaterReference,
  calculateLeaseEndDate,
  calculateUnitBuildingShares,
  computeWaterConsumptionAndCost,
  DEFAULT_WATER_RATE,
  formatFloorLabel,
  formatUnitEbDisplay,
  fromSqlBillingMonth,
  getBillingCycleSchedule,
  getDefaultBillingMonthKey,
  getFloorSortRank,
  getUnitDisplayName,
  isInvoiceLockedStatus,
  normalizeEbCollectionMode,
  normalizePaymentMode,
  normalizeWaterRate,
  resolveTenantCommonEbMode,
  sortInvoicePaymentsChronological,
  toSqlBillingMonth,
} from '../utils/billingEngine';
import { formatErrorMessage } from '../utils/errorFormat';

export interface SupabasePropertyRow {
  id: string;
  name: string;
  address: string;
  floor: string;
  eb_rr_number: string;
  eb_account_number?: string;
  water_rr_number: string;
  water_rr_number2: string;
  base_rent: number;
  security_deposit: number;
  status: 'VACANT' | 'OCCUPIED';
}

export interface SupabaseTenantRow {
  id: string;
  property_id: string;
  full_name: string;
  phone_whatsapp: string;
  email: string;
  lease_start_date: string;
  lease_end_date: string | null;
  agreed_rent: number;
  deposit_paid: number;
  water_charge: number;
  common_eb_mode?: CommonEbMode;
  fixed_common_eb_amount?: number;
  is_active: boolean;
  move_out_date: string | null;
  deductions: DeductionRow[];
  final_refund_amount: number;
}

export interface SupabaseMaintenanceRow {
  id: string;
  property_id: string;
  billing_month: string;
  eb_amount: number;
  eb_receipt_url: string;
  additional_charges: AdditionalChargeItem[];
  total_maintenance: number;
}

export interface SupabaseUtilityRow {
  id: string;
  tenant_id: string | null;
  property_id: string;
  billing_month: string;
  eb_prev_reading: number;
  eb_curr_reading: number;
  eb_bill_amount: number;
  eb_screenshot_url: string;
  water_prev_reading: number;
  water_curr_reading: number;
  water_net_units?: number;
  water_calculated_amount?: number;
  water_screenshot_url: string;
}

interface SupabaseUtilityWritePayload {
  id: string;
  tenant_id: string | null;
  property_id: string;
  billing_month: string;
  eb_prev_reading: number;
  eb_curr_reading: number;
  eb_bill_amount: number;
  eb_screenshot_url: string;
  water_prev_reading: number;
  water_curr_reading: number;
  water_calculated_amount?: number;
  water_screenshot_url: string;
}

export interface SupabaseInvoiceRow {
  id: string;
  invoice_number: string;
  tenant_id: string;
  property_id: string;
  billing_month: string;
  rent_amount: number;
  eb_amount: number;
  water_amount: number;
  maintenance_share: number;
  total_payable: number;
  amount_paid?: number;
  balance_due?: number;
  paid_date?: string | null;
  payment_mode?: string | null;
  payment_notes?: string | null;
  payment_status: string;
}

interface UnitMetaEntry {
  property_id?: string;
  default_unit_name?: string;
  unit_type?: string;
  eb_account_number?: string;
  last_water_reading_1?: number;
  last_water_reading_2?: number;
}

interface TenantMetaEntry {
  tenure_months?: number;
  lease_type?: LeaseType;
  monthly_maintenance_charge?: number;
  common_eb_mode?: CommonEbMode;
  fixed_common_eb_amount?: number;
  water_charge_exact?: number;
  water_rate_custom?: boolean;
  initial_water_reading_1?: number;
  initial_water_reading_2?: number;
  agreement_url?: string;
}

interface UtilityMetaEntry {
  prev_reading_2?: number;
  curr_reading_2?: number;
  water_rate?: number;
  water_rate_custom?: boolean;
  water_bill_amount?: number;
  eb_paid_to_owner?: boolean;
  eb_bill_date?: string | null;
  eb_due_date?: string | null;
  eb_status?: EbCollectionMode;
  eb_paid_date?: string | null;
}

interface InvoiceMetaEntry {
  property_id?: string;
  property_name?: string;
  unit_name?: string;
  default_unit_name?: string;
  tenant_cleaning_fee?: number;
  building_maintenance_total?: number;
  building_unit_count?: number;
  building_maintenance_share?: number;
  building_maintenance_items?: Array<{ name: string; amount: number }>;
  motor_bill_amount?: number;
  others_amount?: number;
  eb_amount?: number;
  eb_paid_to_owner?: boolean;
  eb_collection_mode?: EbCollectionMode;
  eb_paid_date?: string | null;
  water_prev_1?: number;
  water_curr_1?: number;
  water_prev_2?: number;
  water_curr_2?: number;
  water_net_units?: number;
  water_rate?: number;
  water_rate_custom?: boolean;
  water_amount?: number;
  rent_amount?: number;
  carried_forward_balance?: number;
  total_bill_value?: number;
  total_payable_to_owner?: number;
  amount_paid?: number;
  balance_due?: number;
  payment_mode?: PaymentMode | null;
  payment_notes?: string;
  paid_date?: string | null;
  keb_account_id?: string;
  water_reference?: string;
  generated_at?: string;
  paid_at?: string | null;
  closed_at?: string | null;
}

const SETTINGS_KEY_HOUSES = 'estate_houses';
const SETTINGS_KEY_UNIT_META = 'estate_unit_meta';
const SETTINGS_KEY_TENANT_META = 'estate_tenant_meta';
const SETTINGS_KEY_UTILITY_META = 'estate_utility_meta';
const SETTINGS_KEY_INVOICE_META = 'estate_invoice_meta';
const SETTINGS_KEY_INVOICE_PAYMENTS = 'estate_invoice_payments';
const SETTINGS_KEY_GOLD_LOANS = 'estate_gold_loans';
const SETTINGS_KEY_CHIT_FUNDS = 'estate_chit_funds';
const SETTINGS_KEY_FAMILY_CAPITAL = 'estate_family_capital';
const SETTINGS_KEY_LEASE_ALLOCATIONS = 'estate_lease_allocations';

function toNum(v: unknown, fallback = 0): number {
  if (v === null || v === undefined) return fallback;
  if (typeof v === 'string' && v.trim() === '') return fallback;
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function parseJsonSetting<T>(
  raw: string | undefined,
  fallback: T
): T {
  if (!raw || !raw.trim()) return fallback;
  try {
    const parsed = JSON.parse(raw);
    return (parsed ?? fallback) as T;
  } catch {
    return fallback;
  }
}

async function readJsonSettingFromSupabase<T>(
  key: string,
  fallback: T
): Promise<T> {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from('settings')
    .select('value')
    .eq('key', key)
    .maybeSingle();

  if (error) {
    throw new Error(formatErrorMessage(error, `Failed reading ${key} metadata from Supabase.`));
  }
  return parseJsonSetting<T>((data as { value?: string } | null)?.value, fallback);
}

async function writeJsonSettingToSupabase<T>(key: string, value: T): Promise<void> {
  const client = requireSupabaseClient();
  const { error } = await client
    .from('settings')
    .upsert({ key, value: JSON.stringify(value) }, { onConflict: 'key' });
  if (error) {
    throw new Error(formatErrorMessage(error, `Failed saving ${key} metadata to Supabase.`));
  }
}

function normalizePaymentStatus(raw: unknown): PaymentStatus {
  const s = String(raw || '').trim();
  if (s === 'Paid & Closed' || s.toUpperCase() === 'PAID') return 'Paid & Closed';
  if (s === 'Partially Paid & Closed') return 'Partially Paid & Closed';
  if (s === 'Partially Paid') return 'Partially Paid';
  return 'Unpaid';
}

function mapInvoicePaymentRow(row: Record<string, unknown>): InvoicePaymentRecord {
  const rawStatus = normalizePaymentStatus(row.status);
  const status: Exclude<PaymentStatus, 'Unpaid'> =
    rawStatus === 'Unpaid' ? 'Partially Paid' : rawStatus;
  return {
    id: String(row.id || ''),
    invoice_id: String(row.invoice_id || ''),
    amount_paid: Math.max(0, toNum(row.amount_paid, 0)),
    payment_mode: normalizePaymentMode(row.payment_mode),
    paid_date: String(row.paid_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    status,
    notes: String(row.notes || ''),
    created_at: String(row.created_at || new Date().toISOString()),
  };
}

export function buildCanonicalHouseId(houseName: string): string {
  return `PROP-${houseName.replace(/[^A-Za-z0-9]/g, '').toUpperCase() || 'DEFAULT'}`;
}

function deriveHouseMeta(row: SupabasePropertyRow): {
  houseId: string;
  houseName: string;
  unitName: string;
  provider: UtilityProvider;
} {
  const rawName = (row.name || row.id || 'Property').trim();
  let houseName = rawName;
  let unitName = rawName;

  if (rawName.includes('·')) {
    const [h, ...rest] = rawName.split('·');
    houseName = h.trim() || rawName;
    unitName = rest.join('·').trim() || rawName;
  } else if (rawName.includes(' - ')) {
    const [h, ...rest] = rawName.split(' - ');
    houseName = h.trim() || rawName;
    unitName = rest.join(' - ').trim() || rawName;
  }

  const houseId = buildCanonicalHouseId(houseName);
  const isTneb =
    (row.address || '').toLowerCase().includes('chennai') ||
    houseName.toLowerCase().includes('chennai') ||
    (row.eb_rr_number || '').toUpperCase().startsWith('09-');

  return {
    houseId,
    houseName,
    unitName,
    provider: isTneb ? 'TNEB' : 'BESCOM',
  };
}

export function buildComposedPropertyName(houseName: string, unitName: string): string {
  const h = houseName.trim();
  const u = unitName.trim();
  if (!h) return u;
  if (!u || h === u) return h;
  return `${h} · ${u}`;
}

function inferUnitType(unitName: string, fallback = '2BHK'): string {
  if (unitName.includes('1RK')) return '1RK';
  if (unitName.includes('1BHK')) return '1BHK';
  if (unitName.includes('3BHK')) return '3BHK';
  if (unitName.includes('2BHK')) return '2BHK';
  return fallback;
}

function isGeneratedColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(obj.code || '').toUpperCase();
  const text = `${String(obj.message || '')} ${String(obj.details || '')}`.toLowerCase();
  return (
    code === '428C9' ||
    text.includes('428c9') ||
    text.includes('generated column') ||
    text.includes('cannot insert a non-default value into column') ||
    text.includes('cannot update a generated column')
  );
}

function isMissingColumnError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(obj.code || '').toUpperCase();
  const text = `${String(obj.message || '')} ${String(obj.details || '')}`.toLowerCase();
  return (
    code === '42703' ||
    code === 'PGRST204' ||
    text.includes('schema cache') ||
    (text.includes('column') &&
      (text.includes('does not exist') || text.includes('could not find')))
  );
}

function isMissingTableError(err: unknown): boolean {
  if (!err || typeof err !== 'object') return false;
  const obj = err as { code?: unknown; message?: unknown; details?: unknown };
  const code = String(obj.code || '').toUpperCase();
  const text = `${String(obj.message || '')} ${String(obj.details || '')}`.toLowerCase();
  return (
    code === '42P01' ||
    code === 'PGRST205' ||
    text.includes('does not exist') ||
    text.includes('could not find the table') ||
    text.includes('relation')
  );
}

function normalizeWealthOwner(raw: unknown): WealthOwner {
  const s = String(raw || '').trim();
  if (s === 'Mom' || s === 'Karthik' || s === 'Common') return s;
  return 'Common';
}

function normalizePurposeCategory(raw: unknown): FundPurposeCategory {
  const s = String(raw || '').trim();
  if (
    s === 'Property Construction' ||
    s === 'Debt / Lease Settlement' ||
    s === 'Investment / Savings' ||
    s === 'Medical / Emergency' ||
    s === 'Personal / Other'
  ) {
    return s;
  }
  return 'Property Construction';
}

function normalizeWealthStatus(raw: unknown): WealthStatus {
  const s = String(raw || '').trim();
  return s === 'Settled' ? 'Settled' : 'Active';
}

function mapGoldLoanRow(row: Record<string, unknown>): GoldLoanRecord {
  const principal = toNum(row.principal_amount, 0);
  const initial = Math.max(principal, toNum(row.initial_principal, principal));
  const rate = toNum(row.interest_rate_pct, 0);
  const monthly =
    toNum(row.monthly_interest, 0) > 0
      ? toNum(row.monthly_interest, 0)
      : Math.round((principal * (rate / 100)) / 12);
  return {
    id: String(row.id || ''),
    lender_name: String(row.lender_name || ''),
    account_number: String(row.account_number || ''),
    owner: normalizeWealthOwner(row.owner),
    purpose_category: normalizePurposeCategory(row.purpose_category),
    purpose_note: String(row.purpose_note || ''),
    gold_weight_grams: toNum(row.gold_weight_grams, 0),
    initial_principal: initial,
    principal_amount: principal,
    interest_rate_pct: rate,
    monthly_interest: monthly,
    renewal_date: String(row.renewal_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    status: normalizeWealthStatus(row.status),
    last_interest_paid_date: row.last_interest_paid_date
      ? String(row.last_interest_paid_date).slice(0, 10)
      : null,
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapChitFundRow(row: Record<string, unknown>): ChitFundRecord {
  return {
    id: String(row.id || ''),
    chit_name: String(row.chit_name || ''),
    account_number: String(row.account_number || ''),
    organizer: String(row.organizer || ''),
    owner: normalizeWealthOwner(row.owner),
    purpose_category: normalizePurposeCategory(row.purpose_category),
    purpose_note: String(row.purpose_note || ''),
    total_value: toNum(row.total_value, 0),
    monthly_installment: toNum(row.monthly_installment, 0),
    total_months: Math.max(1, Math.round(toNum(row.total_months, 20))),
    paid_months: Math.max(0, Math.round(toNum(row.paid_months, 0))),
    total_paid: toNum(row.total_paid, 0),
    dividend_earned: toNum(row.dividend_earned, 0),
    is_prized: Boolean(row.is_prized),
    prized_amount: toNum(row.prized_amount, 0),
    next_due_date: String(row.next_due_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    status: normalizeWealthStatus(row.status),
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapFamilyCapitalRow(row: Record<string, unknown>): FamilyCapitalRecord {
  const entryType: FamilyCapitalEntryType =
    String(row.entry_type || '') === 'Personal Borrowing'
      ? 'Personal Borrowing'
      : 'Capital Put In';
  const totalAmt = toNum(row.total_amount, 0);
  const remAmt =
    row.remaining_amount !== undefined && row.remaining_amount !== null
      ? toNum(row.remaining_amount, totalAmt)
      : totalAmt;
  return {
    id: String(row.id || ''),
    person_or_source: String(row.person_or_source || ''),
    entry_type: entryType,
    owner: normalizeWealthOwner(row.owner),
    purpose_category: normalizePurposeCategory(row.purpose_category),
    purpose_note: String(row.purpose_note || ''),
    total_amount: totalAmt,
    remaining_amount: Math.max(0, remAmt),
    entry_date: String(row.entry_date || new Date().toISOString().slice(0, 10)).slice(0, 10),
    interest_rate_pct: toNum(row.interest_rate_pct, 0),
    status: normalizeWealthStatus(row.status),
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

function mapLeaseAllocationRow(row: Record<string, unknown>): LeaseAllocationRecord {
  return {
    tenant_id: String(row.tenant_id || ''),
    owner: normalizeWealthOwner(row.owner),
    purpose_category: normalizePurposeCategory(row.purpose_category),
    purpose_note: String(row.purpose_note || ''),
    updated_at: row.updated_at ? String(row.updated_at) : undefined,
  };
}

export function mapPropertyRowToUnitAndHouse(
  row: SupabasePropertyRow,
  existingUnit?: Unit,
  existingHouse?: PropertyHouse,
  unitMeta?: UnitMetaEntry
): { unit: Unit; house: PropertyHouse } {
  const meta = deriveHouseMeta(row);
  const resolvedHouseId = unitMeta?.property_id || existingHouse?.property_id || meta.houseId;
  const rank = getFloorSortRank(row.floor || 'Ground Floor') + 1;
  const resolvedTotalFloors = Math.max(existingHouse?.total_floors || 1, rank);
  const defaultFloors = Array.from({ length: resolvedTotalFloors }, (_, i) =>
    formatFloorLabel(i)
  );
  const originalUnitName =
    unitMeta?.default_unit_name ||
    existingUnit?.default_unit_name ||
    existingUnit?.unit_name ||
    meta.unitName;

  const house: PropertyHouse = {
    property_id: resolvedHouseId,
    property_name: existingHouse?.property_name || meta.houseName,
    address: existingHouse?.address || row.address || '',
    total_floors: resolvedTotalFloors,
    floors:
      existingHouse?.floors && existingHouse.floors.length > 0
        ? existingHouse.floors
        : defaultFloors,
    common_eb_rr_number: existingHouse?.common_eb_rr_number || row.eb_rr_number || '',
    water_rr_number: existingHouse?.water_rr_number || undefined,
    water_rr_number2: existingHouse?.water_rr_number2 || undefined,
    utility_provider: existingHouse?.utility_provider || meta.provider,
  };

  const unit: Unit = {
    unit_id: row.id,
    property_id: resolvedHouseId,
    unit_name: originalUnitName,
    default_unit_name: originalUnitName,
    unit_type:
      unitMeta?.unit_type ||
      existingUnit?.unit_type ||
      inferUnitType(originalUnitName, '2BHK'),
    floor: row.floor || 'Ground Floor',
    eb_rr_number: row.eb_rr_number || '',
    eb_account_number:
      (row.eb_account_number ??
        unitMeta?.eb_account_number ??
        existingUnit?.eb_account_number ??
        '') ||
      undefined,
    water_rr_number: row.water_rr_number || '',
    water_rr_number2: row.water_rr_number2 || undefined,
    base_rent: toNum(row.base_rent, 0),
    security_deposit: toNum(row.security_deposit, 0),
    address: row.address || existingHouse?.address || '',
    status: row.status === 'OCCUPIED' ? 'OCCUPIED' : 'VACANT',
    current_tenant_id:
      row.status === 'OCCUPIED' ? existingUnit?.current_tenant_id ?? null : null,
    last_water_reading_1:
      unitMeta?.last_water_reading_1 ?? existingUnit?.last_water_reading_1 ?? 0,
    last_water_reading_2:
      unitMeta?.last_water_reading_2 ?? existingUnit?.last_water_reading_2 ?? 0,
  };

  return { unit, house };
}

export function mapTenantRow(
  t: SupabaseTenantRow,
  houseId: string,
  prevTenant?: TenantRecord,
  tenantMeta?: TenantMetaEntry
): TenantRecord {
  const start = t.lease_start_date || new Date().toISOString().slice(0, 10);
  const resolvedTenure =
    tenantMeta?.tenure_months ?? prevTenant?.tenure_months ?? 12;
  const end =
    t.lease_end_date || calculateLeaseEndDate(start, resolvedTenure);
  const deductions = Array.isArray(t.deductions) ? t.deductions : [];
  const isLease =
    tenantMeta?.lease_type === 'Lease' ||
    prevTenant?.lease_type === 'Lease' ||
    (toNum(t.agreed_rent, 0) === 0 && toNum(t.deposit_paid, 0) > 250000);

  const resolvedCommonEbMode: CommonEbMode = resolveTenantCommonEbMode({
    common_eb_mode:
      t.common_eb_mode ??
      tenantMeta?.common_eb_mode ??
      prevTenant?.common_eb_mode,
  });
  const resolvedFixedCommonEb =
    resolvedCommonEbMode === 'fixed'
      ? Math.max(
          0,
          toNum(
            t.fixed_common_eb_amount ??
              tenantMeta?.fixed_common_eb_amount ??
              prevTenant?.fixed_common_eb_amount,
            0
          )
        )
      : 0;

  return {
    id: t.id,
    property_id: houseId,
    unit_id: t.property_id,
    full_name: t.full_name,
    whatsapp_phone: t.phone_whatsapp || '',
    email: t.email || '',
    move_in_date: start,
    tenure_months: resolvedTenure,
    lease_end_date: end,
    move_out_date: t.move_out_date || null,
    lease_type: isLease ? 'Lease' : 'Rental',
    monthly_rent: toNum(t.agreed_rent, 0),
    security_deposit: isLease ? 0 : toNum(t.deposit_paid, 0),
    lease_deposit: isLease ? toNum(t.deposit_paid, 0) : 0,
    monthly_maintenance_charge:
      tenantMeta?.monthly_maintenance_charge ??
      prevTenant?.monthly_maintenance_charge ??
      0,
    common_eb_mode: resolvedCommonEbMode,
    fixed_common_eb_amount: resolvedFixedCommonEb,
    water_rate_custom: Boolean(
      tenantMeta?.water_rate_custom ?? prevTenant?.water_rate_custom
    ),
    water_charge: normalizeWaterRate(
      tenantMeta?.water_charge_exact ?? prevTenant?.water_charge ?? t.water_charge,
      Boolean(tenantMeta?.water_rate_custom ?? prevTenant?.water_rate_custom),
      DEFAULT_WATER_RATE
    ),
    initial_water_reading_1:
      tenantMeta?.initial_water_reading_1 ??
      prevTenant?.initial_water_reading_1 ??
      0,
    initial_water_reading_2:
      tenantMeta?.initial_water_reading_2 ??
      prevTenant?.initial_water_reading_2 ??
      0,
    is_active: Boolean(t.is_active),
    agreement_file: prevTenant?.agreement_file ?? null,
    agreement_url:
      tenantMeta?.agreement_url || prevTenant?.agreement_url || '',
    deductions,
    final_refundable_amount: toNum(t.final_refund_amount, 0),
  };
}

export function mapMaintenanceRow(
  m: SupabaseMaintenanceRow,
  houseId: string
): HouseMaintenanceBill {
  const charges = Array.isArray(m.additional_charges) ? m.additional_charges : [];
  return {
    id: m.id,
    property_id: houseId,
    billing_month: fromSqlBillingMonth(m.billing_month),
    common_eb_amount: toNum(m.eb_amount, 0),
    eb_receipt_url: m.eb_receipt_url || '',
    additional_charges: charges.map((c, i) => ({
      id: String(c?.id || `hc-${i}`),
      charge_name: String(c?.charge_name || 'Charge'),
      charge_amount: toNum(c?.charge_amount, 0),
    })),
    total_house_maintenance: toNum(m.total_maintenance, 0),
    updated_at: new Date().toISOString(),
  };
}

export function mapUtilityRow(
  r: SupabaseUtilityRow,
  houseId: string,
  tenants: TenantRecord[],
  prevReading?: UtilityReading,
  utilityMeta?: UtilityMetaEntry
): UtilityReading {
  const tenant = r.tenant_id ? tenants.find((t) => t.id === r.tenant_id) : undefined;
  const activeUnitTenant =
    tenant || tenants.find((t) => t.unit_id === r.property_id && t.is_active);
  const prev1 = toNum(r.water_prev_reading, 0);
  const curr1 = toNum(r.water_curr_reading, 0);
  const prev2 = prevReading?.prev_reading_2 ?? utilityMeta?.prev_reading_2 ?? 0;
  const curr2 = prevReading?.curr_reading_2 ?? utilityMeta?.curr_reading_2 ?? 0;
  const rawNet1 = Math.max(0, curr1 - prev1);
  const rawNet2 = Math.max(0, curr2 - prev2);
  const computedNet = rawNet1 + rawNet2;
  const dbNet = toNum(r.water_net_units, 0);
  const netUnits =
    rawNet2 > 0
      ? computedNet
      : dbNet > 0
        ? dbNet
        : computedNet;

  const isRateCustom = Boolean(
    utilityMeta?.water_rate_custom ??
      prevReading?.water_rate_custom ??
      activeUnitTenant?.water_rate_custom
  );
  const rawRate =
    utilityMeta?.water_rate ??
    prevReading?.water_rate ??
    activeUnitTenant?.water_charge ??
    DEFAULT_WATER_RATE;
  const waterRate = normalizeWaterRate(rawRate, isRateCustom, DEFAULT_WATER_RATE);
  const { netLiters, waterCost } = computeWaterConsumptionAndCost({
    prev1,
    curr1,
    prev2,
    curr2,
    hasMeter2: curr2 > 0 || prev2 > 0,
    waterRate,
    waterRateCustom: isRateCustom,
  });
  const effectiveNetUnits = netUnits > 0 ? netUnits : netLiters;
  const resolvedWaterBill =
    effectiveNetUnits === 0 ? 0 : Math.round(effectiveNetUnits * waterRate) || waterCost;

  return {
    id: r.id,
    property_id: houseId,
    unit_id: r.property_id,
    tenant_id: r.tenant_id || null,
    billing_month: fromSqlBillingMonth(r.billing_month),
    eb_bill_amount: toNum(r.eb_bill_amount, 0),
    eb_bill_date:
      prevReading?.eb_bill_date !== undefined
        ? prevReading.eb_bill_date
        : utilityMeta?.eb_bill_date ?? null,
    eb_due_date:
      prevReading?.eb_due_date !== undefined
        ? prevReading.eb_due_date
        : utilityMeta?.eb_due_date ?? null,
    eb_status:
      prevReading?.eb_status ??
      (utilityMeta?.eb_status
        ? normalizeEbCollectionMode(utilityMeta.eb_status)
        : undefined),
    eb_paid_date:
      prevReading?.eb_paid_date !== undefined
        ? prevReading.eb_paid_date
        : utilityMeta?.eb_paid_date ?? null,
    eb_screenshot_url: r.eb_screenshot_url || '',
    eb_paid_to_owner:
      prevReading?.eb_paid_to_owner ?? utilityMeta?.eb_paid_to_owner ?? false,
    prev_reading_1: prev1,
    curr_reading_1: curr1,
    prev_reading_2: prev2,
    curr_reading_2: curr2,
    net_consumption: effectiveNetUnits,
    water_rate: waterRate,
    water_rate_custom: isRateCustom,
    water_bill_amount: resolvedWaterBill,
    water_screenshot_url: r.water_screenshot_url || '',
    captured_at: new Date().toISOString(),
  };
}

export async function fetchEstateDataFromSupabase(): Promise<EstateDataset> {
  const client = requireSupabaseClient();

  const { data: sessionData, error: sessionErr } = await client.auth.getSession();
  if (sessionErr) {
    throw new Error(
      formatErrorMessage(sessionErr, 'Failed verifying Supabase authentication session.')
    );
  }
  if (!sessionData.session?.user) {
    throw new Error('Authentication required: no active Supabase session found.');
  }

  const BASE_PROP_SELECT =
    'id, name, address, floor, eb_rr_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status';
  const EXTENDED_PROP_SELECT =
    'id, name, address, floor, eb_rr_number, eb_account_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status';

  const BASE_TENANT_SELECT =
    'id, property_id, full_name, phone_whatsapp, email, lease_start_date, lease_end_date, agreed_rent, deposit_paid, water_charge, is_active, move_out_date, deductions, final_refund_amount';
  const EXTENDED_TENANT_SELECT = `${BASE_TENANT_SELECT}, common_eb_mode, fixed_common_eb_amount`;

  const BASE_INVOICE_SELECT =
    'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status';
  const EXTENDED_INVOICE_SELECT = `${BASE_INVOICE_SELECT}, amount_paid, balance_due, paid_date, payment_mode, payment_notes`;

  const [
    propsRes,
    tenantsRes,
    maintRes,
    readingsRes,
    invoicesRes,
    invoicePaymentsRes,
    settingsRes,
    expensesRes,
    goldLoansRes,
    chitFundsRes,
    familyCapitalRes,
    leaseAllocationsRes,
  ] = await Promise.all([
    client
      .from('properties')
      .select(EXTENDED_PROP_SELECT)
      .order('name', { ascending: true }),
    client
      .from('tenants')
      .select(EXTENDED_TENANT_SELECT)
      .order('lease_start_date', { ascending: false }),
    client
      .from('maintenance_bills')
      .select(
        'id, property_id, billing_month, eb_amount, eb_receipt_url, additional_charges, total_maintenance'
      )
      .order('billing_month', { ascending: false }),
    client
      .from('utility_readings')
      .select(
        'id, tenant_id, property_id, billing_month, eb_prev_reading, eb_curr_reading, eb_bill_amount, eb_screenshot_url, water_prev_reading, water_curr_reading, water_net_units, water_calculated_amount, water_screenshot_url'
      )
      .order('billing_month', { ascending: false }),
    client
      .from('invoices')
      .select(EXTENDED_INVOICE_SELECT)
      .order('billing_month', { ascending: false }),
    client
      .from('invoice_payments')
      .select('*')
      .order('paid_date', { ascending: true })
      .order('created_at', { ascending: true }),
    client.from('settings').select('key, value'),
    client
      .from('expenses')
      .select('id, property_id, expense_date, category, title, amount, notes')
      .order('expense_date', { ascending: false }),
    client.from('gold_loans').select('*').order('renewal_date', { ascending: true }),
    client.from('chit_funds').select('*').order('next_due_date', { ascending: true }),
    client.from('family_capital').select('*').order('entry_date', { ascending: false }),
    client.from('lease_allocations').select('*'),
  ]);

  let resolvedPropRows = (propsRes.data || null) as SupabasePropertyRow[] | null;
  let resolvedPropError = propsRes.error;
  if (resolvedPropError && isMissingColumnError(resolvedPropError)) {
    const fallbackPropsRes = await client
      .from('properties')
      .select(BASE_PROP_SELECT)
      .order('name', { ascending: true });
    resolvedPropRows = (fallbackPropsRes.data || null) as SupabasePropertyRow[] | null;
    resolvedPropError = fallbackPropsRes.error;
  }

  let resolvedTenantRows = (tenantsRes.data || null) as SupabaseTenantRow[] | null;
  let resolvedTenantError = tenantsRes.error;

  if (resolvedTenantError && isMissingColumnError(resolvedTenantError)) {
    const fallbackTenantsRes = await client
      .from('tenants')
      .select(BASE_TENANT_SELECT)
      .order('lease_start_date', { ascending: false });
    resolvedTenantRows = (fallbackTenantsRes.data || null) as SupabaseTenantRow[] | null;
    resolvedTenantError = fallbackTenantsRes.error;
  }

  let resolvedInvoiceRows = (invoicesRes.data || null) as SupabaseInvoiceRow[] | null;
  let resolvedInvoiceError = invoicesRes.error;
  if (resolvedInvoiceError && isMissingColumnError(resolvedInvoiceError)) {
    const fallbackInvoicesRes = await client
      .from('invoices')
      .select(BASE_INVOICE_SELECT)
      .order('billing_month', { ascending: false });
    resolvedInvoiceRows = (fallbackInvoicesRes.data || null) as SupabaseInvoiceRow[] | null;
    resolvedInvoiceError = fallbackInvoicesRes.error;
  }

  if (resolvedPropError) {
    throw new Error(formatErrorMessage(resolvedPropError, 'Failed loading properties.'));
  }
  if (resolvedTenantError) {
    throw new Error(formatErrorMessage(resolvedTenantError, 'Failed loading tenants.'));
  }
  if (maintRes.error) {
    throw new Error(
      formatErrorMessage(maintRes.error, 'Failed loading maintenance_bills.')
    );
  }
  if (readingsRes.error) {
    throw new Error(
      formatErrorMessage(readingsRes.error, 'Failed loading utility_readings.')
    );
  }
  if (resolvedInvoiceError) {
    throw new Error(formatErrorMessage(resolvedInvoiceError, 'Failed loading invoices.'));
  }
  if (settingsRes.error) {
    throw new Error(formatErrorMessage(settingsRes.error, 'Failed loading settings.'));
  }
  if (expensesRes.error) {
    throw new Error(formatErrorMessage(expensesRes.error, 'Failed loading expenses.'));
  }

  // Parse Settings & Metadata Maps FIRST
  const settingsMap = new Map<string, string>();
  if (Array.isArray(settingsRes.data)) {
    settingsRes.data.forEach((row: { key: string; value: string }) => {
      settingsMap.set(row.key, String(row.value || ''));
    });
  }

  const savedHousesList = parseJsonSetting<PropertyHouse[]>(
    settingsMap.get(SETTINGS_KEY_HOUSES),
    []
  );
  const unitMetaMap = parseJsonSetting<Record<string, UnitMetaEntry>>(
    settingsMap.get(SETTINGS_KEY_UNIT_META),
    {}
  );
  const tenantMetaMap = parseJsonSetting<Record<string, TenantMetaEntry>>(
    settingsMap.get(SETTINGS_KEY_TENANT_META),
    {}
  );
  const utilityMetaMap = parseJsonSetting<Record<string, UtilityMetaEntry>>(
    settingsMap.get(SETTINGS_KEY_UTILITY_META),
    {}
  );
  const invoiceMetaMap = parseJsonSetting<Record<string, InvoiceMetaEntry>>(
    settingsMap.get(SETTINGS_KEY_INVOICE_META),
    {}
  );
  const fallbackInvoicePayments = parseJsonSetting<InvoicePaymentRecord[]>(
    settingsMap.get(SETTINGS_KEY_INVOICE_PAYMENTS),
    []
  );
  const allInvoicePayments: InvoicePaymentRecord[] =
    !invoicePaymentsRes.error && Array.isArray(invoicePaymentsRes.data)
      ? (invoicePaymentsRes.data as Array<Record<string, unknown>>).map(
          mapInvoicePaymentRow
        )
      : isMissingTableError(invoicePaymentsRes.error)
        ? fallbackInvoicePayments.map((p) =>
            mapInvoicePaymentRow(p as unknown as Record<string, unknown>)
          )
        : fallbackInvoicePayments;

  const paymentsByInvoiceId = new Map<string, InvoicePaymentRecord[]>();
  allInvoicePayments.forEach((p) => {
    const arr = paymentsByInvoiceId.get(p.invoice_id) || [];
    arr.push(p);
    paymentsByInvoiceId.set(p.invoice_id, arr);
  });
  paymentsByInvoiceId.forEach((list, invId) => {
    paymentsByInvoiceId.set(invId, sortInvoicePaymentsChronological(list));
  });

  const propRows = resolvedPropRows || [];
  const tenantRows = resolvedTenantRows || [];
  const maintRows = (maintRes.data || []) as SupabaseMaintenanceRow[];
  const readingRows = (readingsRes.data || []) as SupabaseUtilityRow[];
  const invoiceRows = resolvedInvoiceRows || [];

  // Build House groups from savedHousesList first (supports 0-unit Houses cleanly)
  const housesMap = new Map<string, PropertyHouse>();
  savedHousesList.forEach((h) => {
    if (!h?.property_id) return;
    const totalFloors = Math.max(1, Math.round(h.total_floors || 1));
    housesMap.set(h.property_id, {
      ...h,
      total_floors: totalFloors,
      floors:
        h.floors && h.floors.length > 0
          ? h.floors
          : Array.from({ length: totalFloors }, (_, idx) => formatFloorLabel(idx)),
    });
  });

  // Map `properties` rows to Units and merge/link into Houses
  const unitToHouseId = new Map<string, string>();
  const rawPropById = new Map<string, SupabasePropertyRow>();

  const units: Unit[] = propRows.map((row) => {
    rawPropById.set(row.id, row);
    const uMeta = unitMetaMap[row.id];
    const derived = deriveHouseMeta(row);
    const targetHouseId = uMeta?.property_id || derived.houseId;
    const existingHouse = housesMap.get(targetHouseId);
    const { unit, house } = mapPropertyRowToUnitAndHouse(
      row,
      undefined,
      existingHouse,
      uMeta
    );
    unitToHouseId.set(row.id, house.property_id);
    housesMap.set(house.property_id, house);
    return unit;
  });

  const tenants: TenantRecord[] = tenantRows.map((t) => {
    const houseId = unitToHouseId.get(t.property_id) || t.property_id;
    return mapTenantRow(t, houseId, undefined, tenantMetaMap[t.id]);
  });

  const tenantById = new Map(tenants.map((t) => [t.id, t]));

  // Link active tenant to unit and update latest water readings
  const latestReadingByUnit = new Map<string, SupabaseUtilityRow>();
  readingRows.forEach((r) => {
    const prev = latestReadingByUnit.get(r.property_id);
    if (!prev || r.billing_month > prev.billing_month) {
      latestReadingByUnit.set(r.property_id, r);
    }
  });

  units.forEach((u) => {
    const activeT = tenants.find((t) => t.unit_id === u.unit_id && t.is_active);
    if (activeT) {
      u.current_tenant_id = activeT.id;
      u.status = 'OCCUPIED';
    } else {
      u.current_tenant_id = null;
      u.status = 'VACANT';
    }
    const latestR = latestReadingByUnit.get(u.unit_id);
    if (latestR) {
      u.last_water_reading_1 = toNum(latestR.water_curr_reading, u.last_water_reading_1);
      const latestMeta =
        utilityMetaMap[`${u.unit_id}::${fromSqlBillingMonth(latestR.billing_month)}`];
      if (latestMeta?.curr_reading_2 !== undefined) {
        u.last_water_reading_2 = toNum(latestMeta.curr_reading_2, u.last_water_reading_2);
      }
    }
  });

  const houseMaintenanceBills: HouseMaintenanceBill[] = maintRows.map((m) => {
    const houseId = unitToHouseId.get(m.property_id) || m.property_id;
    return mapMaintenanceRow(m, houseId);
  });

  const utilityReadings: UtilityReading[] = readingRows.map((r) => {
    const houseId = unitToHouseId.get(r.property_id) || r.property_id;
    const monthKey = fromSqlBillingMonth(r.billing_month);
    const uMeta = utilityMetaMap[`${r.property_id}::${monthKey}`];
    return mapUtilityRow(r, houseId, tenants, undefined, uMeta);
  });

  const invoices: InvoiceRecord[] = invoiceRows.map((inv) => {
    const invMeta = invoiceMetaMap[inv.id];
    const rawProp = rawPropById.get(inv.property_id);
    const derived = rawProp ? deriveHouseMeta(rawProp) : null;
    const houseId =
      invMeta?.property_id || unitToHouseId.get(inv.property_id) || derived?.houseId || inv.property_id;
    const houseObj = housesMap.get(houseId);
    const houseName =
      invMeta?.property_name ||
      houseObj?.property_name ||
      derived?.houseName ||
      rawProp?.name ||
      inv.property_id;
    const unitObj = units.find((u) => u.unit_id === inv.property_id);
    const tenantObj = tenantById.get(inv.tenant_id);
    const monthStr = fromSqlBillingMonth(inv.billing_month);
    const readingObj = utilityReadings.find(
      (r) => r.unit_id === inv.property_id && r.billing_month === monthStr
    );
    const houseMaint = houseMaintenanceBills.find(
      (m) => m.property_id === houseId && m.billing_month === monthStr
    );

    const occupiedCount = units.filter(
      (u) => u.property_id === houseId && u.status === 'OCCUPIED'
    ).length;
    const houseUnitCount =
      invMeta?.building_unit_count !== undefined
        ? toNum(invMeta.building_unit_count, occupiedCount)
        : occupiedCount;
    const isUnitOccupied = unitObj
      ? unitObj.status === 'OCCUPIED'
      : Boolean(tenantObj?.is_active);
    const effectiveDivisor = houseUnitCount > 0 ? houseUnitCount : occupiedCount;

    const status = normalizePaymentStatus(inv.payment_status);
    const isLocked = isInvoiceLockedStatus(status);

    const rentAmount =
      toNum(inv.rent_amount, 0) > 0
        ? toNum(inv.rent_amount, 0)
        : invMeta?.rent_amount !== undefined
          ? toNum(invMeta.rent_amount, 0)
          : tenantObj && tenantObj.lease_type !== 'Lease'
            ? toNum(tenantObj.monthly_rent, 0)
            : 0;

    const isUnpaidOpen =
      !isLocked &&
      status === 'Unpaid' &&
      !invMeta?.paid_at &&
      toNum(invMeta?.amount_paid, 0) === 0;
    const isOpenActiveInvoice =
      isUnpaidOpen &&
      monthStr >= getDefaultBillingMonthKey();

    const waterPrev1 =
      isUnpaidOpen && readingObj
        ? readingObj.prev_reading_1
        : invMeta?.water_prev_1 ?? readingObj?.prev_reading_1 ?? 0;
    const waterCurr1 =
      isUnpaidOpen && readingObj
        ? readingObj.curr_reading_1
        : invMeta?.water_curr_1 ?? readingObj?.curr_reading_1 ?? 0;
    const waterPrev2 =
      isUnpaidOpen && readingObj
        ? readingObj.prev_reading_2
        : invMeta?.water_prev_2 ?? readingObj?.prev_reading_2 ?? 0;
    const waterCurr2 =
      isUnpaidOpen && readingObj
        ? readingObj.curr_reading_2
        : invMeta?.water_curr_2 ?? readingObj?.curr_reading_2 ?? 0;
    const isInvRateCustom = Boolean(
      readingObj?.water_rate_custom ??
        invMeta?.water_rate_custom ??
        tenantObj?.water_rate_custom
    );
    const waterRate = normalizeWaterRate(
      isUnpaidOpen && readingObj
        ? readingObj.water_rate
        : invMeta?.water_rate ??
            readingObj?.water_rate ??
            tenantObj?.water_charge ??
            DEFAULT_WATER_RATE,
      isInvRateCustom,
      DEFAULT_WATER_RATE
    );
    const waterCalc = computeWaterConsumptionAndCost({
      prev1: waterPrev1,
      curr1: waterCurr1,
      prev2: waterPrev2,
      curr2: waterCurr2,
      hasMeter2: Boolean(unitObj?.water_rr_number2) || waterPrev2 > 0 || waterCurr2 > 0,
      waterRate,
      waterRateCustom: isInvRateCustom,
    });
    const waterNetUnits =
      isUnpaidOpen && readingObj
        ? readingObj.net_consumption
        : invMeta?.water_net_units ?? waterCalc.netLiters;

    const waterAmount =
      isUnpaidOpen && readingObj
        ? Math.round(waterNetUnits * waterRate)
        : toNum(inv.water_amount, 0) > 0 && waterNetUnits === 0
          ? toNum(inv.water_amount, 0)
          : Math.round(waterNetUnits * waterRate);

    const ebAmount =
      isUnpaidOpen && readingObj
        ? readingObj.eb_bill_amount
        : toNum(inv.eb_amount, 0) > 0
          ? toNum(inv.eb_amount, 0)
          : invMeta?.eb_amount !== undefined && toNum(invMeta.eb_amount, 0) > 0
            ? toNum(invMeta.eb_amount, 0)
            : readingObj?.eb_bill_amount ?? 0;

    const tenantCleaningFee =
      invMeta?.tenant_cleaning_fee ?? tenantObj?.monthly_maintenance_charge ?? 0;

    const shareCalc = calculateUnitBuildingShares({
      houseId,
      commonEbTotal: houseMaint?.common_eb_amount ?? 0,
      totalHouseMaintenance: houseMaint?.total_house_maintenance ?? 0,
      units,
      tenants,
      targetUnitId: inv.property_id,
    });

    const computedBldgShare = isUnitOccupied
      ? shareCalc.buildingMaintenanceShare
      : 0;
    const bldgShare =
      isOpenActiveInvoice || (isUnpaidOpen && Boolean(houseMaint))
        ? computedBldgShare
        : toNum(inv.maintenance_share, 0) > 0
          ? toNum(inv.maintenance_share, 0)
          : invMeta?.building_maintenance_share !== undefined
            ? toNum(invMeta.building_maintenance_share, 0)
            : computedBldgShare;

    const computedMotorShare = isUnitOccupied ? shareCalc.motorBillAmount : 0;
    const motorBillAmount = isOpenActiveInvoice
      ? computedMotorShare
      : invMeta?.motor_bill_amount !== undefined
        ? toNum(invMeta.motor_bill_amount, 0)
        : bldgShare > 0
          ? Math.min(bldgShare, computedMotorShare)
          : 0;

    const carriedForward = toNum(invMeta?.carried_forward_balance, 0);
    const computedAdditionalOthers = Math.max(0, bldgShare - motorBillAmount);
    const rawSavedOthers =
      invMeta?.others_amount !== undefined ? toNum(invMeta.others_amount, 0) : null;
    const othersAmount = isOpenActiveInvoice
      ? computedAdditionalOthers
      : rawSavedOthers !== null
        ? carriedForward > 0 &&
          rawSavedOthers === computedAdditionalOthers + carriedForward
          ? computedAdditionalOthers
          : rawSavedOthers
        : computedAdditionalOthers;

    const bldgItems =
      invMeta?.building_maintenance_items && invMeta.building_maintenance_items.length > 0
        ? invMeta.building_maintenance_items
        : houseMaint
          ? [
              {
                name: `Common Motor Electricity (${houseObj?.utility_provider || 'EB'})`,
                amount: houseMaint.common_eb_amount,
              },
              ...houseMaint.additional_charges.map((c) => ({
                name: c.charge_name,
                amount: c.charge_amount,
              })),
            ]
          : [];

    const ebPaidDate = invMeta?.eb_paid_date ?? null;
    const ebCollectionMode: EbCollectionMode = invMeta?.eb_collection_mode
      ? normalizeEbCollectionMode(invMeta.eb_collection_mode)
      : ebPaidDate && String(ebPaidDate).trim() !== ''
        ? 'Paid'
        : 'Unpaid';
    const ebPaidToOwner = false;

    const computedBillValue =
      rentAmount +
      tenantCleaningFee +
      bldgShare +
      waterAmount +
      ebAmount +
      carriedForward;

    const totalBillValue =
      isOpenActiveInvoice || (isUnpaidOpen && (Boolean(readingObj) || Boolean(houseMaint)))
        ? computedBillValue
        : invMeta?.total_bill_value !== undefined && toNum(invMeta.total_bill_value, 0) > 0
          ? toNum(invMeta.total_bill_value, 0)
          : computedBillValue;

    // Total Payable to Owner strictly = Rent + Water + Maintenance + Motor + Others + Last Month Balance (NEVER includes KEB)
    const computedPayable =
      rentAmount +
      tenantCleaningFee +
      motorBillAmount +
      othersAmount +
      waterAmount +
      carriedForward;

    const rawDbPayable =
      toNum(inv.total_payable, 0) > 0
        ? toNum(inv.total_payable, 0)
        : toNum(invMeta?.total_payable_to_owner, 0);

    const totalPayable =
      isOpenActiveInvoice || (isUnpaidOpen && (Boolean(readingObj) || Boolean(houseMaint)))
        ? computedPayable
        : !isLocked && rawDbPayable > 0 && ebAmount > 0 && rawDbPayable === computedPayable + ebAmount
          ? computedPayable
          : rawDbPayable > 0
            ? rawDbPayable
            : computedPayable;

    const invoicePayments = paymentsByInvoiceId.get(inv.id) || [];
    const historyPaidTotal =
      invoicePayments.length > 0
        ? Math.round(
            invoicePayments.reduce((sum, p) => sum + (Number(p.amount_paid) || 0), 0)
          )
        : null;
    const latestPayment =
      invoicePayments.length > 0
        ? invoicePayments[invoicePayments.length - 1]
        : null;

    const amountPaid =
      historyPaidTotal !== null
        ? historyPaidTotal
        : inv.amount_paid !== undefined && inv.amount_paid !== null
          ? toNum(inv.amount_paid, 0)
          : invMeta?.amount_paid !== undefined
            ? toNum(invMeta.amount_paid, 0)
            : status === 'Paid & Closed'
              ? totalPayable
              : 0;
    const balanceDue =
      status === 'Paid & Closed'
        ? 0
        : isOpenActiveInvoice || (isUnpaidOpen && (Boolean(readingObj) || Boolean(houseMaint)))
          ? Math.max(0, computedPayable - amountPaid)
          : Math.max(0, totalPayable - amountPaid);

    const resolvedPaidDate =
      latestPayment?.paid_date ||
      (inv.paid_date ? String(inv.paid_date).slice(0, 10) : null) ||
      invMeta?.paid_date ||
      invMeta?.paid_at ||
      null;
    const resolvedPaymentMode =
      latestPayment?.payment_mode ||
      (inv.payment_mode ? normalizePaymentMode(inv.payment_mode) : invMeta?.payment_mode ?? null);
    const resolvedPaymentNotes =
      latestPayment?.notes ||
      String(inv.payment_notes ?? invMeta?.payment_notes ?? '');
    const cycleSchedule = getBillingCycleSchedule(monthStr);

    const dynamicUnitName = unitObj
      ? getUnitDisplayName(unitObj, tenants)
      : invMeta?.unit_name || tenantObj?.full_name || derived?.unitName || inv.property_id;

    return {
      id: inv.id,
      invoice_number: inv.invoice_number || inv.id,
      property_id: houseId,
      property_name: houseName,
      unit_id: inv.property_id,
      tenant_id: inv.tenant_id,
      billing_month: monthStr,
      unit_name: dynamicUnitName,
      unit_type: unitObj?.unit_type || '2BHK',
      floor: unitObj?.floor || 'Ground Floor',
      tenant_name: tenantObj?.full_name || 'Tenant',
      whatsapp_phone: tenantObj?.whatsapp_phone || '',
      lease_type: tenantObj?.lease_type || 'Rental',
      rent_amount: rentAmount,
      tenant_cleaning_fee: tenantCleaningFee,
      building_maintenance_total:
        invMeta?.building_maintenance_total ?? houseMaint?.total_house_maintenance ?? 0,
      building_unit_count: houseUnitCount,
      building_maintenance_share: bldgShare,
      building_maintenance_items: bldgItems,
      eb_amount: ebAmount,
      eb_paid_to_owner: ebPaidToOwner,
      eb_collection_mode: ebCollectionMode,
      eb_paid_date: ebPaidDate,
      water_prev_1: waterPrev1,
      water_curr_1: waterCurr1,
      water_prev_2: waterPrev2,
      water_curr_2: waterCurr2,
      water_net_units: waterNetUnits,
      water_rate: waterRate,
      water_rate_custom: isInvRateCustom,
      water_amount: waterAmount,
      carried_forward_balance: carriedForward,
      total_bill_value: totalBillValue,
      total_payable_to_owner: totalPayable,
      amount_paid: amountPaid,
      balance_due: balanceDue,
      payment_status: status,
      payment_mode: resolvedPaymentMode,
      payment_notes: resolvedPaymentNotes,
      paid_date: resolvedPaidDate,
      payment_history: invoicePayments,
      is_locked: isLocked,
      keb_account_id: unitObj
        ? formatUnitEbDisplay(unitObj.eb_rr_number, unitObj.eb_account_number)
        : invMeta?.keb_account_id || '',
      water_reference:
        invMeta?.water_reference ||
        buildDefaultWaterReference({
          waterRr1: unitObj?.water_rr_number,
          waterRr2: unitObj?.water_rr_number2,
          prev1: waterPrev1,
          curr1: waterCurr1,
          prev2: waterPrev2,
          curr2: waterCurr2,
        }),
      motor_bill_amount: motorBillAmount,
      others_amount: othersAmount,
      due_date: cycleSchedule.dueDateIso,
      generated_at: invMeta?.generated_at || new Date().toISOString(),
      paid_at: resolvedPaidDate,
      closed_at: invMeta?.closed_at ?? (isLocked ? new Date().toISOString() : null),
    };
  });

  const settings: AppSettings = {
    merchant_name: settingsMap.get('merchant_name') || 'SRKP Enterprise Estate',
    owner_whatsapp_phone: settingsMap.get('owner_whatsapp_phone') || '+919845011223',
    master_admin_pin: settingsMap.get('master_admin_pin') || '',
    last_synced_at: new Date().toISOString(),
  };

  // Expenses
  const expenses: ExpenseRecord[] = [];
  if (Array.isArray(expensesRes.data)) {
    expensesRes.data.forEach((row: Record<string, unknown>) => {
      const propId = String(row.property_id || 'OTHER');
      const houseId = unitToHouseId.get(propId) || propId;
      const houseName = housesMap.get(houseId)?.property_name || 'General / Other';
      const expDate = String(row.expense_date || new Date().toISOString().slice(0, 10));
      expenses.push({
        id: String(row.id || ''),
        date: expDate,
        month: expDate.slice(0, 7),
        house_id: houseId,
        house_name: houseName,
        category: (String(row.category || 'Other') as ExpenseCategory) || 'Other',
        description: String(row.title || row.notes || ''),
        amount: toNum(row.amount, 0),
        created_by: String(row.notes || 'Owner'),
      });
    });
  }

  // Debt & Capital (use dedicated Supabase tables if provisioned, otherwise seamlessly read from settings JSON)
  const fallbackGoldLoans = parseJsonSetting<GoldLoanRecord[]>(
    settingsMap.get(SETTINGS_KEY_GOLD_LOANS),
    []
  );
  const fallbackChitFunds = parseJsonSetting<ChitFundRecord[]>(
    settingsMap.get(SETTINGS_KEY_CHIT_FUNDS),
    []
  );
  const fallbackFamilyCapital = parseJsonSetting<FamilyCapitalRecord[]>(
    settingsMap.get(SETTINGS_KEY_FAMILY_CAPITAL),
    []
  );
  const fallbackLeaseAllocations = parseJsonSetting<LeaseAllocationRecord[]>(
    settingsMap.get(SETTINGS_KEY_LEASE_ALLOCATIONS),
    []
  );

  const goldLoans: GoldLoanRecord[] =
    !goldLoansRes.error && Array.isArray(goldLoansRes.data)
      ? (goldLoansRes.data as Array<Record<string, unknown>>).map(mapGoldLoanRow)
      : isMissingTableError(goldLoansRes.error)
        ? fallbackGoldLoans.map((g) => mapGoldLoanRow(g as unknown as Record<string, unknown>))
        : fallbackGoldLoans;

  const chitFunds: ChitFundRecord[] =
    !chitFundsRes.error && Array.isArray(chitFundsRes.data)
      ? (chitFundsRes.data as Array<Record<string, unknown>>).map(mapChitFundRow)
      : isMissingTableError(chitFundsRes.error)
        ? fallbackChitFunds.map((c) => mapChitFundRow(c as unknown as Record<string, unknown>))
        : fallbackChitFunds;

  const familyCapital: FamilyCapitalRecord[] =
    !familyCapitalRes.error && Array.isArray(familyCapitalRes.data)
      ? (familyCapitalRes.data as Array<Record<string, unknown>>).map(mapFamilyCapitalRow)
      : isMissingTableError(familyCapitalRes.error)
        ? fallbackFamilyCapital.map((fc) =>
            mapFamilyCapitalRow(fc as unknown as Record<string, unknown>)
          )
        : fallbackFamilyCapital;

  const leaseAllocations: LeaseAllocationRecord[] =
    !leaseAllocationsRes.error && Array.isArray(leaseAllocationsRes.data)
      ? (leaseAllocationsRes.data as Array<Record<string, unknown>>).map(
          mapLeaseAllocationRow
        )
      : isMissingTableError(leaseAllocationsRes.error)
        ? fallbackLeaseAllocations.map((la) =>
            mapLeaseAllocationRow(la as unknown as Record<string, unknown>)
          )
        : fallbackLeaseAllocations;

  return {
    properties: Array.from(housesMap.values()),
    units,
    tenants,
    houseMaintenanceBills,
    utilityReadings,
    invoices,
    expenses,
    goldLoans,
    chitFunds,
    familyCapital,
    leaseAllocations,
    settings,
  };
}

export async function upsertHouseOnlyToSupabase(
  house: PropertyHouse
): Promise<PropertyHouse> {
  const existingHouses = await readJsonSettingFromSupabase<PropertyHouse[]>(
    SETTINGS_KEY_HOUSES,
    []
  );
  const totalFloors = Math.max(1, Math.round(house.total_floors || 1));
  const normalized: PropertyHouse = {
    ...house,
    total_floors: totalFloors,
    floors:
      house.floors && house.floors.length > 0
        ? house.floors
        : Array.from({ length: totalFloors }, (_, idx) => formatFloorLabel(idx)),
  };
  const nextHouses = [
    ...existingHouses.filter((h) => h.property_id !== normalized.property_id),
    normalized,
  ];
  await writeJsonSettingToSupabase(SETTINGS_KEY_HOUSES, nextHouses);
  return normalized;
}

export async function deleteHouseOnlyFromSupabase(houseId: string): Promise<void> {
  const existingHouses = await readJsonSettingFromSupabase<PropertyHouse[]>(
    SETTINGS_KEY_HOUSES,
    []
  );
  const nextHouses = existingHouses.filter((h) => h.property_id !== houseId);
  await writeJsonSettingToSupabase(SETTINGS_KEY_HOUSES, nextHouses);
}

export async function upsertPropertyToSupabase(
  unit: Unit,
  house?: PropertyHouse
): Promise<{ unit: Unit; house: PropertyHouse }> {
  const client = requireSupabaseClient();
  const houseName = house?.property_name || unit.property_id;
  const originalName = (unit.default_unit_name || unit.unit_name || 'Unit 1').trim();
  const baseRow: SupabasePropertyRow = {
    id: unit.unit_id,
    name: buildComposedPropertyName(houseName, originalName),
    address: unit.address || house?.address || '',
    floor: unit.floor || 'Ground Floor',
    eb_rr_number: unit.eb_rr_number || house?.common_eb_rr_number || '',
    water_rr_number: unit.water_rr_number || '',
    water_rr_number2: unit.water_rr_number2 || '',
    base_rent: 0,
    security_deposit: 0,
    status: unit.status === 'OCCUPIED' ? 'OCCUPIED' : 'VACANT',
  };

  const trimmedEbAcct = (unit.eb_account_number || '').trim();
  const extendedRow: SupabasePropertyRow = {
    ...baseRow,
    eb_account_number: trimmedEbAcct,
  };

  const baseSelectCols =
    'id, name, address, floor, eb_rr_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status';
  const extendedSelectCols =
    'id, name, address, floor, eb_rr_number, eb_account_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status';

  const firstRes = await client
    .from('properties')
    .upsert(extendedRow, { onConflict: 'id' })
    .select(extendedSelectCols)
    .single();

  let data = (firstRes.data || null) as SupabasePropertyRow | null;
  let error = firstRes.error;

  if (error && isMissingColumnError(error)) {
    const fallbackRes = await client
      .from('properties')
      .upsert(baseRow, { onConflict: 'id' })
      .select(baseSelectCols)
      .single();
    data = (fallbackRes.data || null) as SupabasePropertyRow | null;
    error = fallbackRes.error;
  }

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving property in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the saved property record.');
  }

  const unitMetaMap = await readJsonSettingFromSupabase<Record<string, UnitMetaEntry>>(
    SETTINGS_KEY_UNIT_META,
    {}
  );
  const savedUnitMeta: UnitMetaEntry = {
    property_id: unit.property_id,
    default_unit_name: originalName,
    unit_type: unit.unit_type || '2BHK',
    eb_account_number: trimmedEbAcct || undefined,
    last_water_reading_1: toNum(unit.last_water_reading_1, 0),
    last_water_reading_2: toNum(unit.last_water_reading_2, 0),
  };
  unitMetaMap[unit.unit_id] = savedUnitMeta;
  await writeJsonSettingToSupabase(SETTINGS_KEY_UNIT_META, unitMetaMap);

  return mapPropertyRowToUnitAndHouse(
    data,
    {
      ...unit,
      default_unit_name: originalName,
      unit_name: originalName,
      eb_account_number: trimmedEbAcct || undefined,
    },
    house,
    savedUnitMeta
  );
}

export async function deletePropertyFromSupabase(propertyRowId: string): Promise<string> {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from('properties')
    .delete()
    .eq('id', propertyRowId)
    .select('id');
  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed deleting property from Supabase.'));
  }

  const unitMetaMap = await readJsonSettingFromSupabase<Record<string, UnitMetaEntry>>(
    SETTINGS_KEY_UNIT_META,
    {}
  );
  if (unitMetaMap[propertyRowId]) {
    delete unitMetaMap[propertyRowId];
    await writeJsonSettingToSupabase(SETTINGS_KEY_UNIT_META, unitMetaMap);
  }

  return (data?.[0] as { id?: string } | undefined)?.id || propertyRowId;
}

export async function upsertTenantToSupabase(
  tenant: TenantRecord
): Promise<{ tenant: TenantRecord; unitStatus: 'OCCUPIED' | 'VACANT' }> {
  const client = requireSupabaseClient();
  const resolvedMode = resolveTenantCommonEbMode(tenant);
  const resolvedFixedAmount =
    resolvedMode === 'fixed'
      ? Math.max(0, Math.round(toNum(tenant.fixed_common_eb_amount, 0)))
      : 0;

  const baseRow: SupabaseTenantRow = {
    id: tenant.id,
    property_id: tenant.unit_id,
    full_name: tenant.full_name,
    phone_whatsapp: tenant.whatsapp_phone || '',
    email: tenant.email || '',
    lease_start_date: tenant.move_in_date,
    lease_end_date: tenant.lease_end_date || null,
    agreed_rent: toNum(tenant.monthly_rent, 0),
    deposit_paid: toNum(
      tenant.lease_type === 'Lease' ? tenant.lease_deposit : tenant.security_deposit,
      0
    ),
    water_charge: toNum(tenant.water_charge, 0.25),
    is_active: Boolean(tenant.is_active),
    move_out_date: tenant.move_out_date || null,
    deductions: tenant.deductions || [],
    final_refund_amount: toNum(tenant.final_refundable_amount, 0),
  };

  const extendedRow: SupabaseTenantRow = {
    ...baseRow,
    common_eb_mode: resolvedMode,
    fixed_common_eb_amount: resolvedFixedAmount,
  };

  const baseSelectCols =
    'id, property_id, full_name, phone_whatsapp, email, lease_start_date, lease_end_date, agreed_rent, deposit_paid, water_charge, is_active, move_out_date, deductions, final_refund_amount';
  const extendedSelectCols = `${baseSelectCols}, common_eb_mode, fixed_common_eb_amount`;

  const firstRes = await client
    .from('tenants')
    .upsert(extendedRow, { onConflict: 'id' })
    .select(extendedSelectCols)
    .single();

  let data = (firstRes.data || null) as SupabaseTenantRow | null;
  let error = firstRes.error;

  if (error && isMissingColumnError(error)) {
    const fallbackRes = await client
      .from('tenants')
      .upsert(baseRow, { onConflict: 'id' })
      .select(baseSelectCols)
      .single();
    data = (fallbackRes.data || null) as SupabaseTenantRow | null;
    error = fallbackRes.error;
  }

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving tenant in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the saved tenant record.');
  }

  // Persist tenure, lease_type, cleaning charge, common EB rules & initial readings in settings metadata
  const tenantMetaMap = await readJsonSettingFromSupabase<Record<string, TenantMetaEntry>>(
    SETTINGS_KEY_TENANT_META,
    {}
  );
  const normalizedWaterCharge = normalizeWaterRate(
    tenant.water_charge,
    Boolean(tenant.water_rate_custom),
    DEFAULT_WATER_RATE
  );
  const savedMeta: TenantMetaEntry = {
    tenure_months: toNum(tenant.tenure_months, 12),
    lease_type: tenant.lease_type,
    monthly_maintenance_charge: toNum(tenant.monthly_maintenance_charge, 0),
    common_eb_mode: resolvedMode,
    fixed_common_eb_amount: resolvedFixedAmount,
    water_charge_exact: normalizedWaterCharge,
    water_rate_custom: Boolean(tenant.water_rate_custom),
    initial_water_reading_1: toNum(tenant.initial_water_reading_1, 0),
    initial_water_reading_2: toNum(tenant.initial_water_reading_2, 0),
    agreement_url: tenant.agreement_url || '',
  };
  tenantMetaMap[tenant.id] = savedMeta;
  await writeJsonSettingToSupabase(SETTINGS_KEY_TENANT_META, tenantMetaMap);

  // Keep property occupancy status synced
  const targetStatus: 'OCCUPIED' | 'VACANT' = data.is_active ? 'OCCUPIED' : 'VACANT';
  const { data: propData, error: propErr } = await client
    .from('properties')
    .update({ status: targetStatus })
    .eq('id', tenant.unit_id)
    .select('id, status')
    .single();

  if (propErr) {
    throw new Error(
      formatErrorMessage(propErr, 'Saved tenant, but failed updating property status.')
    );
  }

  return {
    tenant: mapTenantRow(data as SupabaseTenantRow, tenant.property_id, tenant, savedMeta),
    unitStatus: propData?.status === 'OCCUPIED' ? 'OCCUPIED' : 'VACANT',
  };
}

export async function upsertMaintenanceBillToSupabase(
  bill: HouseMaintenanceBill,
  targetPropertyRowId: string,
  allHouseUnitIds?: string[]
): Promise<HouseMaintenanceBill> {
  const client = requireSupabaseClient();
  const sqlMonth = toSqlBillingMonth(bill.billing_month);
  const lookupIds =
    allHouseUnitIds && allHouseUnitIds.length > 0
      ? allHouseUnitIds
      : [targetPropertyRowId];

  // Enforce 1 bill per property per month
  const { data: existingList, error: checkErr } = await client
    .from('maintenance_bills')
    .select('id, property_id')
    .in('property_id', lookupIds)
    .eq('billing_month', sqlMonth)
    .limit(1);

  if (checkErr) {
    throw new Error(
      formatErrorMessage(checkErr, 'Failed checking existing maintenance bill.')
    );
  }

  const existing = existingList?.[0] as { id: string; property_id: string } | undefined;
  const resolvedPropertyId = existing?.property_id || targetPropertyRowId;

  const row: SupabaseMaintenanceRow = {
    id: existing?.id || bill.id,
    property_id: resolvedPropertyId,
    billing_month: sqlMonth,
    eb_amount: toNum(bill.common_eb_amount, 0),
    eb_receipt_url: bill.eb_receipt_url || '',
    additional_charges: bill.additional_charges || [],
    total_maintenance: toNum(bill.total_house_maintenance, 0),
  };

  const { data, error } = await client
    .from('maintenance_bills')
    .upsert(row, { onConflict: 'property_id,billing_month' })
    .select(
      'id, property_id, billing_month, eb_amount, eb_receipt_url, additional_charges, total_maintenance'
    )
    .single();

  if (error) {
    throw new Error(
      formatErrorMessage(
        error,
        'Failed saving maintenance bill (1 bill per property per month enforced).'
      )
    );
  }
  if (!data) {
    throw new Error('Supabase did not return the saved maintenance bill.');
  }

  return mapMaintenanceRow(data as SupabaseMaintenanceRow, bill.property_id);
}

export async function upsertUtilityReadingsToSupabase(
  readings: UtilityReading[],
  tenants: TenantRecord[]
): Promise<UtilityReading[]> {
  if (readings.length === 0) return [];
  const client = requireSupabaseClient();

  const unitIds = Array.from(new Set(readings.map((r) => r.unit_id)));

  // Look up existing DB primary keys by (property_id, billing_month) without relying on a unique constraint (avoids Postgres 42P10)
  const { data: existingRows, error: existingErr } = await client
    .from('utility_readings')
    .select('id, property_id, billing_month')
    .in('property_id', unitIds);

  if (existingErr) {
    throw new Error(
      formatErrorMessage(existingErr, 'Failed checking existing utility readings.')
    );
  }

  const existingIdMap = new Map<string, string>();
  (existingRows || []).forEach(
    (er: { id: string; property_id: string; billing_month: string }) => {
      existingIdMap.set(
        `${er.property_id}::${fromSqlBillingMonth(er.billing_month)}`,
        er.id
      );
    }
  );

  const selectCols =
    'id, tenant_id, property_id, billing_month, eb_prev_reading, eb_curr_reading, eb_bill_amount, eb_screenshot_url, water_prev_reading, water_curr_reading, water_net_units, water_calculated_amount, water_screenshot_url';

  const savedRows: SupabaseUtilityRow[] = [];

  for (const r of readings) {
    const activeTenant = tenants.find(
      (t) => t.unit_id === r.unit_id && t.is_active
    );
    const isRateCustom = Boolean(
      r.water_rate_custom ?? activeTenant?.water_rate_custom
    );
    const rate = normalizeWaterRate(
      r.water_rate ?? activeTenant?.water_charge,
      isRateCustom,
      DEFAULT_WATER_RATE
    );
    const netUnits =
      Math.max(0, toNum(r.curr_reading_1) - toNum(r.prev_reading_1)) +
      Math.max(0, toNum(r.curr_reading_2) - toNum(r.prev_reading_2));
    const calculatedWater = Math.round(netUnits * rate);
    const existingId = existingIdMap.get(`${r.unit_id}::${r.billing_month}`);

    // Build write payload STRICTLY omitting generated column `water_net_units`
    const buildCommonFields = (includeCalculatedAmount: boolean) => {
      const fields: Omit<SupabaseUtilityWritePayload, 'id'> = {
        tenant_id: r.tenant_id || activeTenant?.id || null,
        property_id: r.unit_id,
        billing_month: toSqlBillingMonth(r.billing_month),
        eb_prev_reading: 0,
        eb_curr_reading: 0,
        eb_bill_amount: toNum(r.eb_bill_amount, 0),
        eb_screenshot_url: r.eb_screenshot_url || '',
        water_prev_reading: toNum(r.prev_reading_1, 0),
        water_curr_reading: toNum(r.curr_reading_1, 0),
        water_screenshot_url: r.water_screenshot_url || '',
      };
      if (includeCalculatedAmount) {
        fields.water_calculated_amount = calculatedWater;
      }
      return fields;
    };

    let res;
    if (existingId) {
      res = await client
        .from('utility_readings')
        .update(buildCommonFields(true))
        .eq('id', existingId)
        .select(selectCols)
        .single();

      if (res.error && isGeneratedColumnError(res.error)) {
        res = await client
          .from('utility_readings')
          .update(buildCommonFields(false))
          .eq('id', existingId)
          .select(selectCols)
          .single();
      }
    } else {
      res = await client
        .from('utility_readings')
        .insert({ id: r.id, ...buildCommonFields(true) })
        .select(selectCols)
        .single();

      if (res.error && isGeneratedColumnError(res.error)) {
        res = await client
          .from('utility_readings')
          .insert({ id: r.id, ...buildCommonFields(false) })
          .select(selectCols)
          .single();
      }
    }

    if (res.error) {
      throw new Error(
        formatErrorMessage(res.error, 'Failed saving utility readings in Supabase.')
      );
    }
    if (!res.data) {
      throw new Error('Supabase did not return saved utility readings.');
    }

    const rowData = res.data as SupabaseUtilityRow;
    existingIdMap.set(
      `${rowData.property_id}::${fromSqlBillingMonth(rowData.billing_month)}`,
      rowData.id
    );
    savedRows.push(rowData);
  }

  // Persist dual water meter, rate, and BESCOM Bill/Due Date metadata in settings
  const utilityMetaMap = await readJsonSettingFromSupabase<Record<string, UtilityMetaEntry>>(
    SETTINGS_KEY_UTILITY_META,
    {}
  );
  readings.forEach((r) => {
    const activeTenant = tenants.find((t) => t.unit_id === r.unit_id && t.is_active);
    const isRateCustom = Boolean(
      r.water_rate_custom ?? activeTenant?.water_rate_custom
    );
    const rate = normalizeWaterRate(
      r.water_rate ?? activeTenant?.water_charge,
      isRateCustom,
      DEFAULT_WATER_RATE
    );
    const netUnits =
      Math.max(0, toNum(r.curr_reading_1) - toNum(r.prev_reading_1)) +
      Math.max(0, toNum(r.curr_reading_2) - toNum(r.prev_reading_2));
    utilityMetaMap[`${r.unit_id}::${r.billing_month}`] = {
      prev_reading_2: toNum(r.prev_reading_2, 0),
      curr_reading_2: toNum(r.curr_reading_2, 0),
      water_rate: rate,
      water_rate_custom: isRateCustom,
      water_bill_amount: Math.round(netUnits * rate),
      eb_paid_to_owner: false,
      eb_bill_date: r.eb_bill_date ?? null,
      eb_due_date: r.eb_due_date ?? null,
      eb_status: r.eb_status ? normalizeEbCollectionMode(r.eb_status) : undefined,
      eb_paid_date: r.eb_paid_date ?? null,
    };
  });
  await writeJsonSettingToSupabase(SETTINGS_KEY_UTILITY_META, utilityMetaMap);

  return savedRows.map((row) => {
    const monthStr = fromSqlBillingMonth(row.billing_month);
    const prev = readings.find(
      (r) => r.unit_id === row.property_id && r.billing_month === monthStr
    );
    const uMeta = utilityMetaMap[`${row.property_id}::${monthStr}`];
    return mapUtilityRow(
      row,
      prev?.property_id || row.property_id,
      tenants,
      prev,
      uMeta
    );
  });
}

function toInvoiceMetaEntry(invoice: InvoiceRecord): InvoiceMetaEntry {
  return {
    property_id: invoice.property_id,
    property_name: invoice.property_name,
    unit_name: invoice.unit_name,
    tenant_cleaning_fee: toNum(invoice.tenant_cleaning_fee, 0),
    building_maintenance_total: toNum(invoice.building_maintenance_total, 0),
    building_unit_count: toNum(invoice.building_unit_count, 0),
    building_maintenance_share: toNum(invoice.building_maintenance_share, 0),
    building_maintenance_items: invoice.building_maintenance_items || [],
    motor_bill_amount: toNum(invoice.motor_bill_amount, 0),
    others_amount: toNum(invoice.others_amount, 0),
    eb_amount: toNum(invoice.eb_amount, 0),
    eb_paid_to_owner: Boolean(invoice.eb_paid_to_owner),
    eb_collection_mode: invoice.eb_collection_mode,
    eb_paid_date: invoice.eb_paid_date ?? null,
    water_prev_1: toNum(invoice.water_prev_1, 0),
    water_curr_1: toNum(invoice.water_curr_1, 0),
    water_prev_2: toNum(invoice.water_prev_2, 0),
    water_curr_2: toNum(invoice.water_curr_2, 0),
    water_net_units: toNum(invoice.water_net_units, 0),
    water_rate: normalizeWaterRate(
      invoice.water_rate,
      Boolean(invoice.water_rate_custom),
      DEFAULT_WATER_RATE
    ),
    water_rate_custom: Boolean(invoice.water_rate_custom),
    water_amount: toNum(invoice.water_amount, 0),
    rent_amount: toNum(invoice.rent_amount, 0),
    carried_forward_balance: toNum(invoice.carried_forward_balance, 0),
    total_bill_value: toNum(invoice.total_bill_value, 0),
    total_payable_to_owner: toNum(invoice.total_payable_to_owner, 0),
    amount_paid: toNum(invoice.amount_paid, 0),
    balance_due: toNum(invoice.balance_due, 0),
    payment_mode: invoice.payment_mode ?? null,
    payment_notes: invoice.payment_notes || '',
    paid_date: invoice.paid_date ?? invoice.paid_at ?? null,
    keb_account_id: invoice.keb_account_id || '',
    water_reference: invoice.water_reference || '',
    generated_at: invoice.generated_at,
    paid_at: invoice.paid_at ?? null,
    closed_at: invoice.closed_at ?? null,
  };
}

function mergeInvoiceWithDbRow(
  baseInvoice: InvoiceRecord,
  dbRow: SupabaseInvoiceRow,
  paymentHistoryOverride?: InvoicePaymentRecord[]
): InvoiceRecord {
  const status = normalizePaymentStatus(dbRow.payment_status);
  const totalPayable =
    toNum(dbRow.total_payable, 0) > 0
      ? toNum(dbRow.total_payable, 0)
      : baseInvoice.total_payable_to_owner;
  const isLocked = isInvoiceLockedStatus(status);
  const paymentHistory = sortInvoicePaymentsChronological(
    paymentHistoryOverride ?? baseInvoice.payment_history
  );
  const historySum =
    paymentHistory.length > 0
      ? Math.round(
          paymentHistory.reduce((sum, p) => sum + (Number(p.amount_paid) || 0), 0)
        )
      : null;

  const amountPaid =
    historySum !== null
      ? historySum
      : dbRow.amount_paid !== undefined && dbRow.amount_paid !== null
        ? Math.min(toNum(dbRow.amount_paid, 0), totalPayable)
        : status === 'Paid & Closed'
          ? totalPayable
          : status === 'Unpaid'
            ? 0
            : Math.min(baseInvoice.amount_paid, totalPayable);
  const balanceDue =
    status === 'Paid & Closed' ? 0 : Math.max(0, totalPayable - amountPaid);

  const rentAmount =
    toNum(dbRow.rent_amount, 0) > 0 ? toNum(dbRow.rent_amount, 0) : baseInvoice.rent_amount;
  const ebAmount =
    toNum(dbRow.eb_amount, 0) > 0 ? toNum(dbRow.eb_amount, 0) : baseInvoice.eb_amount;
  const waterAmount =
    toNum(dbRow.water_amount, 0) > 0
      ? toNum(dbRow.water_amount, 0)
      : baseInvoice.water_amount;
  const bldgShare =
    toNum(dbRow.maintenance_share, 0) > 0
      ? toNum(dbRow.maintenance_share, 0)
      : baseInvoice.building_maintenance_share;

  const latestPayment =
    paymentHistory.length > 0 ? paymentHistory[paymentHistory.length - 1] : null;
  const resolvedPaidDate =
    latestPayment?.paid_date ||
    (dbRow.paid_date ? String(dbRow.paid_date).slice(0, 10) : null) ||
    baseInvoice.paid_date ||
    baseInvoice.paid_at ||
    null;
  const resolvedPaymentMode =
    latestPayment?.payment_mode ||
    (dbRow.payment_mode ? normalizePaymentMode(dbRow.payment_mode) : baseInvoice.payment_mode ?? null);
  const resolvedPaymentNotes =
    latestPayment?.notes ||
    (dbRow.payment_notes !== undefined && dbRow.payment_notes !== null
      ? String(dbRow.payment_notes)
      : baseInvoice.payment_notes || '');

  return {
    ...baseInvoice,
    id: dbRow.id,
    invoice_number: dbRow.invoice_number || dbRow.id,
    tenant_id: dbRow.tenant_id,
    unit_id: dbRow.property_id,
    billing_month: fromSqlBillingMonth(dbRow.billing_month),
    rent_amount: rentAmount,
    eb_amount: ebAmount,
    water_amount: waterAmount,
    building_maintenance_share: bldgShare,
    total_payable_to_owner: totalPayable,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: status,
    payment_mode: resolvedPaymentMode,
    payment_notes: resolvedPaymentNotes,
    paid_date: resolvedPaidDate,
    paid_at: resolvedPaidDate,
    payment_history: paymentHistory,
    due_date: getBillingCycleSchedule(fromSqlBillingMonth(dbRow.billing_month)).dueDateIso,
    is_locked: isLocked,
  };
}

export async function insertInvoiceToSupabase(
  invoice: InvoiceRecord
): Promise<InvoiceRecord> {
  const client = requireSupabaseClient();
  const sqlMonth = toSqlBillingMonth(invoice.billing_month);

  // Enforce duplicate check per tenant & month
  const { data: existing, error: checkErr } = await client
    .from('invoices')
    .select('id, invoice_number')
    .eq('tenant_id', invoice.tenant_id)
    .eq('billing_month', sqlMonth)
    .maybeSingle();

  if (checkErr) {
    throw new Error(
      formatErrorMessage(checkErr, 'Failed verifying duplicate invoice check.')
    );
  }

  if (existing) {
    throw new Error(
      `An invoice (${existing.invoice_number || existing.id}) already exists for ${invoice.tenant_name} in ${invoice.billing_month}. Duplicate bills per tenant/month are blocked.`
    );
  }

  const baseRow: SupabaseInvoiceRow = {
    id: invoice.id,
    invoice_number: invoice.invoice_number || invoice.id,
    tenant_id: invoice.tenant_id,
    property_id: invoice.unit_id,
    billing_month: sqlMonth,
    rent_amount: toNum(invoice.rent_amount, 0),
    eb_amount: toNum(invoice.eb_amount, 0),
    water_amount: toNum(invoice.water_amount, 0),
    maintenance_share: toNum(invoice.building_maintenance_share, 0),
    total_payable: toNum(invoice.total_payable_to_owner, 0),
    payment_status: invoice.payment_status,
  };

  const extendedRow: SupabaseInvoiceRow = {
    ...baseRow,
    amount_paid: toNum(invoice.amount_paid, 0),
    balance_due: toNum(invoice.balance_due, 0),
    paid_date: invoice.paid_date || invoice.paid_at || null,
    payment_mode: invoice.payment_mode || null,
    payment_notes: invoice.payment_notes || '',
  };

  const BASE_SELECT =
    'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status';
  const EXTENDED_SELECT = `${BASE_SELECT}, amount_paid, balance_due, paid_date, payment_mode, payment_notes`;

  let { data, error } = await client
    .from('invoices')
    .insert(extendedRow)
    .select(EXTENDED_SELECT)
    .single();

  if (error && isMissingColumnError(error)) {
    const fallback = await client
      .from('invoices')
      .insert(baseRow)
      .select(BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(
      formatErrorMessage(
        error,
        'Failed saving invoice to Supabase (check duplicate tenant & billing month).'
      )
    );
  }
  if (!data) {
    throw new Error('Supabase did not return the created invoice record.');
  }

  const merged = mergeInvoiceWithDbRow(invoice, data as SupabaseInvoiceRow);
  const invoiceMetaMap = await readJsonSettingFromSupabase<Record<string, InvoiceMetaEntry>>(
    SETTINGS_KEY_INVOICE_META,
    {}
  );
  invoiceMetaMap[merged.id] = toInvoiceMetaEntry(merged);
  await writeJsonSettingToSupabase(SETTINGS_KEY_INVOICE_META, invoiceMetaMap);

  return merged;
}

export async function upsertInvoiceToSupabase(
  invoice: InvoiceRecord
): Promise<InvoiceRecord> {
  const client = requireSupabaseClient();
  const baseRow: SupabaseInvoiceRow = {
    id: invoice.id,
    invoice_number: invoice.invoice_number || invoice.id,
    tenant_id: invoice.tenant_id,
    property_id: invoice.unit_id,
    billing_month: toSqlBillingMonth(invoice.billing_month),
    rent_amount: toNum(invoice.rent_amount, 0),
    eb_amount: toNum(invoice.eb_amount, 0),
    water_amount: toNum(invoice.water_amount, 0),
    maintenance_share: toNum(invoice.building_maintenance_share, 0),
    total_payable: toNum(invoice.total_payable_to_owner, 0),
    payment_status: invoice.payment_status,
  };

  const extendedRow: SupabaseInvoiceRow = {
    ...baseRow,
    amount_paid: toNum(invoice.amount_paid, 0),
    balance_due: toNum(invoice.balance_due, 0),
    paid_date: invoice.paid_date || invoice.paid_at || null,
    payment_mode: invoice.payment_mode || null,
    payment_notes: invoice.payment_notes || '',
  };

  const BASE_SELECT =
    'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status';
  const EXTENDED_SELECT = `${BASE_SELECT}, amount_paid, balance_due, paid_date, payment_mode, payment_notes`;

  let { data, error } = await client
    .from('invoices')
    .upsert(extendedRow, { onConflict: 'id' })
    .select(EXTENDED_SELECT)
    .single();

  if (error && isMissingColumnError(error)) {
    const fallback = await client
      .from('invoices')
      .upsert(baseRow, { onConflict: 'id' })
      .select(BASE_SELECT)
      .single();
    data = fallback.data as typeof data;
    error = fallback.error;
  }

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed updating invoice in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the updated invoice record.');
  }

  const merged = mergeInvoiceWithDbRow(invoice, data as SupabaseInvoiceRow);
  const invoiceMetaMap = await readJsonSettingFromSupabase<Record<string, InvoiceMetaEntry>>(
    SETTINGS_KEY_INVOICE_META,
    {}
  );
  invoiceMetaMap[merged.id] = toInvoiceMetaEntry(merged);
  await writeJsonSettingToSupabase(SETTINGS_KEY_INVOICE_META, invoiceMetaMap);

  return merged;
}

export interface InvoicePaymentEventInput {
  amount_paid: number;
  payment_mode: PaymentMode;
  paid_date: string;
  status: Exclude<PaymentStatus, 'Unpaid'>;
  notes: string;
  legacyBaseline?: {
    amount_paid: number;
    payment_mode: PaymentMode;
    paid_date: string;
    status: Exclude<PaymentStatus, 'Unpaid'>;
    notes: string;
  } | null;
}

export async function recordInvoicePaymentAndUpdateToSupabase(
  invoice: InvoiceRecord,
  paymentEvent?: InvoicePaymentEventInput | null
): Promise<InvoiceRecord> {
  const client = requireSupabaseClient();

  let chronologicalHistory: InvoicePaymentRecord[] = sortInvoicePaymentsChronological(
    invoice.payment_history
  );

  if (paymentEvent) {
    const { data: existingRows, error: existingErr } = await client
      .from('invoice_payments')
      .select('*')
      .eq('invoice_id', invoice.id)
      .order('paid_date', { ascending: true })
      .order('created_at', { ascending: true });

    const useFallbackTable = Boolean(existingErr && isMissingTableError(existingErr));
    if (existingErr && !useFallbackTable) {
      throw new Error(
        formatErrorMessage(existingErr, 'Failed reading existing invoice payment history.')
      );
    }

    if (!useFallbackTable) {
      const priorRows = ((existingRows || []) as Array<Record<string, unknown>>).map(
        mapInvoicePaymentRow
      );

      // Preserve any legacy pre-migration paid amount in invoice_payments without losing it
      if (
        priorRows.length === 0 &&
        paymentEvent.legacyBaseline &&
        paymentEvent.legacyBaseline.amount_paid > 0
      ) {
        const { error: legacyErr } = await client.from('invoice_payments').insert({
          invoice_id: invoice.id,
          amount_paid: Math.round(paymentEvent.legacyBaseline.amount_paid),
          payment_mode: paymentEvent.legacyBaseline.payment_mode,
          paid_date: paymentEvent.legacyBaseline.paid_date,
          status: paymentEvent.legacyBaseline.status,
          notes: paymentEvent.legacyBaseline.notes,
        });
        if (legacyErr) {
          throw new Error(
            formatErrorMessage(legacyErr, 'Failed recording baseline invoice payment.')
          );
        }
      }

      // Append-only INSERT for this payment event (never overwrite existing rows)
      const { error: insertPayErr } = await client.from('invoice_payments').insert({
        invoice_id: invoice.id,
        amount_paid: Math.max(0, Math.round(paymentEvent.amount_paid)),
        payment_mode: paymentEvent.payment_mode,
        paid_date: paymentEvent.paid_date,
        status: paymentEvent.status,
        notes: paymentEvent.notes || '',
      });

      if (insertPayErr) {
        throw new Error(
          formatErrorMessage(insertPayErr, 'Failed recording invoice payment in Supabase.')
        );
      }

      const { data: refreshedRows, error: refreshErr } = await client
        .from('invoice_payments')
        .select('*')
        .eq('invoice_id', invoice.id)
        .order('paid_date', { ascending: true })
        .order('created_at', { ascending: true });

      if (refreshErr) {
        throw new Error(
          formatErrorMessage(refreshErr, 'Failed reloading invoice payment history.')
        );
      }

      chronologicalHistory = sortInvoicePaymentsChronological(
        ((refreshedRows || []) as Array<Record<string, unknown>>).map(
          mapInvoicePaymentRow
        )
      );
    } else {
      const existingAll = await readJsonSettingFromSupabase<InvoicePaymentRecord[]>(
        SETTINGS_KEY_INVOICE_PAYMENTS,
        []
      );
      const priorForInv = existingAll.filter((p) => p.invoice_id === invoice.id);
      const nextAll = [...existingAll];

      if (
        priorForInv.length === 0 &&
        paymentEvent.legacyBaseline &&
        paymentEvent.legacyBaseline.amount_paid > 0
      ) {
        nextAll.push({
          id: `PAY-${Date.now()}-BASE`,
          invoice_id: invoice.id,
          amount_paid: Math.round(paymentEvent.legacyBaseline.amount_paid),
          payment_mode: paymentEvent.legacyBaseline.payment_mode,
          paid_date: paymentEvent.legacyBaseline.paid_date,
          status: paymentEvent.legacyBaseline.status,
          notes: paymentEvent.legacyBaseline.notes,
          created_at: new Date().toISOString(),
        });
      }

      nextAll.push({
        id: `PAY-${Date.now()}-${Math.random().toString(36).slice(2, 7).toUpperCase()}`,
        invoice_id: invoice.id,
        amount_paid: Math.max(0, Math.round(paymentEvent.amount_paid)),
        payment_mode: paymentEvent.payment_mode,
        paid_date: paymentEvent.paid_date,
        status: paymentEvent.status,
        notes: paymentEvent.notes || '',
        created_at: new Date().toISOString(),
      });

      await writeJsonSettingToSupabase(SETTINGS_KEY_INVOICE_PAYMENTS, nextAll);
      chronologicalHistory = sortInvoicePaymentsChronological(
        nextAll.filter((p) => p.invoice_id === invoice.id)
      );
    }
  }

  const cumulativePaid =
    chronologicalHistory.length > 0
      ? Math.round(
          chronologicalHistory.reduce((sum, p) => sum + (Number(p.amount_paid) || 0), 0)
        )
      : Math.max(0, Math.round(invoice.amount_paid || 0));
  const latestPayment =
    chronologicalHistory.length > 0
      ? chronologicalHistory[chronologicalHistory.length - 1]
      : null;
  const nextBalanceDue =
    invoice.payment_status === 'Paid & Closed'
      ? 0
      : Math.max(0, Math.round(invoice.total_payable_to_owner - cumulativePaid));

  const enrichedInvoice: InvoiceRecord = {
    ...invoice,
    amount_paid: cumulativePaid,
    balance_due: nextBalanceDue,
    paid_date: latestPayment?.paid_date || invoice.paid_date || invoice.paid_at || null,
    paid_at: latestPayment?.paid_date || invoice.paid_at || null,
    payment_mode: latestPayment?.payment_mode || invoice.payment_mode || null,
    payment_notes: latestPayment?.notes ?? invoice.payment_notes ?? '',
    payment_history: chronologicalHistory,
  };

  const savedParent = await upsertInvoiceToSupabase(enrichedInvoice);
  return {
    ...savedParent,
    payment_history: chronologicalHistory,
    payment_mode: enrichedInvoice.payment_mode,
    payment_notes: enrichedInvoice.payment_notes,
    paid_date: enrichedInvoice.paid_date,
    paid_at: enrichedInvoice.paid_at,
  };
}

export async function saveAppSettingsToSupabase(
  settings: AppSettings
): Promise<AppSettings> {
  const client = requireSupabaseClient();
  const rows = [
    { key: 'merchant_name', value: settings.merchant_name || 'SRKP Enterprise Estate' },
    {
      key: 'owner_whatsapp_phone',
      value: settings.owner_whatsapp_phone || '+919845011223',
    },
  ];
  if (settings.master_admin_pin) {
    rows.push({
      key: 'master_admin_pin',
      value: settings.master_admin_pin.trim().toUpperCase(),
    });
  }

  const { data, error } = await client
    .from('settings')
    .upsert(rows, { onConflict: 'key' })
    .select('key, value');

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving settings to Supabase.'));
  }

  const map = new Map<string, string>();
  (data || []).forEach((r: { key: string; value: string }) => {
    map.set(r.key, String(r.value || ''));
  });

  return {
    ...settings,
    merchant_name: map.get('merchant_name') || settings.merchant_name,
    owner_whatsapp_phone:
      map.get('owner_whatsapp_phone') || settings.owner_whatsapp_phone,
    master_admin_pin:
      map.get('master_admin_pin') || settings.master_admin_pin,
    last_synced_at: new Date().toISOString(),
  };
}

export async function upsertExpensesToSupabase(
  records: ExpenseRecord[],
  units: Unit[],
  properties: PropertyHouse[] = []
): Promise<ExpenseRecord[]> {
  if (records.length === 0) return [];
  const client = requireSupabaseClient();
  const rows = records.map((exp) => {
    const unitForHouse = units.find((u) => u.property_id === exp.house_id);
    return {
      id: exp.id,
      property_id: unitForHouse ? unitForHouse.unit_id : exp.house_id,
      expense_date: exp.date,
      category: exp.category,
      title: exp.description,
      amount: toNum(exp.amount, 0),
      notes: exp.created_by || 'Owner',
    };
  });

  const { data, error } = await client
    .from('expenses')
    .upsert(rows, { onConflict: 'id' })
    .select('id, property_id, expense_date, category, title, amount, notes');

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving expenses to Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return saved expense records.');
  }

  return (data as Array<Record<string, unknown>>).map((row) => {
    const propId = String(row.property_id || 'OTHER');
    const unitMatch = units.find((u) => u.unit_id === propId);
    const houseId = unitMatch ? unitMatch.property_id : propId;
    const houseName =
      properties.find((p) => p.property_id === houseId)?.property_name ||
      records.find((r) => r.house_id === houseId)?.house_name ||
      'General / Other';
    const expDate = String(
      row.expense_date || new Date().toISOString().slice(0, 10)
    );
    return {
      id: String(row.id || ''),
      date: expDate,
      month: expDate.slice(0, 7),
      house_id: houseId,
      house_name: houseName,
      category: (String(row.category || 'Other') as ExpenseCategory) || 'Other',
      description: String(row.title || row.notes || ''),
      amount: toNum(row.amount, 0),
      created_by: String(row.notes || 'Owner'),
    };
  });
}

export async function deleteExpenseFromSupabase(expenseId: string): Promise<string> {
  const client = requireSupabaseClient();
  const { data, error } = await client
    .from('expenses')
    .delete()
    .eq('id', expenseId)
    .select('id');
  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed deleting expense from Supabase.'));
  }
  return (data?.[0] as { id?: string } | undefined)?.id || expenseId;
}

// =========================================================================
// Debt & Capital Persistence (Dedicated tables with seamless settings fallback)
// =========================================================================

export async function upsertGoldLoanToSupabase(
  loan: GoldLoanRecord
): Promise<GoldLoanRecord> {
  const client = requireSupabaseClient();
  const normalized = mapGoldLoanRow({
    ...loan,
    updated_at: new Date().toISOString(),
  } as unknown as Record<string, unknown>);

  const { data, error } = await client
    .from('gold_loans')
    .upsert(normalized, { onConflict: 'id' })
    .select('*')
    .single();

  if (!error && data) {
    return mapGoldLoanRow(data as Record<string, unknown>);
  }

  if (error && !isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed saving gold loan to Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<GoldLoanRecord[]>(
    SETTINGS_KEY_GOLD_LOANS,
    []
  );
  const next = [
    normalized,
    ...existing.filter((item) => item.id !== normalized.id),
  ];
  await writeJsonSettingToSupabase(SETTINGS_KEY_GOLD_LOANS, next);
  return normalized;
}

export async function deleteGoldLoanFromSupabase(loanId: string): Promise<string> {
  const client = requireSupabaseClient();
  const { error } = await client.from('gold_loans').delete().eq('id', loanId);

  if (!error) return loanId;
  if (!isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed deleting gold loan from Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<GoldLoanRecord[]>(
    SETTINGS_KEY_GOLD_LOANS,
    []
  );
  await writeJsonSettingToSupabase(
    SETTINGS_KEY_GOLD_LOANS,
    existing.filter((item) => item.id !== loanId)
  );
  return loanId;
}

export async function upsertChitFundToSupabase(
  chit: ChitFundRecord
): Promise<ChitFundRecord> {
  const client = requireSupabaseClient();
  const normalized = mapChitFundRow({
    ...chit,
    updated_at: new Date().toISOString(),
  } as unknown as Record<string, unknown>);

  const { data, error } = await client
    .from('chit_funds')
    .upsert(normalized, { onConflict: 'id' })
    .select('*')
    .single();

  if (!error && data) {
    return mapChitFundRow(data as Record<string, unknown>);
  }

  if (error && !isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed saving chit fund to Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<ChitFundRecord[]>(
    SETTINGS_KEY_CHIT_FUNDS,
    []
  );
  const next = [
    normalized,
    ...existing.filter((item) => item.id !== normalized.id),
  ];
  await writeJsonSettingToSupabase(SETTINGS_KEY_CHIT_FUNDS, next);
  return normalized;
}

export async function deleteChitFundFromSupabase(chitId: string): Promise<string> {
  const client = requireSupabaseClient();
  const { error } = await client.from('chit_funds').delete().eq('id', chitId);

  if (!error) return chitId;
  if (!isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed deleting chit fund from Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<ChitFundRecord[]>(
    SETTINGS_KEY_CHIT_FUNDS,
    []
  );
  await writeJsonSettingToSupabase(
    SETTINGS_KEY_CHIT_FUNDS,
    existing.filter((item) => item.id !== chitId)
  );
  return chitId;
}

export async function upsertFamilyCapitalToSupabase(
  record: FamilyCapitalRecord
): Promise<FamilyCapitalRecord> {
  const client = requireSupabaseClient();
  const normalized = mapFamilyCapitalRow({
    ...record,
    updated_at: new Date().toISOString(),
  } as unknown as Record<string, unknown>);

  const { data, error } = await client
    .from('family_capital')
    .upsert(normalized, { onConflict: 'id' })
    .select('*')
    .single();

  if (!error && data) {
    return mapFamilyCapitalRow(data as Record<string, unknown>);
  }

  if (error && !isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed saving family capital to Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<FamilyCapitalRecord[]>(
    SETTINGS_KEY_FAMILY_CAPITAL,
    []
  );
  const next = [
    normalized,
    ...existing.filter((item) => item.id !== normalized.id),
  ];
  await writeJsonSettingToSupabase(SETTINGS_KEY_FAMILY_CAPITAL, next);
  return normalized;
}

export async function deleteFamilyCapitalFromSupabase(itemId: string): Promise<string> {
  const client = requireSupabaseClient();
  const { error } = await client.from('family_capital').delete().eq('id', itemId);

  if (!error) return itemId;
  if (!isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed deleting family capital from Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<FamilyCapitalRecord[]>(
    SETTINGS_KEY_FAMILY_CAPITAL,
    []
  );
  await writeJsonSettingToSupabase(
    SETTINGS_KEY_FAMILY_CAPITAL,
    existing.filter((item) => item.id !== itemId)
  );
  return itemId;
}

export async function upsertLeaseAllocationToSupabase(
  allocation: LeaseAllocationRecord
): Promise<LeaseAllocationRecord> {
  const client = requireSupabaseClient();
  const normalized = mapLeaseAllocationRow({
    ...allocation,
    updated_at: new Date().toISOString(),
  } as unknown as Record<string, unknown>);

  const { data, error } = await client
    .from('lease_allocations')
    .upsert(normalized, { onConflict: 'tenant_id' })
    .select('*')
    .single();

  if (!error && data) {
    return mapLeaseAllocationRow(data as Record<string, unknown>);
  }

  if (error && !isMissingTableError(error)) {
    throw new Error(formatErrorMessage(error, 'Failed saving lease purpose allocation to Supabase.'));
  }

  const existing = await readJsonSettingFromSupabase<LeaseAllocationRecord[]>(
    SETTINGS_KEY_LEASE_ALLOCATIONS,
    []
  );
  const next = [
    normalized,
    ...existing.filter((item) => item.tenant_id !== normalized.tenant_id),
  ];
  await writeJsonSettingToSupabase(SETTINGS_KEY_LEASE_ALLOCATIONS, next);
  return normalized;
}
