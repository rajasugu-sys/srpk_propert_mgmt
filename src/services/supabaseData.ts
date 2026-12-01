import { requireSupabaseClient } from '../lib/supabase';
import {
  AdditionalChargeItem,
  AppSettings,
  DeductionRow,
  EstateDataset,
  ExpenseCategory,
  ExpenseRecord,
  HouseMaintenanceBill,
  InvoiceRecord,
  PaymentStatus,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityProvider,
  UtilityReading,
} from '../types/estate';
import {
  buildDefaultWaterReference,
  calculateLeaseEndDate,
  fromSqlBillingMonth,
  getFloorSortRank,
  isInvoiceLockedStatus,
  toSqlBillingMonth,
} from '../utils/billingEngine';
import { formatErrorMessage } from '../utils/errorFormat';

export interface SupabasePropertyRow {
  id: string;
  name: string;
  address: string;
  floor: string;
  eb_rr_number: string;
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
  water_net_units: number;
  water_calculated_amount: number;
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
  payment_status: string;
}

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function normalizePaymentStatus(raw: unknown): PaymentStatus {
  const s = String(raw || '').trim();
  if (s === 'Paid & Closed' || s.toUpperCase() === 'PAID') return 'Paid & Closed';
  if (s === 'Partially Paid & Closed') return 'Partially Paid & Closed';
  if (s === 'Partially Paid') return 'Partially Paid';
  return 'Unpaid';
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

export function mapPropertyRowToUnitAndHouse(
  row: SupabasePropertyRow,
  existingUnit?: Unit,
  existingHouse?: PropertyHouse
): { unit: Unit; house: PropertyHouse } {
  const meta = deriveHouseMeta(row);
  const rank = getFloorSortRank(row.floor || 'Ground Floor') + 1;

  const house: PropertyHouse = {
    property_id: meta.houseId,
    property_name: meta.houseName,
    address: row.address || existingHouse?.address || '',
    total_floors: Math.max(existingHouse?.total_floors || 1, rank),
    common_eb_rr_number: existingHouse?.common_eb_rr_number || row.eb_rr_number || '',
    utility_provider: existingHouse?.utility_provider || meta.provider,
  };

  const unit: Unit = {
    unit_id: row.id,
    property_id: meta.houseId,
    unit_name: meta.unitName,
    unit_type: inferUnitType(meta.unitName, existingUnit?.unit_type || '2BHK'),
    floor: row.floor || 'Ground Floor',
    eb_rr_number: row.eb_rr_number || '',
    water_rr_number: row.water_rr_number || '',
    water_rr_number2: row.water_rr_number2 || undefined,
    base_rent: toNum(row.base_rent, 0),
    security_deposit: toNum(row.security_deposit, 0),
    address: row.address || '',
    status: row.status === 'OCCUPIED' ? 'OCCUPIED' : 'VACANT',
    current_tenant_id:
      row.status === 'OCCUPIED' ? existingUnit?.current_tenant_id ?? null : null,
    last_water_reading_1: existingUnit?.last_water_reading_1 ?? 0,
    last_water_reading_2: existingUnit?.last_water_reading_2 ?? 0,
  };

  return { unit, house };
}

export function mapTenantRow(
  t: SupabaseTenantRow,
  houseId: string,
  prevTenant?: TenantRecord
): TenantRecord {
  const start = t.lease_start_date || new Date().toISOString().slice(0, 10);
  const end = t.lease_end_date || calculateLeaseEndDate(start, prevTenant?.tenure_months || 11);
  const deductions = Array.isArray(t.deductions) ? t.deductions : [];
  const isLease =
    prevTenant?.lease_type === 'Lease' ||
    (toNum(t.agreed_rent, 0) === 0 && toNum(t.deposit_paid, 0) > 250000);

  return {
    id: t.id,
    property_id: houseId,
    unit_id: t.property_id,
    full_name: t.full_name,
    whatsapp_phone: t.phone_whatsapp || '',
    email: t.email || '',
    move_in_date: start,
    tenure_months: prevTenant?.tenure_months || 11,
    lease_end_date: end,
    move_out_date: t.move_out_date || null,
    lease_type: isLease ? 'Lease' : 'Rental',
    monthly_rent: toNum(t.agreed_rent, 0),
    security_deposit: isLease ? 0 : toNum(t.deposit_paid, 0),
    lease_deposit: isLease ? toNum(t.deposit_paid, 0) : 0,
    monthly_maintenance_charge: prevTenant?.monthly_maintenance_charge ?? 0,
    water_charge: toNum(t.water_charge, 45),
    initial_water_reading_1: prevTenant?.initial_water_reading_1 ?? 0,
    initial_water_reading_2: prevTenant?.initial_water_reading_2 ?? 0,
    is_active: Boolean(t.is_active),
    agreement_file: prevTenant?.agreement_file ?? null,
    agreement_url: prevTenant?.agreement_url || '',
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
  prevReading?: UtilityReading
): UtilityReading {
  const tenant = r.tenant_id ? tenants.find((t) => t.id === r.tenant_id) : undefined;
  const netUnits = toNum(
    r.water_net_units,
    Math.max(0, toNum(r.water_curr_reading) - toNum(r.water_prev_reading))
  );
  const waterRate =
    tenant?.water_charge ??
    prevReading?.water_rate ??
    (netUnits > 0 ? Math.round(toNum(r.water_calculated_amount) / netUnits) : 45);

  return {
    id: r.id,
    property_id: houseId,
    unit_id: r.property_id,
    tenant_id: r.tenant_id || null,
    billing_month: fromSqlBillingMonth(r.billing_month),
    eb_prev_reading: toNum(r.eb_prev_reading, 0),
    eb_curr_reading: toNum(r.eb_curr_reading, 0),
    eb_bill_amount: toNum(r.eb_bill_amount, 0),
    eb_screenshot_url: r.eb_screenshot_url || '',
    eb_paid_to_owner: prevReading?.eb_paid_to_owner ?? true,
    prev_reading_1: toNum(r.water_prev_reading, 0),
    curr_reading_1: toNum(r.water_curr_reading, 0),
    prev_reading_2: prevReading?.prev_reading_2 ?? 0,
    curr_reading_2: prevReading?.curr_reading_2 ?? 0,
    net_consumption: netUnits,
    water_rate: waterRate,
    water_bill_amount: toNum(
      r.water_calculated_amount,
      Math.round(netUnits * waterRate)
    ),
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

  const [
    propsRes,
    tenantsRes,
    maintRes,
    readingsRes,
    invoicesRes,
    settingsRes,
    expensesRes,
  ] = await Promise.all([
    client
      .from('properties')
      .select(
        'id, name, address, floor, eb_rr_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status'
      )
      .order('name', { ascending: true }),
    client
      .from('tenants')
      .select(
        'id, property_id, full_name, phone_whatsapp, email, lease_start_date, lease_end_date, agreed_rent, deposit_paid, water_charge, is_active, move_out_date, deductions, final_refund_amount'
      )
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
      .select(
        'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status'
      )
      .order('billing_month', { ascending: false }),
    client.from('settings').select('key, value'),
    client
      .from('expenses')
      .select('id, property_id, expense_date, category, title, amount, notes')
      .order('expense_date', { ascending: false }),
  ]);

  if (propsRes.error) {
    throw new Error(formatErrorMessage(propsRes.error, 'Failed loading properties.'));
  }
  if (tenantsRes.error) {
    throw new Error(formatErrorMessage(tenantsRes.error, 'Failed loading tenants.'));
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
  if (invoicesRes.error) {
    throw new Error(formatErrorMessage(invoicesRes.error, 'Failed loading invoices.'));
  }
  if (settingsRes.error) {
    throw new Error(formatErrorMessage(settingsRes.error, 'Failed loading settings.'));
  }
  if (expensesRes.error) {
    throw new Error(formatErrorMessage(expensesRes.error, 'Failed loading expenses.'));
  }

  const propRows = (propsRes.data || []) as SupabasePropertyRow[];
  const tenantRows = (tenantsRes.data || []) as SupabaseTenantRow[];
  const maintRows = (maintRes.data || []) as SupabaseMaintenanceRow[];
  const readingRows = (readingsRes.data || []) as SupabaseUtilityRow[];
  const invoiceRows = (invoicesRes.data || []) as SupabaseInvoiceRow[];

  // Build House groups and Units mapped 1:1 with `properties` table rows
  const housesMap = new Map<string, PropertyHouse>();
  const unitToHouseId = new Map<string, string>();
  const rawPropById = new Map<string, SupabasePropertyRow>();

  const units: Unit[] = propRows.map((row) => {
    rawPropById.set(row.id, row);
    const existingMeta = deriveHouseMeta(row);
    const existingHouse = housesMap.get(existingMeta.houseId);
    const { unit, house } = mapPropertyRowToUnitAndHouse(row, undefined, existingHouse);
    unitToHouseId.set(row.id, house.property_id);
    housesMap.set(house.property_id, house);
    return unit;
  });

  const tenants: TenantRecord[] = tenantRows.map((t) => {
    const houseId = unitToHouseId.get(t.property_id) || t.property_id;
    return mapTenantRow(t, houseId);
  });

  const tenantById = new Map(tenants.map((t) => [t.id, t]));

  // Link active tenant to unit and update latest water reading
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
    }
    const latestR = latestReadingByUnit.get(u.unit_id);
    if (latestR) {
      u.last_water_reading_1 = toNum(latestR.water_curr_reading, 0);
    }
  });

  const houseMaintenanceBills: HouseMaintenanceBill[] = maintRows.map((m) => {
    const houseId = unitToHouseId.get(m.property_id) || m.property_id;
    return mapMaintenanceRow(m, houseId);
  });

  const utilityReadings: UtilityReading[] = readingRows.map((r) => {
    const houseId = unitToHouseId.get(r.property_id) || r.property_id;
    return mapUtilityRow(r, houseId, tenants);
  });

  const invoices: InvoiceRecord[] = invoiceRows.map((inv) => {
    const rawProp = rawPropById.get(inv.property_id);
    const meta = rawProp ? deriveHouseMeta(rawProp) : null;
    const houseId = meta?.houseId || inv.property_id;
    const houseName = meta?.houseName || rawProp?.name || inv.property_id;
    const unitObj = units.find((u) => u.unit_id === inv.property_id);
    const tenantObj = tenantById.get(inv.tenant_id);
    const monthStr = fromSqlBillingMonth(inv.billing_month);
    const readingObj = utilityReadings.find(
      (r) => r.unit_id === inv.property_id && r.billing_month === monthStr
    );
    const houseMaint = houseMaintenanceBills.find(
      (m) => m.property_id === houseId && m.billing_month === monthStr
    );
    const houseUnitCount = Math.max(
      1,
      units.filter((u) => u.property_id === houseId).length
    );
    const status = normalizePaymentStatus(inv.payment_status);
    const totalPayable = toNum(inv.total_payable, 0);
    const isLocked = isInvoiceLockedStatus(status);
    const amountPaid = status === 'Paid & Closed' ? totalPayable : 0;
    const balanceDue = Math.max(0, totalPayable - amountPaid);
    const ebPaidToOwner = status === 'Paid & Closed';

    return {
      id: inv.id,
      invoice_number: inv.invoice_number || inv.id,
      property_id: houseId,
      property_name: houseName,
      unit_id: inv.property_id,
      tenant_id: inv.tenant_id,
      billing_month: monthStr,
      unit_name: unitObj?.unit_name || meta?.unitName || inv.property_id,
      unit_type: unitObj?.unit_type || '2BHK',
      floor: unitObj?.floor || 'Ground Floor',
      tenant_name: tenantObj?.full_name || 'Tenant',
      whatsapp_phone: tenantObj?.whatsapp_phone || '',
      lease_type: tenantObj?.lease_type || 'Rental',
      rent_amount: toNum(inv.rent_amount, 0),
      tenant_cleaning_fee: tenantObj?.monthly_maintenance_charge ?? 0,
      building_maintenance_total: houseMaint?.total_house_maintenance ?? 0,
      building_unit_count: houseUnitCount,
      building_maintenance_share: toNum(inv.maintenance_share, 0),
      building_maintenance_items: [],
      eb_amount: toNum(inv.eb_amount, 0),
      eb_paid_to_owner: ebPaidToOwner,
      eb_collection_mode: ebPaidToOwner ? 'Paid to Owner' : 'Unpaid',
      eb_paid_date: null,
      water_prev_1: readingObj?.prev_reading_1 ?? 0,
      water_curr_1: readingObj?.curr_reading_1 ?? 0,
      water_prev_2: 0,
      water_curr_2: 0,
      water_net_units: readingObj?.net_consumption ?? 0,
      water_rate: tenantObj?.water_charge ?? readingObj?.water_rate ?? 45,
      water_amount: toNum(inv.water_amount, 0),
      carried_forward_balance: 0,
      total_bill_value:
        toNum(inv.rent_amount, 0) +
        toNum(inv.eb_amount, 0) +
        toNum(inv.water_amount, 0) +
        toNum(inv.maintenance_share, 0),
      total_payable_to_owner: totalPayable,
      amount_paid: amountPaid,
      balance_due: balanceDue,
      payment_status: status,
      is_locked: isLocked,
      keb_account_id: unitObj?.eb_rr_number || '',
      water_reference: buildDefaultWaterReference({
        waterRr1: unitObj?.water_rr_number,
        prev1: readingObj?.prev_reading_1 ?? 0,
        curr1: readingObj?.curr_reading_1 ?? 0,
      }),
      generated_at: new Date().toISOString(),
      paid_at: null,
      closed_at: isLocked ? new Date().toISOString() : null,
    };
  });

  // Settings
  const settingsMap = new Map<string, string>();
  if (Array.isArray(settingsRes.data)) {
    settingsRes.data.forEach((row: { key: string; value: string }) => {
      settingsMap.set(row.key, String(row.value || ''));
    });
  }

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

  return {
    properties: Array.from(housesMap.values()),
    units,
    tenants,
    houseMaintenanceBills,
    utilityReadings,
    invoices,
    expenses,
    settings,
  };
}

export async function upsertPropertyToSupabase(
  unit: Unit,
  house?: PropertyHouse
): Promise<{ unit: Unit; house: PropertyHouse }> {
  const client = requireSupabaseClient();
  const houseName = house?.property_name || unit.property_id;
  const row: SupabasePropertyRow = {
    id: unit.unit_id,
    name: buildComposedPropertyName(houseName, unit.unit_name),
    address: unit.address || house?.address || '',
    floor: unit.floor || 'Ground Floor',
    eb_rr_number: unit.eb_rr_number || house?.common_eb_rr_number || '',
    water_rr_number: unit.water_rr_number || '',
    water_rr_number2: unit.water_rr_number2 || '',
    base_rent: toNum(unit.base_rent, 0),
    security_deposit: toNum(unit.security_deposit, 0),
    status: unit.status === 'OCCUPIED' ? 'OCCUPIED' : 'VACANT',
  };

  const { data, error } = await client
    .from('properties')
    .upsert(row, { onConflict: 'id' })
    .select(
      'id, name, address, floor, eb_rr_number, water_rr_number, water_rr_number2, base_rent, security_deposit, status'
    )
    .single();

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving property in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the saved property record.');
  }

  return mapPropertyRowToUnitAndHouse(data as SupabasePropertyRow, unit, house);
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
  return (data?.[0] as { id?: string } | undefined)?.id || propertyRowId;
}

