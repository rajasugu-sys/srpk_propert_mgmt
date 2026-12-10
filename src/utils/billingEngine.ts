import type {
  CommonEbMode,
  EbCollectionMode,
  InvoicePaymentRecord,
  InvoiceRecord,
  PaymentMode,
  PropertyHouse,
  TenantRecord,
  Unit,
} from '../types/estate.ts';

export function formatINR(amount: number): string {
  return new Intl.NumberFormat('en-IN', {
    style: 'currency',
    currency: 'INR',
    maximumFractionDigits: 0,
  }).format(Math.round(amount));
}

export function formatCompactINR(amount: number): string {
  const n = Math.round(amount || 0);
  if (n >= 10000000) {
    return `₹${(n / 10000000).toFixed(2).replace(/\.?0+$/, '')}Cr`;
  }
  if (n >= 100000) {
    return `₹${(n / 100000).toFixed(1).replace(/\.0$/, '')}L`;
  }
  if (n >= 1000) {
    return `₹${(n / 1000).toFixed(1).replace(/\.0$/, '')}K`;
  }
  return `₹${n}`;
}

export function formatBillingMonthLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  const date = new Date(y, m - 1, 1);
  return date.toLocaleDateString('en-IN', { month: 'short', year: 'numeric' });
}

export function normalizeWhatsAppDigits(phone: string): string {
  const digits = phone.replace(/\D/g, '');
  if (digits.length === 10) return `91${digits}`;
  return digits;
}

export function formatFullMonthYearLabel(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  const date = new Date(y, m - 1, 1);
  const fullMonth = date.toLocaleDateString('en-IN', { month: 'long' });
  return `${fullMonth} Month - ${y}`;
}

export function formatFullMonthOnlyYearHeading(yyyyMm: string): string {
  const [y, m] = yyyyMm.split('-').map(Number);
  if (!y || !m) return yyyyMm;
  const date = new Date(y, m - 1, 1);
  const fullMonth = date.toLocaleDateString('en-IN', { month: 'long' });
  return `${fullMonth} ${y}`;
}

export function formatInvoiceExportFileName(yyyyMm: string): string {
  const [y, m] = String(yyyyMm || '').split('-').map(Number);
  if (!y || !m || m < 1 || m > 12) return 'SRKP-Invoices.pdf';
  const date = new Date(y, m - 1, 1);
  const shortMonth = date.toLocaleDateString('en-US', { month: 'short' });
  return `SRKP-Invoices-${shortMonth}-${y}.pdf`;
}

export function formatInvoicePaidDate(paidAt: string | null | undefined): string {
  if (!paidAt || !String(paidAt).trim()) return '';
  const raw = String(paidAt).trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (!Number.isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mmm = d.toLocaleDateString('en-IN', { month: 'short' });
      const yyyy = d.getFullYear();
      return `${dd}-${mmm}-${yyyy}`;
    }
  }
  return raw;
}

export function formatShortPaymentDate(dateStr: string | null | undefined): string {
  if (!dateStr || !String(dateStr).trim()) return '';
  const raw = String(dateStr).trim();
  const isoMatch = /^(\d{4})-(\d{2})-(\d{2})/.exec(raw);
  if (isoMatch) {
    const d = new Date(Number(isoMatch[1]), Number(isoMatch[2]) - 1, Number(isoMatch[3]));
    if (!Number.isNaN(d.getTime())) {
      const dd = String(d.getDate()).padStart(2, '0');
      const mmm = d.toLocaleDateString('en-US', { month: 'short' });
      const yyyy = d.getFullYear();
      return `${dd} ${mmm} ${yyyy}`;
    }
  }
  return raw;
}

export const PAYMENT_MODE_OPTIONS: PaymentMode[] = [
  'GPay',
  'PhonePe',
  'Credit',
  'Cash',
];

export function normalizePaymentMode(raw: unknown): PaymentMode {
  const s = String(raw || '').trim();
  if (s === 'PhonePe' || s === 'Credit' || s === 'Cash' || s === 'GPay') {
    return s;
  }
  return 'GPay';
}

export function sortInvoicePaymentsChronological(
  payments: InvoicePaymentRecord[] | undefined | null
): InvoicePaymentRecord[] {
  if (!Array.isArray(payments) || payments.length === 0) return [];
  return [...payments].sort((a, b) => {
    const da = String(a.paid_date || '').slice(0, 10);
    const db = String(b.paid_date || '').slice(0, 10);
    if (da !== db) return da.localeCompare(db);
    return String(a.created_at || '').localeCompare(String(b.created_at || ''));
  });
}

export function formatPaymentHistoryLine(payment: InvoicePaymentRecord): string {
  const datePart = formatShortPaymentDate(payment.paid_date) || payment.paid_date;
  const amountPart = formatINR(payment.amount_paid || 0);
  const modePart = payment.payment_mode || 'GPay';
  return `${datePart} – ${amountPart} (${modePart})`;
}

export interface BillingCycleSchedule {
  billingMonth: string;
  generatedBeforeIso: string;
  reminderStartIso: string;
  dueDateIso: string;
  generatedBeforeLabel: string;
  reminderStartLabel: string;
  reminderStartFullLabel: string;
  dueDateLabel: string;
  dueDateShortLabel: string;
  dueDateInvoiceLabel: string;
  isReminderActive: boolean;
  isPastDueDate: boolean;
  isDueToday: boolean;
}

export function getBillingCycleSchedule(
  billingMonth: string,
  referenceDate: Date = new Date()
): BillingCycleSchedule {
  const [rawY, rawM] = String(billingMonth || '').split('-').map(Number);
  const y = Number.isFinite(rawY) && rawY > 1900 ? rawY : referenceDate.getFullYear();
  const m = Number.isFinite(rawM) && rawM >= 1 && rawM <= 12 ? rawM : referenceDate.getMonth() + 1;

  // Bills for billingMonth (e.g. Nov 2026) are generated before 5th of following month (Dec 5),
  // WhatsApp reminders start on 7th (Dec 7), and due date is ALWAYS 10th (Dec 10).
  const nextMonthFirst = new Date(y, m, 1);
  const ny = nextMonthFirst.getFullYear();
  const nmIndex = nextMonthFirst.getMonth();
  const nmStr = String(nmIndex + 1).padStart(2, '0');

  const genDate = new Date(ny, nmIndex, 5);
  const remDate = new Date(ny, nmIndex, 7);
  const dueDate = new Date(ny, nmIndex, 10);

  const startToday = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  const fmtMonthDayYear = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric', year: 'numeric' });
  const fmtMonthDay = (d: Date) =>
    d.toLocaleDateString('en-US', { month: 'short', day: 'numeric' });
  const fmtDayMonthYear = (d: Date) =>
    `${String(d.getDate()).padStart(2, '0')} ${d.toLocaleDateString('en-US', {
      month: 'short',
    })} ${d.getFullYear()}`;

  return {
    billingMonth,
    generatedBeforeIso: `${ny}-${nmStr}-05`,
    reminderStartIso: `${ny}-${nmStr}-07`,
    dueDateIso: `${ny}-${nmStr}-10`,
    generatedBeforeLabel: fmtMonthDayYear(genDate),
    reminderStartLabel: fmtMonthDay(remDate),
    reminderStartFullLabel: fmtMonthDayYear(remDate),
    dueDateLabel: fmtMonthDayYear(dueDate),
    dueDateShortLabel: fmtMonthDay(dueDate),
    dueDateInvoiceLabel: fmtDayMonthYear(dueDate),
    isReminderActive: startToday.getTime() >= remDate.getTime(),
    isPastDueDate: startToday.getTime() > dueDate.getTime(),
    isDueToday: startToday.getTime() === dueDate.getTime(),
  };
}

export function buildDefaultWaterReference(params: {
  waterRr1?: string;
  waterRr2?: string;
  prev1: number;
  curr1: number;
  prev2?: number;
  curr2?: number;
}): string {
  const parts: string[] = [];
  const rr1 = (params.waterRr1 || '').trim();
  const rr2 = (params.waterRr2 || '').trim();
  const p1 = Math.round(params.prev1 || 0);
  const c1 = Math.round(params.curr1 || 0);
  const p2 = Math.round(params.prev2 || 0);
  const c2 = Math.round(params.curr2 || 0);

  if (rr1 || c1 > 0 || p1 > 0) {
    parts.push(`(${rr1 ? `${rr1}-` : ''}${p1}/${c1})`);
  }
  if (rr2 || c2 > 0 || p2 > 0) {
    parts.push(`(${rr2 ? `${rr2}-` : 'M2-'}${p2}/${c2})`);
  }
  return parts.join('');
}

export function formatUnitEbDisplay(
  ebRrNumber?: string | null,
  ebAccountNumber?: string | null
): string {
  const rr = String(ebRrNumber || '').trim();
  const acct = String(ebAccountNumber || '').trim();
  if (rr && acct) return `RR No: ${rr} | Acct ID: ${acct}`;
  if (rr) return `RR No: ${rr}`;
  if (acct) return `Acct ID: ${acct}`;
  return 'N/A';
}

export const DEFAULT_WATER_RATE = 0.25;