export async function upsertTenantToSupabase(
  tenant: TenantRecord
): Promise<{ tenant: TenantRecord; unitStatus: 'OCCUPIED' | 'VACANT' }> {
  const client = requireSupabaseClient();
  const row: SupabaseTenantRow = {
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
    water_charge: toNum(tenant.water_charge, 45),
    is_active: Boolean(tenant.is_active),
    move_out_date: tenant.move_out_date || null,
    deductions: tenant.deductions || [],
    final_refund_amount: toNum(tenant.final_refundable_amount, 0),
  };

  const { data, error } = await client
    .from('tenants')
    .upsert(row, { onConflict: 'id' })
    .select(
      'id, property_id, full_name, phone_whatsapp, email, lease_start_date, lease_end_date, agreed_rent, deposit_paid, water_charge, is_active, move_out_date, deductions, final_refund_amount'
    )
    .single();
  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed saving tenant in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the saved tenant record.');
  }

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
    tenant: mapTenantRow(data as SupabaseTenantRow, tenant.property_id, tenant),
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
  const sqlMonths = Array.from(
    new Set(readings.map((r) => toSqlBillingMonth(r.billing_month)))
  );

  // Preserve existing DB primary keys on upsert by (property_id, billing_month)
  const { data: existingRows, error: existingErr } = await client
    .from('utility_readings')
    .select('id, property_id, billing_month')
    .in('property_id', unitIds)
    .in('billing_month', sqlMonths);

  if (existingErr) {
    throw new Error(
      formatErrorMessage(existingErr, 'Failed checking existing utility readings.')
    );
  }

  const existingIdMap = new Map<string, string>();
  (existingRows || []).forEach((er: { id: string; property_id: string; billing_month: string }) => {
    existingIdMap.set(
      `${er.property_id}::${fromSqlBillingMonth(er.billing_month)}`,
      er.id
    );
  });

  const rows: SupabaseUtilityRow[] = readings.map((r) => {
    const activeTenant = tenants.find(
      (t) => t.unit_id === r.unit_id && t.is_active
    );
    const rate = activeTenant?.water_charge ?? r.water_rate ?? 45;
    const netUnits =
      Math.max(0, toNum(r.curr_reading_1) - toNum(r.prev_reading_1)) +
      Math.max(0, toNum(r.curr_reading_2) - toNum(r.prev_reading_2));
    const calculatedWater = Math.round(netUnits * rate);
    const existingId = existingIdMap.get(`${r.unit_id}::${r.billing_month}`);

    return {
      id: existingId || r.id,
      tenant_id: r.tenant_id || activeTenant?.id || null,
      property_id: r.unit_id,
      billing_month: toSqlBillingMonth(r.billing_month),
      eb_prev_reading: toNum(r.eb_prev_reading, 0),
      eb_curr_reading: toNum(r.eb_curr_reading, 0),
      eb_bill_amount: toNum(r.eb_bill_amount, 0),
      eb_screenshot_url: r.eb_screenshot_url || '',
      water_prev_reading: toNum(r.prev_reading_1, 0),
      water_curr_reading: toNum(r.curr_reading_1, 0),
      water_net_units: netUnits,
      water_calculated_amount: calculatedWater,
      water_screenshot_url: r.water_screenshot_url || '',
    };
  });

  const { data, error } = await client
    .from('utility_readings')
    .upsert(rows, { onConflict: 'property_id,billing_month' })
    .select(
      'id, tenant_id, property_id, billing_month, eb_prev_reading, eb_curr_reading, eb_bill_amount, eb_screenshot_url, water_prev_reading, water_curr_reading, water_net_units, water_calculated_amount, water_screenshot_url'
    );

  if (error) {
    throw new Error(
      formatErrorMessage(error, 'Failed saving utility readings in Supabase.')
    );
  }
  if (!data) {
    throw new Error('Supabase did not return saved utility readings.');
  }

  return (data as SupabaseUtilityRow[]).map((row) => {
    const prev = readings.find(
      (r) =>
        r.unit_id === row.property_id &&
        r.billing_month === fromSqlBillingMonth(row.billing_month)
    );
    return mapUtilityRow(
      row,
      prev?.property_id || row.property_id,
      tenants,
      prev
    );
  });
}