export function normalizeWaterRate(
  raw: unknown,
  isCustom = false,
  fallback: number = DEFAULT_WATER_RATE
): number {
  if (raw === null || raw === undefined) return fallback;
  if (typeof raw === 'string' && raw.trim() === '') return fallback;
  const n = Number(raw);
  if (!Number.isFinite(n) || n < 0) return fallback;
  if (!isCustom && Math.abs(n - 0.2) < 0.0001) {
    return DEFAULT_WATER_RATE;
  }
  return Number(n.toFixed(4));
}

export function computeWaterConsumptionAndCost(params: {
  prev1: unknown;
  curr1: unknown;
  prev2?: unknown;
  curr2?: unknown;
  hasMeter2?: boolean;
  waterRate?: unknown;
  waterRateCustom?: boolean;
}): {
  liters1: number;
  liters2: number;
  netLiters: number;
  waterRate: number;
  waterCost: number;
} {
  const p1 = Number(params.prev1) || 0;
  const c1 = Number(params.curr1) || 0;
  const liters1 = Math.max(0, c1 - p1);
  const p2 = Number(params.prev2) || 0;
  const c2 = Number(params.curr2) || 0;
  const includeM2 =
    params.hasMeter2 !== undefined ? params.hasMeter2 : p2 > 0 || c2 > 0;
  const liters2 = includeM2 ? Math.max(0, c2 - p2) : 0;
  const netLiters = liters1 + liters2;
  const waterRate = normalizeWaterRate(
    params.waterRate,
    Boolean(params.waterRateCustom),
    DEFAULT_WATER_RATE
  );
  const waterCost = Math.round(netLiters * waterRate);
  return { liters1, liters2, netLiters, waterRate, waterCost };
}

export function isInvoiceLockedStatus(status: InvoiceRecord['payment_status']): boolean {
  return status === 'Partially Paid & Closed' || status === 'Paid & Closed';
}

export function getCurrentCycleMonthKey(referenceDate: Date = new Date()): string {
  const y = referenceDate.getFullYear();
  const m = String(referenceDate.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getDefaultBillingMonthKey(referenceDate: Date = new Date()): string {
  const prev = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth() - 1,
    1
  );
  const y = prev.getFullYear();
  const m = String(prev.getMonth() + 1).padStart(2, '0');
  return `${y}-${m}`;
}

export function getRecentBillingMonthOptions(
  extraMonths: Array<string | null | undefined> = [],
  count = 6,
  referenceDate: Date = new Date()
): string[] {
  const set = new Set<string>();
  const total = Math.max(2, count);
  for (let offset = 0; offset < total; offset += 1) {
    const d = new Date(
      referenceDate.getFullYear(),
      referenceDate.getMonth() - offset,
      1
    );
    const ym = `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}`;
    set.add(ym);
  }
  extraMonths.forEach((m) => {
    const clean = String(m || '').trim();
    if (/^\d{4}-\d{2}$/.test(clean)) {
      set.add(clean);
    }
  });
  return Array.from(set).sort((a, b) => b.localeCompare(a));
}

export function isInvoiceProtectedFromAutoSync(
  inv: InvoiceRecord,
  activeCycleMonth: string = getDefaultBillingMonthKey()
): boolean {
  if (inv.is_locked || isInvoiceLockedStatus(inv.payment_status)) return true;
  if (inv.payment_status !== 'Unpaid') return true;
  if ((inv.amount_paid || 0) > 0) return true;
  if (inv.paid_at && String(inv.paid_at).trim() !== '') return true;
  if (inv.billing_month && inv.billing_month < activeCycleMonth) return true;
  return false;
}

export function normalizeEbCollectionMode(raw: unknown): EbCollectionMode {
  const s = String(raw || '').trim();
  if (s === 'Paid' || s === 'Paid to Owner' || s === 'Paid Directly') {
    return 'Paid';
  }
  return 'Unpaid';
}

export function resolveEbCollectionMode(
  inv: Pick<
    InvoiceRecord,
    | 'eb_collection_mode'
    | 'eb_paid_date'
  >
): EbCollectionMode {
  const rawMode = String(inv.eb_collection_mode || '').trim();
  if (rawMode === 'Paid' || rawMode === 'Paid to Owner' || rawMode === 'Paid Directly') {
    return 'Paid';
  }
  if (inv.eb_paid_date && String(inv.eb_paid_date).trim() !== '') {
    return 'Paid';
  }
  return 'Unpaid';
}

export interface InvoiceBreakdownSummary {
  rent: number;
  water: number;
  cleaning: number;
  motor: number;
  others: number;
  lastMonthBalance: number;
  totalAmount: number;
  paidAmount: number;
  pendingBalance: number;
  eb: number;
  ebCollectionMode: EbCollectionMode;
  ebModeLabel: 'Unpaid' | 'Paid';
  ebPaidDateLabel: string;
  paidDateLabel: string;
  paymentHistory: InvoicePaymentRecord[];
  latestPaymentMode: PaymentMode | null;
  dueDateIso: string;
  dueDateLabel: string;
}

export function getInvoiceBreakdown(inv: InvoiceRecord): InvoiceBreakdownSummary {
  const rent = Math.round(inv.rent_amount || 0);
  const water = Math.round(inv.water_amount || 0);
  const cleaning = Math.round(inv.tenant_cleaning_fee || 0);

  const motorFromItems = inv.building_maintenance_items.find(
    (item) =>
      item.name.toLowerCase().includes('motor') ||
      item.name.toLowerCase().includes('common')
  );
  const motor =
    inv.motor_bill_amount !== undefined
      ? Math.round(inv.motor_bill_amount)
      : motorFromItems && inv.building_unit_count > 0
        ? Math.round(motorFromItems.amount / inv.building_unit_count)
        : 0;

  const lastMonthBalance = Math.max(0, Math.round(inv.carried_forward_balance || 0));
  const computedBldgOthers = Math.max(
    0,
    Math.round((inv.building_maintenance_share || 0) - motor)
  );

  // Guard against legacy saved others_amount that used to include carried_forward_balance
  const others =
    inv.others_amount !== undefined
      ? lastMonthBalance > 0 &&
        Math.round(inv.others_amount) === computedBldgOthers + lastMonthBalance
        ? computedBldgOthers
        : Math.max(0, Math.round(inv.others_amount))
      : computedBldgOthers;

  const totalAmount = rent + water + cleaning + motor + others + lastMonthBalance;
  const paymentHistory = sortInvoicePaymentsChronological(inv.payment_history);
  const historySum =
    paymentHistory.length > 0
      ? Math.round(
          paymentHistory.reduce((sum, p) => sum + (Number(p.amount_paid) || 0), 0)
        )
      : null;
  const paidAmount =
    historySum !== null
      ? Math.max(0, historySum)
      : Math.max(0, Math.round(inv.amount_paid || 0));
  const pendingBalance =
    inv.payment_status === 'Paid & Closed'
      ? 0
      : Math.max(0, totalAmount - paidAmount);
  const eb = Math.round(inv.eb_amount || 0);
  const ebCollectionMode = resolveEbCollectionMode(inv);
  const ebModeLabel: 'Unpaid' | 'Paid' = ebCollectionMode;
  const ebPaidDateLabel =
    ebCollectionMode === 'Unpaid' ? '' : formatInvoicePaidDate(inv.eb_paid_date);
  const latestPayment =
    paymentHistory.length > 0 ? paymentHistory[paymentHistory.length - 1] : null;
  const paidDateLabel = formatInvoicePaidDate(
    latestPayment?.paid_date || inv.paid_date || inv.paid_at
  );
  const latestPaymentMode: PaymentMode | null =
    latestPayment?.payment_mode || inv.payment_mode || null;
  const schedule = getBillingCycleSchedule(inv.billing_month);

  return {
    rent,
    water,
    cleaning,
    motor,
    others,
    lastMonthBalance,
    totalAmount,
    paidAmount,
    pendingBalance,
    eb,
    ebCollectionMode,
    ebModeLabel,
    ebPaidDateLabel,
    paidDateLabel,
    paymentHistory,
    latestPaymentMode,
    dueDateIso: schedule.dueDateIso,
    dueDateLabel: schedule.dueDateLabel,
  };
}

export function resolveTenantCommonEbMode(
  tenant?: Pick<TenantRecord, 'common_eb_mode'> | null
): CommonEbMode {
  if (
    tenant?.common_eb_mode === 'fixed' ||
    tenant?.common_eb_mode === 'exempt' ||
    tenant?.common_eb_mode === 'shared'
  ) {
    return tenant.common_eb_mode;
  }
  return 'shared';
}

export interface HouseCommonEbSplitUnit {
  unitId: string;
  tenantId: string | null;
  tenantName: string;
  mode: CommonEbMode;
  commonEbShare: number;
  additionalShare: number;
  totalShare: number;
}

export interface HouseCommonEbSplitSummary {
  occupiedCount: number;
  sharedCount: number;
  fixedCount: number;
  exemptCount: number;
  fixedTotal: number;
  remainingForShared: number;
  sharedPerTenant: number;
  additionalTotal: number;
  additionalPerUnit: number;
  byUnitId: Map<string, HouseCommonEbSplitUnit>;
}

export function computeHouseCommonEbSplit(params: {
  houseId: string;
  commonEbTotal: number;
  totalHouseMaintenance: number;
  units: Unit[];
  tenants: TenantRecord[];
}): HouseCommonEbSplitSummary {
  const { houseId, units, tenants } = params;
  const commonEbTotal = Math.max(0, Math.round(Number(params.commonEbTotal) || 0));
  const totalMaint = Math.max(
    commonEbTotal,
    Math.round(Number(params.totalHouseMaintenance) || commonEbTotal)
  );
  const additionalTotal = Math.max(0, totalMaint - commonEbTotal);

  const occupiedUnits = units.filter(
    (u) =>
      u.property_id === houseId &&
      (u.status === 'OCCUPIED' ||
        tenants.some((t) => t.unit_id === u.unit_id && t.is_active))
  );
  const occupiedCount = occupiedUnits.length;
  const additionalPerUnit =
    occupiedCount > 0 ? Math.round(additionalTotal / occupiedCount) : 0;

  let fixedTotal = 0;
  let sharedCount = 0;
  let fixedCount = 0;
  let exemptCount = 0;

  const unitEntries = occupiedUnits.map((u) => {
    const activeTenant =
      (u.current_tenant_id
        ? tenants.find((t) => t.id === u.current_tenant_id && t.is_active)
        : undefined) ||
      tenants.find((t) => t.unit_id === u.unit_id && t.is_active) ||
      (u.current_tenant_id
        ? tenants.find((t) => t.id === u.current_tenant_id)
        : undefined) ||
      null;
    const mode = resolveTenantCommonEbMode(activeTenant);
    const fixedAmt =
      mode === 'fixed'
        ? Math.max(0, Math.round(Number(activeTenant?.fixed_common_eb_amount) || 0))
        : 0;

    if (mode === 'fixed') {
      fixedTotal += fixedAmt;
      fixedCount += 1;
    } else if (mode === 'exempt') {
      exemptCount += 1;
    } else {
      sharedCount += 1;
    }

    return {
      unit: u,
      tenant: activeTenant,
      mode,
      fixedAmt,
    };
  });

  const remainingForShared = Math.max(0, commonEbTotal - fixedTotal);
  const sharedPerTenant =
    sharedCount > 0 ? Math.round(remainingForShared / sharedCount) : 0;

  const byUnitId = new Map<string, HouseCommonEbSplitUnit>();

  unitEntries.forEach(({ unit, tenant, mode, fixedAmt }) => {
    const commonEbShare =
      mode === 'exempt' ? 0 : mode === 'fixed' ? fixedAmt : sharedPerTenant;
    byUnitId.set(unit.unit_id, {
      unitId: unit.unit_id,
      tenantId: tenant?.id ?? null,
      tenantName: tenant?.full_name || unit.unit_name,
      mode,
      commonEbShare,
      additionalShare: additionalPerUnit,
      totalShare: commonEbShare + additionalPerUnit,
    });
  });

  return {
    occupiedCount,
    sharedCount,
    fixedCount,
    exemptCount,
    fixedTotal,
    remainingForShared,
    sharedPerTenant,
    additionalTotal,
    additionalPerUnit,
    byUnitId,
  };
}

export function calculateUnitBuildingShares(params: {
  houseId: string;
  commonEbTotal: number;
  totalHouseMaintenance: number;
  units: Unit[];
  tenants: TenantRecord[];
  targetUnitId: string;
}): {
  occupiedCount: number;
  motorBillAmount: number;
  additionalShare: number;
  buildingMaintenanceShare: number;
} {
  const split = computeHouseCommonEbSplit(params);
  const entry = split.byUnitId.get(params.targetUnitId);
  if (!entry) {
    return {
      occupiedCount: split.occupiedCount,
      motorBillAmount: 0,
      additionalShare: 0,
      buildingMaintenanceShare: 0,
    };
  }
  return {
    occupiedCount: split.occupiedCount,
    motorBillAmount: entry.commonEbShare,
    additionalShare: entry.additionalShare,
    buildingMaintenanceShare: entry.totalShare,
  };
}


export function getFloorOrder(floorStr: string | null | undefined): number {
  const f = String(floorStr || '').trim().toLowerCase();
  if (!f) return 999;
  if (
    f.includes('ground') ||
    f === 'g' ||
    f === 'gf' ||
    /^0+(st|nd|rd|th)?(\s+floor)?$/.test(f)
  ) {
    return 0;
  }
  const match = f.match(/(\d+)/);
  if (match) return Number(match[1]);
  return 999;
}

export function getFloorSortRank(floor: string): number {
  return getFloorOrder(floor);
}

export function formatFloorLabel(index: number): string {
  if (index <= 0) return 'Ground Floor';
  const mod100 = index % 100;
  if (mod100 >= 11 && mod100 <= 13) return `${index}th Floor`;
  switch (index % 10) {
    case 1:
      return `${index}st Floor`;
    case 2:
      return `${index}nd Floor`;
    case 3:
      return `${index}rd Floor`;
    default:
      return `${index}th Floor`;
  }
}

export function getHouseFloorOptions(
  house?: PropertyHouse | null,
  existingFloor?: string
): string[] {
  const count = Math.max(1, Math.round(house?.total_floors || 1));
  const generated = Array.from({ length: count }, (_, idx) => formatFloorLabel(idx));
  const configured =
    house?.floors && house.floors.length > 0
      ? house.floors.map((f) => String(f || '').trim()).filter(Boolean)
      : generated;

  const set = new Set<string>(configured.length > 0 ? configured : generated);
  if (existingFloor && existingFloor.trim()) {
    set.add(existingFloor.trim());
  }
  return Array.from(set).sort((a, b) => getFloorSortRank(a) - getFloorSortRank(b));
}

export function getUnitOriginalName(unit?: Unit | null): string {
  if (!unit) return '';
  return (unit.default_unit_name || unit.unit_name || '').trim();
}

export function getUnitDisplayName(
  unit?: Unit | null,
  tenants: TenantRecord[] = [],
  vacantFallback?: string
): string {
  if (!unit) return vacantFallback || '';
  if (unit.status === 'OCCUPIED') {
    const activeTenant = unit.current_tenant_id
      ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active)
      : tenants.find((t) => t.unit_id === unit.unit_id && t.is_active);
    if (activeTenant && activeTenant.full_name.trim()) {
      return activeTenant.full_name.trim();
    }
  }
  if (vacantFallback !== undefined) return vacantFallback;
  return getUnitOriginalName(unit) || 'Vacant Unit';
}