function mergeInvoiceWithDbRow(
  baseInvoice: InvoiceRecord,
  dbRow: SupabaseInvoiceRow
): InvoiceRecord {
  const status = normalizePaymentStatus(dbRow.payment_status);
  const totalPayable = toNum(dbRow.total_payable, baseInvoice.total_payable_to_owner);
  const isLocked = isInvoiceLockedStatus(status);
  const amountPaid =
    status === 'Paid & Closed'
      ? totalPayable
      : status === 'Unpaid'
        ? 0
        : Math.min(baseInvoice.amount_paid, totalPayable);
  const balanceDue =
    status === 'Paid & Closed' ? 0 : Math.max(0, totalPayable - amountPaid);

  return {
    ...baseInvoice,
    id: dbRow.id,
    invoice_number: dbRow.invoice_number || dbRow.id,
    tenant_id: dbRow.tenant_id,
    unit_id: dbRow.property_id,
    billing_month: fromSqlBillingMonth(dbRow.billing_month),
    rent_amount: toNum(dbRow.rent_amount, baseInvoice.rent_amount),
    eb_amount: toNum(dbRow.eb_amount, baseInvoice.eb_amount),
    water_amount: toNum(dbRow.water_amount, baseInvoice.water_amount),
    building_maintenance_share: toNum(
      dbRow.maintenance_share,
      baseInvoice.building_maintenance_share
    ),
    total_payable_to_owner: totalPayable,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: status,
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

  const row: SupabaseInvoiceRow = {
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

  const { data, error } = await client
    .from('invoices')
    .insert(row)
    .select(
      'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status'
    )
    .single();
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

  return mergeInvoiceWithDbRow(invoice, data as SupabaseInvoiceRow);
}

export async function upsertInvoiceToSupabase(
  invoice: InvoiceRecord
): Promise<InvoiceRecord> {
  const client = requireSupabaseClient();
  const row: SupabaseInvoiceRow = {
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

  const { data, error } = await client
    .from('invoices')
    .upsert(row, { onConflict: 'id' })
    .select(
      'id, invoice_number, tenant_id, property_id, billing_month, rent_amount, eb_amount, water_amount, maintenance_share, total_payable, payment_status'
    )
    .single();

  if (error) {
    throw new Error(formatErrorMessage(error, 'Failed updating invoice in Supabase.'));
  }
  if (!data) {
    throw new Error('Supabase did not return the updated invoice record.');
  }

  return mergeInvoiceWithDbRow(invoice, data as SupabaseInvoiceRow);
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