export function yearsToMonths(years: number): number {
  const numeric = Number(years);
  if (!Number.isFinite(numeric) || numeric <= 0) return 12;
  return Math.max(1, Math.round(numeric * 12));
}

export function monthsToYearsInput(tenureMonths: number): string {
  const m = Number(tenureMonths);
  if (!Number.isFinite(m) || m <= 0) return '1';
  return String(Number((m / 12).toFixed(2)));
}

export function calculateLeaseEndDate(
  moveInDate: string,
  tenureMonths: number
): string {
  const safeTenure = Math.max(1, Math.round(tenureMonths || 11));
  const parts = moveInDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    const now = new Date();
    now.setMonth(now.getMonth() + safeTenure);
    return now.toISOString().slice(0, 10);
  }
  const [y, m, d] = parts;
  const targetYear = y + Math.floor((m - 1 + safeTenure) / 12);
  const targetMonth = (m - 1 + safeTenure) % 12;
  const maxDayInMonth = new Date(targetYear, targetMonth + 1, 0).getDate();
  const clampedDay = Math.min(d, maxDayInMonth);
  const yyyy = String(targetYear).padStart(4, '0');
  const mm = String(targetMonth + 1).padStart(2, '0');
  const dd = String(clampedDay).padStart(2, '0');
  return `${yyyy}-${mm}-${dd}`;
}

export interface TenureRemainingInfo {
  daysRemaining: number;
  monthsRemainingExact: number;
  wholeMonths: number;
  remDays: number;
  isExpiringSoon: boolean; // monthsRemainingExact <= 4 && monthsRemainingExact >= 0
  isExpired: boolean;
  label: string;
}

export function getTenureRemainingInfo(
  leaseEndDate: string,
  referenceDate: Date = new Date()
): TenureRemainingInfo {
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const parts = leaseEndDate.split('-').map(Number);
  if (parts.length !== 3 || parts.some(Number.isNaN)) {
    return {
      daysRemaining: 999,
      monthsRemainingExact: 12,
      wholeMonths: 12,
      remDays: 0,
      isExpiringSoon: false,
      isExpired: false,
      label: '12m left',
    };
  }
  const end = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffMs = end.getTime() - today.getTime();
  const daysRemaining = Math.ceil(diffMs / 86400000);

  if (daysRemaining < 0) {
    return {
      daysRemaining,
      monthsRemainingExact: daysRemaining / 30.4375,
      wholeMonths: 0,
      remDays: 0,
      isExpiringSoon: false,
      isExpired: true,
      label: `Expired ${Math.abs(daysRemaining)}d ago`,
    };
  }

  let wholeMonths =
    (end.getFullYear() - today.getFullYear()) * 12 +
    (end.getMonth() - today.getMonth());
  let anchor = new Date(today.getFullYear(), today.getMonth() + wholeMonths, today.getDate());
  if (anchor.getTime() > end.getTime()) {
    wholeMonths = Math.max(0, wholeMonths - 1);
    anchor = new Date(today.getFullYear(), today.getMonth() + wholeMonths, today.getDate());
  }
  const remDays = Math.max(
    0,
    Math.ceil((end.getTime() - anchor.getTime()) / 86400000)
  );
  const monthsRemainingExact = wholeMonths + remDays / 30.4375;
  const isExpiringSoon = monthsRemainingExact <= 4 && monthsRemainingExact >= 0;

  const label =
    wholeMonths > 0
      ? `${wholeMonths}m ${remDays}d left`
      : `${remDays} day${remDays === 1 ? '' : 's'} left`;

  return {
    daysRemaining,
    monthsRemainingExact,
    wholeMonths,
    remDays,
    isExpiringSoon,
    isExpired: false,
    label,
  };
}

export function formatTenureReminderWhatsApp(params: {
  recipient: 'tenant' | 'owner';
  tenant: TenantRecord;
  propertyName: string;
  unitName: string;
  remainingLabel: string;
  senderSignature?: string;
}): string {
  const {
    recipient,
    tenant,
    propertyName,
    unitName,
    remainingLabel,
    senderSignature = 'SRKP Rental Management',
  } = params;
  if (recipient === 'tenant') {
    return [
      `*${propertyName} — Lease / Rental Tenure Expiry Reminder*`,
      `Dear *${tenant.full_name}*,`,
      ``,
      `This is a gentle reminder that your ${tenant.lease_type} agreement for *${unitName}* at *${propertyName}* is scheduled to end on *${tenant.lease_end_date}* (*${remainingLabel}*).`,
      `Agreement Tenure: ${tenant.tenure_months} months (Move-In: ${tenant.move_in_date})`,
      ``,
      `Kindly confirm if you wish to renew your agreement for the next term or schedule a move-out inspection.`,
      ``,
      `Regards,`,
      senderSignature,
    ].join('\n');
  }

  return [
    `*Owner Alert: Tenure Expiring Soon — ${propertyName}*`,
    `Unit: *${unitName}*`,
    `Tenant: *${tenant.full_name}* (${tenant.whatsapp_phone})`,
    `Agreement Type: ${tenant.lease_type} (${tenant.tenure_months} months)`,
    `Move-In: ${tenant.move_in_date} | End Date: *${tenant.lease_end_date}*`,
    `Remaining Tenure: *${remainingLabel}*`,
    ``,
    `Action: Discuss renewal terms or initiate move-out checklist.`,
  ].join('\n');
}

export function formatWhatsAppPnLReport(params: {
  month: string;
  totalIncome: number;
  houseExpenses: Array<{ houseName: string; amount: number }>;
  otherExpenses: number;
  totalExpenses: number;
  netBalance: number;
  senderSignature?: string;
}): string {
  const monthLabel = formatBillingMonthLabel(params.month);
  const houseLines = params.houseExpenses.map(
    (h) => `• ${h.houseName}: ${formatINR(h.amount)}`
  );

  return [
    `*Monthly Financial Summary - ${monthLabel}*`,
    params.senderSignature || 'SRKP Rental Management',
    `--------------------------------`,
    `Total Income: *${formatINR(params.totalIncome)}*`,
    ``,
    `*Expenses Breakdown:*`,
    ...(houseLines.length > 0 ? houseLines : ['• Houses: ₹0']),
    `• General / Other: ${formatINR(params.otherExpenses)}`,
    `Total Expenses: *${formatINR(params.totalExpenses)}*`,
    `--------------------------------`,
    `*Net Balance (Income - Expense): ${
      params.netBalance < 0 ? '-' : ''
    }${formatINR(Math.abs(params.netBalance))}*`,
  ].join('\n');
}

export interface InvoiceDueTiming {
  isPastDue: boolean;
  isDueSoon: boolean;
  isReminderActive: boolean;
  label: string;
  dueDate: string;
  dueDateLabel: string;
  reminderStartLabel: string;
}

export function getInvoiceDueTiming(
  invoice: InvoiceRecord,
  referenceDate: Date = new Date()
): InvoiceDueTiming {
  const schedule = getBillingCycleSchedule(invoice.billing_month, referenceDate);
  if (invoice.is_locked || invoice.balance_due <= 0) {
    return {
      isPastDue: false,
      isDueSoon: false,
      isReminderActive: false,
      label: 'Settled',
      dueDate: schedule.dueDateIso,
      dueDateLabel: schedule.dueDateLabel,
      reminderStartLabel: schedule.reminderStartLabel,
    };
  }
  const parts = schedule.dueDateIso.split('-').map(Number);
  const today = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );
  const due = new Date(parts[0], parts[1] - 1, parts[2]);
  const diffDays = Math.ceil((due.getTime() - today.getTime()) / 86400000);
  if (diffDays < 0) {
    return {
      isPastDue: true,
      isDueSoon: false,
      isReminderActive: true,
      label: `Due ${schedule.dueDateShortLabel}`,
      dueDate: schedule.dueDateIso,
      dueDateLabel: schedule.dueDateLabel,
      reminderStartLabel: schedule.reminderStartLabel,
    };
  }
  if (diffDays === 0) {
    return {
      isPastDue: false,
      isDueSoon: true,
      isReminderActive: schedule.isReminderActive,
      label: `Due Today (${schedule.dueDateShortLabel})`,
      dueDate: schedule.dueDateIso,
      dueDateLabel: schedule.dueDateLabel,
      reminderStartLabel: schedule.reminderStartLabel,
    };
  }
  return {
    isPastDue: false,
    isDueSoon: diffDays <= 5,
    isReminderActive: schedule.isReminderActive,
    label: `Due ${schedule.dueDateShortLabel}`,
    dueDate: schedule.dueDateIso,
    dueDateLabel: schedule.dueDateLabel,
    reminderStartLabel: schedule.reminderStartLabel,
  };
}

export function toSqlBillingMonth(yyyyMm: string): string {
  const clean = String(yyyyMm || '').trim();
  if (/^\d{4}-\d{2}-\d{2}$/.test(clean)) return clean;
  if (/^\d{4}-\d{2}$/.test(clean)) return `${clean}-01`;
  const now = new Date();
  return `${now.getFullYear()}-${String(now.getMonth() + 1).padStart(2, '0')}-01`;
}

export function fromSqlBillingMonth(sqlDate: string | null | undefined): string {
  const clean = String(sqlDate || '').trim();
  const match = /^(\d{4}-\d{2})/.exec(clean);
  if (match) return match[1];
  return getDefaultBillingMonthKey();
}

export function formatWhatsAppInvoiceMessage(
  inv: InvoiceRecord,
  senderSignature = 'SRKP Rental Management'
): string {
  const breakdown = getInvoiceBreakdown(inv);
  const schedule = getBillingCycleSchedule(inv.billing_month);
  const monthLabel = formatFullMonthYearLabel(inv.billing_month);
  const invoiceNo = inv.invoice_number || inv.id;

  const historyLines =
    breakdown.paymentHistory.length > 0
      ? [
          `*Payment History:*`,
          ...breakdown.paymentHistory.map(
            (p) => `• ${formatPaymentHistoryLine(p)}`
          ),
        ]
      : [];

  const lines = [
    `*${inv.property_name} — ${inv.unit_name}*`,
    `*Monthly Rental & Utility Invoice (${monthLabel})*`,
    `Invoice No: ${invoiceNo}`,
    `Tenant: *${inv.tenant_name}*`,
    `Payment Due Date: *${schedule.dueDateInvoiceLabel}*`,
    `--------------------------------`,
    `• Monthly Rent: ${formatINR(breakdown.rent)}`,
    `• Water Sub-Meter (${inv.water_net_units.toLocaleString('en-IN')} L × ₹${inv.water_rate}/L): ${formatINR(breakdown.water)}`,
    `• Cleaning / Fixed Maint: ${formatINR(breakdown.cleaning)}`,
    `• Building Maint Share: ${formatINR(inv.building_maintenance_share)}`,
    ...(breakdown.lastMonthBalance > 0
      ? [`• Last Month Balance: ${formatINR(breakdown.lastMonthBalance)}`]
      : []),
    `• Unit EB (${breakdown.ebCollectionMode}): ${formatINR(breakdown.eb)}`,
    `--------------------------------`,
    `*Total Payable to Owner: ${formatINR(breakdown.totalAmount)}*`,
    `Status: *${inv.payment_status}*`,
    ...historyLines,
    ...(breakdown.paidAmount > 0
      ? [`Total Paid: ${formatINR(breakdown.paidAmount)}`]
      : []),
    ...(breakdown.pendingBalance > 0
      ? [
          `*Pending Balance Due: ${formatINR(breakdown.pendingBalance)}*`,
          `Kindly clear the pending balance by *${schedule.dueDateInvoiceLabel}*.`,
        ]
      : []),
    ``,
    `Regards,`,
    senderSignature,
  ];

  return lines.join('\n');
}

export function buildWhatsAppInvoiceShareUrl(
  inv: InvoiceRecord,
  senderSignature = 'SRKP Rental Management'
): string {
  const digits = normalizeWhatsAppDigits(inv.whatsapp_phone || '');
  const message = formatWhatsAppInvoiceMessage(inv, senderSignature);
  const base = digits ? `https://wa.me/${digits}` : 'https://wa.me/';
  return `${base}?text=${encodeURIComponent(message)}`;
}

