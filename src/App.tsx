import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  FileText,
  Fingerprint,
  Home,
  Lock,
  Receipt,
  RefreshCw,
  Settings,
  User,
  X,
} from 'lucide-react';
import { AddExpensesView } from './components/AddExpensesView';
import { AnnouncementsView } from './components/AnnouncementsView';
import { DesktopSidebar } from './components/DesktopSidebar';
import { ExpensesView } from './components/ExpensesView';
import { InvoicesView } from './components/InvoicesView';
import { LoginGate } from './components/LoginGate';
import { MaintenanceView } from './components/MaintenanceView';
import { MasterDashboard } from './components/MasterDashboard';
import { ProfileView } from './components/ProfileView';
import { InstallAppModal, OfflineIndicator } from './components/PWAControls';
import { SettingsModal } from './components/SettingsModal';
import { TenantLifecycleView } from './components/TenantLifecycleView';
import { UnitsManagementView } from './components/UnitsManagementView';
import { UtilityMeterCapture } from './components/UtilityMeterCapture';
import {
  LayoutModeProvider,
  ViewModeSwitch,
  useLayoutMode,
} from './context/LayoutModeContext';
import {
  clearHiddenAtTimestamp,
  evaluateSessionLockStatus,
  isValidAutoLockMode,
  loadAutoLockTimerMode,
  loadPersistedAuthSession,
  mapSupabaseUserToSession,
  recordHiddenAtTimestamp,
  recordLastActivityTimestamp,
  saveAutoLockTimerMode,
  savePersistedAuthSession,
  signOutSupabaseAccount,
} from './config/authConfig';
import {
  DEFAULT_APP_SETTINGS,
  INITIAL_ESTATE_DATASET,
  INITIAL_EXPENSES,
} from './data/initialEstateData';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  isBiometricEnrolledForUser,
  isPlatformBiometricSupported,
  registerPlatformBiometric,
} from './services/biometricAuth';
import {
  deleteExpenseFromSupabase,
  deletePropertyFromSupabase,
  fetchEstateDataFromSupabase,
  insertInvoiceToSupabase,
  saveAppSettingsToSupabase,
  upsertExpensesToSupabase,
  upsertInvoiceToSupabase,
  upsertMaintenanceBillToSupabase,
  upsertPropertyToSupabase,
  upsertTenantToSupabase,
  upsertUtilityReadingsToSupabase,
} from './services/supabaseData';
import {
  AppSettings,
  AppView,
  AuthSession,
  AutoLockTimerMode,
  DeductionRow,
  EstateDataset,
  ExpenseCategory,
  ExpenseRecord,
  InvoiceRecord,
  HouseMaintenanceBill,
  PaymentStatus,
  PropertyHouse,
  SyncStatus,
  TenantAgreementFile,
  TenantRecord,
  Unit,
  UtilityReading,
} from './types/estate';
import {
  buildDefaultWaterReference,
  calculateLeaseEndDate,
  formatBillingMonthLabel,
  getCurrentCycleMonthKey,
  isInvoiceLockedStatus,
  isInvoiceProtectedFromAutoSync,
  resolveEbCollectionMode,
} from './utils/billingEngine';
import { formatErrorMessage, safeUiText } from './utils/errorFormat';

const LOCAL_STORAGE_KEY = 'srpk_hierarchy_estate_v5';

function toNum(v: unknown, fallback = 0): number {
  const n = Number(v);
  return Number.isFinite(n) ? n : fallback;
}

function toBool(v: unknown, fallback = true): boolean {
  if (typeof v === 'boolean') return v;
  if (typeof v === 'string') {
    const s = v.trim().toLowerCase();
    if (s === 'true') return true;
    if (s === 'false') return false;
  }
  return fallback;
}

function normalizePaymentStatus(rawStatus: unknown): PaymentStatus {
  const s = String(rawStatus || '').trim();
  if (s === 'Paid & Closed' || s.toUpperCase() === 'PAID') return 'Paid & Closed';
  if (s === 'Partially Paid & Closed') return 'Partially Paid & Closed';
  if (s === 'Partially Paid') return 'Partially Paid';
  return 'Unpaid';
}

function migrateTenantRecord(raw: Record<string, unknown>): TenantRecord {
  const moveIn = String(raw.move_in_date || new Date().toISOString().slice(0, 10));
  const tenure = Math.max(1, toNum(raw.tenure_months, 11));
  const endDate =
    typeof raw.lease_end_date === 'string' && raw.lease_end_date.trim()
      ? raw.lease_end_date.trim()
      : calculateLeaseEndDate(moveIn, tenure);

  let agreementFile = (raw.agreement_file as TenantAgreementFile | null | undefined) || null;
  if (typeof raw.agreement_file === 'string' && raw.agreement_file.startsWith('{')) {
    try {
      agreementFile = JSON.parse(raw.agreement_file) as TenantAgreementFile;
    } catch {
      agreementFile = null;
    }
  }

  let deductions = Array.isArray(raw.deductions)
    ? (raw.deductions as DeductionRow[])
    : undefined;
  if (typeof raw.deductions === 'string' && raw.deductions.startsWith('[')) {
    try {
      deductions = JSON.parse(raw.deductions) as DeductionRow[];
    } catch {
      deductions = undefined;
    }
  }

  const sanitizedDeductions: DeductionRow[] | undefined = Array.isArray(deductions)
    ? deductions.map((d, idx) => {
        const rec = (d && typeof d === 'object' ? d : {}) as unknown as Record<string, unknown>;
        return {
          id: safeUiText(rec.id, `ded-${idx}`),
          deduction_reason: safeUiText(rec.deduction_reason ?? rec.label, 'Deduction'),
          amount: toNum(rec.amount, 0),
        };
      })
    : undefined;

  return {
    id: safeUiText(raw.id, ''),
    property_id: safeUiText(raw.property_id, ''),
    unit_id: safeUiText(raw.unit_id, ''),
    full_name: safeUiText(raw.full_name, ''),
    whatsapp_phone: safeUiText(raw.whatsapp_phone, ''),
    email: raw.email ? safeUiText(raw.email, '') : '',
    move_in_date: moveIn,
    tenure_months: tenure,
    lease_end_date: endDate,
    move_out_date: raw.move_out_date ? safeUiText(raw.move_out_date, '') || null : null,
    lease_type: raw.lease_type === 'Lease' ? 'Lease' : 'Rental',
    monthly_rent: toNum(raw.monthly_rent, 0),
    security_deposit: toNum(raw.security_deposit, 0),
    lease_deposit: toNum(raw.lease_deposit, 0),
    monthly_maintenance_charge: toNum(raw.monthly_maintenance_charge, 0),
    water_charge: toNum(raw.water_charge, 45),
    initial_water_reading_1: toNum(raw.initial_water_reading_1, 0),
    initial_water_reading_2: toNum(raw.initial_water_reading_2, 0),
    is_active: toBool(raw.is_active, true),
    agreement_file: agreementFile,
    agreement_url: raw.agreement_url
      ? safeUiText(raw.agreement_url, '')
      : agreementFile?.server_url || '',
    deductions: sanitizedDeductions,
    final_refundable_amount:
      raw.final_refundable_amount !== undefined && raw.final_refundable_amount !== ''
        ? toNum(raw.final_refundable_amount, 0)
        : undefined,
  };
}

function migrateInvoiceRecord(rawInv: Record<string, unknown>): InvoiceRecord {
  const cleaningFee =
    rawInv.tenant_cleaning_fee !== undefined && rawInv.tenant_cleaning_fee !== ''
      ? toNum(rawInv.tenant_cleaning_fee, 0)
      : toNum(rawInv.maintenance_charge, 0);

  const paymentStatus = normalizePaymentStatus(rawInv.payment_status);
  const isLocked =
    typeof rawInv.is_locked === 'boolean'
      ? rawInv.is_locked
      : isInvoiceLockedStatus(paymentStatus);

  const totalPayable = toNum(rawInv.total_payable_to_owner, 0);
  const amountPaid =
    rawInv.amount_paid !== undefined && rawInv.amount_paid !== ''
      ? toNum(rawInv.amount_paid, 0)
      : paymentStatus === 'Paid & Closed'
        ? totalPayable
        : 0;
  const balanceDue =
    rawInv.balance_due !== undefined && rawInv.balance_due !== ''
      ? toNum(rawInv.balance_due, 0)
      : paymentStatus === 'Paid & Closed'
        ? 0
        : Math.max(0, totalPayable - amountPaid);

  let bldgItems = Array.isArray(rawInv.building_maintenance_items)
    ? (rawInv.building_maintenance_items as Array<{ name: string; amount: number }>)
    : [];
  if (
    typeof rawInv.building_maintenance_items === 'string' &&
    rawInv.building_maintenance_items.startsWith('[')
  ) {
    try {
      bldgItems = JSON.parse(rawInv.building_maintenance_items) as Array<{
        name: string;
        amount: number;
      }>;
    } catch {
      bldgItems = [];
    }
  }

  const rawMode = rawInv.eb_collection_mode ?? rawInv.ebCollectionMode;
  const rawEbPaidDate = rawInv.eb_paid_date ?? rawInv.ebPaidDate;
  const rawEbPaidToOwner = toBool(rawInv.eb_paid_to_owner, false);
  const ebCollectionMode = resolveEbCollectionMode({
    eb_collection_mode:
      rawMode === 'Unpaid' ||
      rawMode === 'Paid to Owner' ||
      rawMode === 'Paid Directly'
        ? rawMode
        : undefined,
    eb_paid_to_owner: rawEbPaidToOwner,
    eb_paid_date: rawEbPaidDate ? String(rawEbPaidDate) : null,
    payment_status: paymentStatus,
    is_locked: isLocked,
    amount_paid: amountPaid,
  });
  const ebPaidToOwner = ebCollectionMode === 'Paid to Owner';
  const ebPaidDate =
    ebCollectionMode === 'Unpaid'
      ? null
      : rawEbPaidDate && String(rawEbPaidDate).trim() !== ''
        ? String(rawEbPaidDate).trim()
        : null;

  const sanitizedBldgItems = bldgItems.map((item) => ({
    name: safeUiText((item as { name?: unknown })?.name, 'Item'),
    amount: toNum((item as { amount?: unknown })?.amount, 0),
  }));

  return {
    ...(rawInv as unknown as InvoiceRecord),
    id: safeUiText(rawInv.id, ''),
    invoice_number: rawInv.invoice_number
      ? safeUiText(rawInv.invoice_number, '')
      : safeUiText(rawInv.id, ''),
    property_id: safeUiText(rawInv.property_id, ''),
    property_name: safeUiText(rawInv.property_name, ''),
    unit_id: safeUiText(rawInv.unit_id, ''),
    unit_name: safeUiText(rawInv.unit_name, ''),
    unit_type: safeUiText(rawInv.unit_type, ''),
    floor: safeUiText(rawInv.floor, ''),
    tenant_id: safeUiText(rawInv.tenant_id, ''),
    tenant_name: safeUiText(rawInv.tenant_name, ''),
    whatsapp_phone: safeUiText(rawInv.whatsapp_phone, ''),
    billing_month: safeUiText(rawInv.billing_month, ''),
    generated_at: safeUiText(rawInv.generated_at, new Date().toISOString()),
    rent_amount: toNum(rawInv.rent_amount, 0),
    tenant_cleaning_fee: cleaningFee,
    building_maintenance_total: toNum(rawInv.building_maintenance_total, 0),
    building_unit_count: toNum(rawInv.building_unit_count, 0),
    building_maintenance_share: toNum(rawInv.building_maintenance_share, 0),
    building_maintenance_items: sanitizedBldgItems,
    eb_amount: toNum(rawInv.eb_amount, 0),
    eb_paid_to_owner: ebPaidToOwner,
    eb_collection_mode: ebCollectionMode,
    eb_paid_date: ebPaidDate,
    water_prev_1: toNum(rawInv.water_prev_1, 0),
    water_curr_1: toNum(rawInv.water_curr_1, 0),
    water_prev_2: toNum(rawInv.water_prev_2, 0),
    water_curr_2: toNum(rawInv.water_curr_2, 0),
    water_net_units: toNum(rawInv.water_net_units, 0),
    water_rate: toNum(rawInv.water_rate, 0),
    water_amount: toNum(rawInv.water_amount, 0),
    carried_forward_balance: toNum(rawInv.carried_forward_balance, 0),
    total_bill_value: toNum(rawInv.total_bill_value, 0),
    total_payable_to_owner: totalPayable,
    amount_paid: amountPaid,
    balance_due: balanceDue,
    payment_status: paymentStatus,
    is_locked: isLocked,
    paid_at: rawInv.paid_at ? String(rawInv.paid_at) : null,
    closed_at: rawInv.closed_at ? String(rawInv.closed_at) : null,
    keb_account_id: rawInv.keb_account_id ? String(rawInv.keb_account_id) : undefined,
    water_reference: rawInv.water_reference ? String(rawInv.water_reference) : undefined,
    motor_bill_amount:
      rawInv.motor_bill_amount !== undefined && rawInv.motor_bill_amount !== ''
        ? toNum(rawInv.motor_bill_amount, 0)
        : undefined,
    others_amount:
      rawInv.others_amount !== undefined && rawInv.others_amount !== ''
        ? toNum(rawInv.others_amount, 0)
        : undefined,
  };
}

const VALID_EXPENSE_CATEGORIES = new Set<ExpenseCategory>([
  'Plumbing / Repairs',
  'Painting & Maintenance',
  'Property Tax & Municipal',
  'Common Area EB / Water',
  'Cleaning & Security',
  'Other',
]);

function migrateExpenseRecord(raw: Record<string, unknown>): ExpenseRecord {
  const dateStr = safeUiText(raw.date, new Date().toISOString().slice(0, 10));
  const rawMonth = safeUiText(raw.month, '').trim();
  const monthStr = rawMonth || dateStr.slice(0, 7);
  const rawCategory = safeUiText(raw.category, 'Other') as ExpenseCategory;
  return {
    id: safeUiText(raw.id, `EXP-${Date.now()}`),
    date: dateStr,
    month: monthStr,
    house_id: safeUiText(raw.house_id, 'OTHER'),
    house_name: safeUiText(raw.house_name, 'General / Other'),
    category: VALID_EXPENSE_CATEGORIES.has(rawCategory) ? rawCategory : 'Other',
    description: safeUiText(raw.description, ''),
    amount: Math.max(0, toNum(raw.amount, 0)),
    created_by: safeUiText(raw.created_by, 'Owner'),
  };
}

function migrateDataset(raw: EstateDataset): EstateDataset {
  const rawSettings = (raw.settings || {}) as unknown as Record<string, unknown>;
  const { service_account_email: _ignoredEmail, ...cleanRawSettings } = rawSettings;
  const mergedSettings: AppSettings = {
    ...DEFAULT_APP_SETTINGS,
    ...(cleanRawSettings as Partial<AppSettings>),
  };

  return {
    ...raw,
    tenants: Array.isArray(raw.tenants)
      ? raw.tenants.map((t) =>
          migrateTenantRecord(t as unknown as Record<string, unknown>)
        )
      : [],
    invoices: Array.isArray(raw.invoices)
      ? raw.invoices.map((inv) =>
          migrateInvoiceRecord(inv as unknown as Record<string, unknown>)
        )
      : [],
    expenses: Array.isArray(raw.expenses)
      ? raw.expenses.map((exp) =>
          migrateExpenseRecord(exp as unknown as Record<string, unknown>)
        )
      : INITIAL_EXPENSES,
    settings: mergedSettings,
  };
}

function loadLocalDataset(): EstateDataset {
  try {
    const raw =
      localStorage.getItem(LOCAL_STORAGE_KEY) ||
      localStorage.getItem('srpk_hierarchy_estate_v4') ||
      localStorage.getItem('srpk_hierarchy_estate_v3');
    if (!raw) return INITIAL_ESTATE_DATASET;
    const parsed = JSON.parse(raw) as EstateDataset;
    if (!Array.isArray(parsed?.properties) || !Array.isArray(parsed?.units)) {
      return INITIAL_ESTATE_DATASET;
    }
    return migrateDataset(parsed);
  } catch {
    return INITIAL_ESTATE_DATASET;
  }
}

/**
 * Recalculates ONLY Unpaid invoices in the current or upcoming billing cycles
 * (>= current YYYY-MM) from upstream properties, units, tenants, building maintenance bills,
 * utility readings, and prior arrears.
 * STRICTLY freezes Paid, Partially Paid, Locked, and past/historical invoices.
 */
function recalculateOpenInvoices(
  state: EstateDataset,
  filterFn: (inv: InvoiceRecord) => boolean
): { nextInvoices: InvoiceRecord[]; updatedInvoices: InvoiceRecord[] } {
  const currentCycleMonth = getCurrentCycleMonthKey();
  const updatedInvoices: InvoiceRecord[] = [];
  const nextInvoices = state.invoices.map((inv) => {
    if (isInvoiceProtectedFromAutoSync(inv, currentCycleMonth)) {
      return inv;
    }
    if (!filterFn(inv)) return inv;

    const property = state.properties.find((p) => p.property_id === inv.property_id);
    const unit = state.units.find((u) => u.unit_id === inv.unit_id);
    const tenant = state.tenants.find((t) => t.id === inv.tenant_id);
    const reading = state.utilityReadings.find(
      (r) => r.unit_id === inv.unit_id && r.billing_month === inv.billing_month
    );
    const houseMaint = state.houseMaintenanceBills.find(
      (m) =>
        m.property_id === inv.property_id && m.billing_month === inv.billing_month
    );

    const rentAmount = tenant
      ? tenant.lease_type === 'Lease'
        ? 0
        : tenant.monthly_rent
      : inv.rent_amount;
    const tenantCleaningFee = tenant
      ? tenant.monthly_maintenance_charge
      : inv.tenant_cleaning_fee;
    const leaseType = tenant?.lease_type ?? inv.lease_type;

    const unitCount = state.units.filter(
      (u) => u.property_id === inv.property_id
    ).length;
    const bldgTotal = houseMaint?.total_house_maintenance ?? 0;
    const bldgShare =
      houseMaint && unitCount > 0 ? Math.round(bldgTotal / unitCount) : 0;
    const bldgItems = houseMaint
      ? [
          {
            name: `Common Motor Electricity (${property?.utility_provider || 'EB'})`,
            amount: houseMaint.common_eb_amount,
          },
          ...houseMaint.additional_charges.map((c) => ({
            name: c.charge_name,
            amount: c.charge_amount,
          })),
        ]
      : [];

    const waterRate = tenant?.water_charge ?? reading?.water_rate ?? inv.water_rate;
    const prev1 = reading?.prev_reading_1 ?? inv.water_prev_1;
    const curr1 = reading?.curr_reading_1 ?? inv.water_curr_1;
    const prev2 = reading?.prev_reading_2 ?? inv.water_prev_2;
    const curr2 = reading?.curr_reading_2 ?? inv.water_curr_2;
    const netUnits = reading?.net_consumption ?? inv.water_net_units;
    const waterAmount = Math.round(netUnits * waterRate);

    const ebAmount = reading?.eb_bill_amount ?? inv.eb_amount;
    const ebCollectionMode = resolveEbCollectionMode(inv);
    const ebPaidToOwner = ebCollectionMode === 'Paid to Owner';
    const ebPaidDate =
      ebCollectionMode === 'Unpaid'
        ? null
        : inv.eb_paid_date
          ? String(inv.eb_paid_date)
          : null;

    const priorInvoices = state.invoices
      .filter(
        (other) =>
          other.tenant_id === inv.tenant_id &&
          other.billing_month < inv.billing_month
      )
      .sort((a, b) => b.billing_month.localeCompare(a.billing_month));
    const latestPrior = priorInvoices[0];
    const carriedForward =
      latestPrior &&
      latestPrior.payment_status === 'Partially Paid & Closed' &&
      latestPrior.balance_due > 0
        ? latestPrior.balance_due
        : inv.carried_forward_balance;

    const totalBillValue =
      rentAmount +
      tenantCleaningFee +
      bldgShare +
      waterAmount +
      ebAmount +
      carriedForward;
    const totalPayableToOwner =
      rentAmount +
      tenantCleaningFee +
      bldgShare +
      waterAmount +
      (ebPaidToOwner ? ebAmount : 0) +
      carriedForward;

    const cappedPaid = Math.min(inv.amount_paid, totalPayableToOwner);
    const balanceDue = Math.max(0, totalPayableToOwner - cappedPaid);

    const motorFromMaint =
      houseMaint && unitCount > 0 ? Math.round(houseMaint.common_eb_amount / unitCount) : 0;
    const othersFromMaint = Math.max(0, bldgShare - motorFromMaint) + carriedForward;

    const rebuiltWaterRef = buildDefaultWaterReference({
      waterRr1: unit?.water_rr_number,
      waterRr2: unit?.water_rr_number2,
      prev1,
      curr1,
      prev2,
      curr2,
    });

    const recalced: InvoiceRecord = {
      ...inv,
      property_name: property?.property_name ?? inv.property_name,
      unit_name: unit?.unit_name ?? inv.unit_name,
      unit_type: unit?.unit_type ?? inv.unit_type,
      floor: unit?.floor ?? inv.floor,
      tenant_name: tenant?.full_name ?? inv.tenant_name,
      whatsapp_phone: tenant?.whatsapp_phone ?? inv.whatsapp_phone,
      lease_type: leaseType,
      rent_amount: rentAmount,
      tenant_cleaning_fee: tenantCleaningFee,
      building_maintenance_total: bldgTotal,
      building_unit_count: unitCount,
      building_maintenance_share: bldgShare,
      building_maintenance_items: bldgItems,
      eb_amount: ebAmount,
      eb_collection_mode: ebCollectionMode,
      eb_paid_to_owner: ebPaidToOwner,
      eb_paid_date: ebPaidDate,
      water_prev_1: prev1,
      water_curr_1: curr1,
      water_prev_2: prev2,
      water_curr_2: curr2,
      water_net_units: netUnits,
      water_rate: waterRate,
      water_amount: waterAmount,
      carried_forward_balance: carriedForward,
      total_bill_value: totalBillValue,
      total_payable_to_owner: totalPayableToOwner,
      amount_paid: cappedPaid,
      balance_due: balanceDue,
      keb_account_id: unit?.eb_rr_number || inv.keb_account_id || '',
      water_reference: rebuiltWaterRef || inv.water_reference || '',
      motor_bill_amount: motorFromMaint,
      others_amount: othersFromMaint,
    };

    updatedInvoices.push(recalced);
    return recalced;
  });

  return { nextInvoices, updatedInvoices };
}

function AppContent() {
  const { isDesktopLayout } = useLayoutMode();
  const [session, setSession] = useState<AuthSession | null>(loadPersistedAuthSession);
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [autoLockTimer, setAutoLockTimer] = useState<AutoLockTimerMode>(() =>
    loadAutoLockTimerMode()
  );
  const [dataset, setDataset] = useState<EstateDataset>(loadLocalDataset);
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [billingMonth, setBillingMonth] = useState<string>('2026-11');
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>('ALL');

  // Biometric post-login enrollment prompt state
  const [biometricSupported, setBiometricSupported] = useState(false);
  const [showBiometricPrompt, setShowBiometricPrompt] = useState(false);
  const [biometricPromptFeedback, setBiometricPromptFeedback] = useState<string | null>(
    null
  );

  // Contextual navigation triggers
  const [meterUnitId, setMeterUnitId] = useState<string | null>(null);
  const [maintPropertyId, setMaintPropertyId] = useState<string | null>(null);
  const [onboardUnitId, setOnboardUnitId] = useState<string | null>(null);
  const [moveOutUnitId, setMoveOutUnitId] = useState<string | null>(null);

  // Supabase Cloud Sync State
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    isSupabaseConfigured ? 'Synced' : 'Offline/Error'
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [pullFeedback, setPullFeedback] = useState<string | null>(null);

  // Settings & PWA Install Modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);

  const initialFetchDoneForUserRef = useRef<string | null>(null);
  const datasetRef = useRef(dataset);
  datasetRef.current = dataset;

  const handleRefreshFromSupabase = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!isSupabaseConfigured) {
        setSyncStatus('Offline/Error');
        if (!silent) {
          setPullFeedback(
            'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.'
          );
        }
        return;
      }

      setIsRefreshing(true);
      if (!silent) {
        setPullFeedback(null);
      }
      setSyncStatus('Syncing...');

      try {
        const pulled = await fetchEstateDataFromSupabase();
        setDataset((prev) => ({
          ...prev,
          properties: pulled.properties,
          units: pulled.units,
          tenants: pulled.tenants,
          houseMaintenanceBills: pulled.houseMaintenanceBills,
          utilityReadings: pulled.utilityReadings,
          invoices: pulled.invoices,
          expenses: pulled.expenses,
          settings: {
            ...prev.settings,
            ...pulled.settings,
            auto_lock_timer: prev.settings.auto_lock_timer,
            last_synced_at: new Date().toISOString(),
          },
        }));
        setSyncStatus('Synced');
        if (!silent) {
          setPullFeedback(
            `Synced from Supabase: ${pulled.properties.length} properties, ${pulled.units.length} units, ${pulled.tenants.length} tenants, ${pulled.invoices.length} invoices.`
          );
        }
      } catch (err) {
        setSyncStatus('Offline/Error');
        setPullFeedback(
          formatErrorMessage(
            err,
            'Could not sync data from Supabase. Check your schema and network.'
          )
        );
      } finally {
        setIsRefreshing(false);
      }
    },
    []
  );

  const lockApp = useCallback((noticeMessage: unknown, alsoSignOutSupabase = false) => {
    savePersistedAuthSession(null);
    if (alsoSignOutSupabase) {
      initialFetchDoneForUserRef.current = null;
      void signOutSupabaseAccount();
    }
    setSession(null);
    setShowSettingsModal(false);
    setShowInstallModal(false);
    setShowBiometricPrompt(false);
    setBiometricPromptFeedback(null);
    setActiveView('dashboard');
    setLockNotice(formatErrorMessage(noticeMessage, 'Session locked.'));
  }, []);

  // Listen to Supabase Auth state changes (PASSWORD_RECOVERY, SIGNED_OUT, token refresh)
  useEffect(() => {
    if (!supabase) return;
    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, sbSession) => {
      if (event === 'SIGNED_OUT') {
        initialFetchDoneForUserRef.current = null;
        savePersistedAuthSession(null);
        setSession(null);
        return;
      }

      if (event === 'PASSWORD_RECOVERY' && sbSession?.user) {
        const nextSession = mapSupabaseUserToSession(
          sbSession.user,
          sbSession.access_token,
          'password'
        );
        savePersistedAuthSession(nextSession);
        setSession(nextSession);
        setLockNotice(null);
        setActiveView('profile');
        setPullFeedback('Password recovery verified — update your password below.');
        return;
      }

      if (sbSession?.user && sbSession.access_token) {
        setSession((prev) => {
          if (!prev || prev.userId !== sbSession.user.id) return prev;
          const updated: AuthSession = {
            ...prev,
            authToken: sbSession.access_token,
          };
          savePersistedAuthSession(updated);
          return updated;
        });
      }
    });

    return () => {
      subscription.unsubscribe();
    };
  }, []);

  // Initial device checks + deep-link query params
  useEffect(() => {
    try {
      localStorage.removeItem('srpk_service_account_json');
    } catch {
      // ignore storage cleanup errors
    }
    void isPlatformBiometricSupported().then(setBiometricSupported);

    const params = new URLSearchParams(window.location.search);
    const viewParam = params.get('view');
    if (viewParam === 'invoices' || viewParam === 'tenants') {
      setActiveView(viewParam);
      window.history.replaceState({}, '', window.location.pathname);
    }
  }, []);

  // Fetch initial estate data from Supabase whenever a user signs in
  useEffect(() => {
    if (!session || !isSupabaseConfigured) return;
    if (initialFetchDoneForUserRef.current === session.userId) return;
    initialFetchDoneForUserRef.current = session.userId;
    void handleRefreshFromSupabase({ silent: true });
  }, [session, handleRefreshFromSupabase]);

  // Keep localStorage cache synchronized with state
  useEffect(() => {
    try {
      localStorage.setItem(LOCAL_STORAGE_KEY, JSON.stringify(dataset));
    } catch {
      // ignore storage quota errors
    }
  }, [dataset]);

  const handleAuthenticated = async (nextSession: AuthSession) => {
    setLockNotice(null);
    savePersistedAuthSession(nextSession);
    setSession(nextSession);
    setBiometricPromptFeedback(null);

    if (nextSession.loginMethod === 'password') {
      const supported = await isPlatformBiometricSupported();
      setBiometricSupported(supported);
      if (supported && !isBiometricEnrolledForUser(nextSession.userId)) {
        setShowBiometricPrompt(true);
      }
    } else {
      setShowBiometricPrompt(false);
    }
  };

  const handleChangeAutoLockTimer = useCallback((mode: AutoLockTimerMode) => {
    saveAutoLockTimerMode(mode);
    setAutoLockTimer(mode);
    setDataset((prev) => ({
      ...prev,
      settings: {
        ...prev.settings,
        auto_lock_timer: mode,
      },
    }));
  }, []);

  // Automatic Session Timeout (15s check) + Background/Re-Launch Lock
  useEffect(() => {
    if (!session) return;

    recordLastActivityTimestamp(Date.now());
    let lastRecordedMs = Date.now();

    const handleUserActivity = () => {
      const now = Date.now();
      if (now - lastRecordedMs >= 1000) {
        lastRecordedMs = now;
        recordLastActivityTimestamp(now);
      }
    };

    const activityEvents: Array<keyof WindowEventMap> = [
      'click',
      'touchstart',
      'mousemove',
      'keydown',
      'scroll',
    ];
    activityEvents.forEach((evt) => {
      window.addEventListener(evt, handleUserActivity, { passive: true });
    });

    const intervalId = window.setInterval(() => {
      const check = evaluateSessionLockStatus(autoLockTimer);
      if (check.locked) {
        lockApp(check.reason || 'Session locked due to inactivity.');
      }
    }, 15000);

    const handleVisibilityOrFocus = () => {
      if (document.visibilityState === 'hidden') {
        recordHiddenAtTimestamp(Date.now());
        if (autoLockTimer === 'immediate') {
          lockApp('App locked when moved to background.');
        }
        return;
      }

      const check = evaluateSessionLockStatus(autoLockTimer);
      if (check.locked) {
        lockApp(
          check.reason || 'Session locked for security after leaving the app.'
        );
      } else {
        clearHiddenAtTimestamp();
        const now = Date.now();
        lastRecordedMs = now;
        recordLastActivityTimestamp(now);
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityOrFocus);
    window.addEventListener('focus', handleVisibilityOrFocus);

    return () => {
      activityEvents.forEach((evt) => {
        window.removeEventListener(evt, handleUserActivity);
      });
      window.clearInterval(intervalId);
      document.removeEventListener('visibilitychange', handleVisibilityOrFocus);
      window.removeEventListener('focus', handleVisibilityOrFocus);
    };
  }, [session, autoLockTimer, lockApp]);

  const handleEnableBiometricPrompt = async () => {
    if (!session) return;
    setBiometricPromptFeedback(null);
    const res = await registerPlatformBiometric(session.userId, session.fullName);
    if (res.ok) {
      setShowBiometricPrompt(false);
      setPullFeedback(
        `Biometric Quick Login enabled for ${session.fullName} on this device.`
      );
    } else {
      setBiometricPromptFeedback(
        formatErrorMessage(
          'error' in res ? res.error : res,
          'Biometric enrollment failed.'
        )
      );
    }
  };

  // Helper to run Supabase mutations cleanly with SyncStatus & readable errors
  const persistSupabaseMutation = async (
    task: () => Promise<void>,
    fallbackError: string
  ): Promise<boolean> => {
    if (!isSupabaseConfigured) return false;
    setSyncStatus('Syncing...');
    try {
      await task();
      setSyncStatus('Synced');
      setDataset((prev) => ({
        ...prev,
        settings: { ...prev.settings, last_synced_at: new Date().toISOString() },
      }));
      return true;
    } catch (err) {
      setSyncStatus('Offline/Error');
      setPullFeedback(formatErrorMessage(err, fallbackError));
      return false;
    }
  };

  // Seed Sample Properties, Units, Tenants & Expenses into Supabase on explicit button click
  const handleSeedSampleData = () => {
    void persistSupabaseMutation(async () => {
      for (const unit of INITIAL_ESTATE_DATASET.units) {
        const house = INITIAL_ESTATE_DATASET.properties.find(
          (p) => p.property_id === unit.property_id
        );
        await upsertPropertyToSupabase(unit, house);
      }
      for (const tenant of INITIAL_ESTATE_DATASET.tenants) {
        await upsertTenantToSupabase(tenant);
      }
      if (INITIAL_ESTATE_DATASET.expenses.length > 0) {
        await upsertExpensesToSupabase(
          INITIAL_ESTATE_DATASET.expenses,
          INITIAL_ESTATE_DATASET.units
        );
      }
      await handleRefreshFromSupabase({ silent: true });
      setPullFeedback('Sample properties, units, and tenants loaded into Supabase.');
    }, 'Failed seeding sample properties into Supabase.');
  };

  // OLTP Mutation Handlers — Properties (Houses)
  const handleSaveProperty = (property: PropertyHouse, isNew: boolean) => {
    const prevState = datasetRef.current;
    const nextProperties = isNew
      ? [...prevState.properties, property]
      : prevState.properties.map((p) =>
          p.property_id === property.property_id ? property : p
        );
    const tempState = { ...prevState, properties: nextProperties };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) => inv.property_id === property.property_id
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    const childUnits = prevState.units.filter(
      (u) => u.property_id === property.property_id
    );
    void persistSupabaseMutation(async () => {
      for (const u of childUnits) {
        await upsertPropertyToSupabase(u, property);
      }
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed saving property updates to Supabase.');
  };

  const handleDeleteProperty = (propertyId: string) => {
    const prevState = datasetRef.current;
    const nextProperties = prevState.properties.filter(
      (p) => p.property_id !== propertyId
    );
    const removedUnits = prevState.units.filter(
      (u) => u.property_id === propertyId
    );
    const nextUnits = prevState.units.filter((u) => u.property_id !== propertyId);
    setDataset((prev) => ({
      ...prev,
      properties: nextProperties,
      units: nextUnits,
    }));
    if (selectedPropertyId === propertyId) {
      setSelectedPropertyId('ALL');
    }
    void persistSupabaseMutation(async () => {
      for (const u of removedUnits) {
        await deletePropertyFromSupabase(u.unit_id);
      }
    }, 'Failed deleting property units from Supabase.');
  };

  // OLTP Mutation Handlers — Child Units
  const handleSaveUnit = (unit: Unit, isNew: boolean) => {
    const prevState = datasetRef.current;
    const nextUnits = isNew
      ? [...prevState.units, unit]
      : prevState.units.map((u) => (u.unit_id === unit.unit_id ? unit : u));
    const tempState = { ...prevState, units: nextUnits };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) => inv.property_id === unit.property_id
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    const parentHouse = prevState.properties.find(
      (p) => p.property_id === unit.property_id
    );
    void persistSupabaseMutation(async () => {
      await upsertPropertyToSupabase(unit, parentHouse);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed saving unit to Supabase.');
  };

  const handleDeleteUnit = (unitId: string) => {
    const prevState = datasetRef.current;
    const existing = prevState.units.find((u) => u.unit_id === unitId);
    const nextUnits = prevState.units.filter((u) => u.unit_id !== unitId);
    const tempState = { ...prevState, units: nextUnits };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) => Boolean(existing && inv.property_id === existing.property_id)
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    void persistSupabaseMutation(async () => {
      await deletePropertyFromSupabase(unitId);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed deleting unit from Supabase.');
  };

  // OLTP Mutation Handlers — Tenant Onboarding, Profile Edits & Move-Out
  const handleCompleteOnboarding = (payload: {
    tenant: TenantRecord;
    unitUpdate: Unit;
  }) => {
    const prevState = datasetRef.current;
    const nextTenants = [payload.tenant, ...prevState.tenants];
    const nextUnits = prevState.units.map((u) =>
      u.unit_id === payload.unitUpdate.unit_id ? payload.unitUpdate : u
    );

    setDataset((prev) => ({
      ...prev,
      tenants: nextTenants,
      units: nextUnits,
    }));

    const parentHouse = prevState.properties.find(
      (p) => p.property_id === payload.unitUpdate.property_id
    );
    void persistSupabaseMutation(async () => {
      await upsertPropertyToSupabase(payload.unitUpdate, parentHouse);
      await upsertTenantToSupabase(payload.tenant);
      setPullFeedback(
        `${payload.tenant.full_name} onboarded to unit ${payload.unitUpdate.unit_name}.`
      );
    }, 'Failed onboarding tenant in Supabase.');
  };

  const handleUpdateTenant = (updatedTenant: TenantRecord) => {
    const prevState = datasetRef.current;
    const currentCycleMonth = getCurrentCycleMonthKey();
    const nextTenants = prevState.tenants.map((t) =>
      t.id === updatedTenant.id ? updatedTenant : t
    );

    const protectedMonthKeys = new Set(
      prevState.invoices
        .filter((inv) => isInvoiceProtectedFromAutoSync(inv, currentCycleMonth))
        .map((inv) => `${inv.unit_id}::${inv.billing_month}`)
    );

    const changedReadings: UtilityReading[] = [];
    const nextReadings = prevState.utilityReadings.map((r) => {
      if (r.unit_id !== updatedTenant.unit_id) return r;
      if (r.billing_month < currentCycleMonth) return r;
      if (protectedMonthKeys.has(`${r.unit_id}::${r.billing_month}`)) return r;
      const nextWaterAmount = Math.round(r.net_consumption * updatedTenant.water_charge);
      if (
        r.water_rate === updatedTenant.water_charge &&
        r.water_bill_amount === nextWaterAmount
      ) {
        return r;
      }
      const nextReading = {
        ...r,
        water_rate: updatedTenant.water_charge,
        water_bill_amount: nextWaterAmount,
      };
      changedReadings.push(nextReading);
      return nextReading;
    });

    const tempState = {
      ...prevState,
      tenants: nextTenants,
      utilityReadings: nextReadings,
    };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) => inv.tenant_id === updatedTenant.id
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    if (updatedInvoices.length > 0) {
      setPullFeedback(
        `Updated ${updatedTenant.full_name} and auto-synced ${updatedInvoices.length} unpaid/upcoming bill(s).`
      );
    }

    void persistSupabaseMutation(async () => {
      await upsertTenantToSupabase(updatedTenant);
      if (changedReadings.length > 0) {
        await upsertUtilityReadingsToSupabase(changedReadings, nextTenants);
      }
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed updating tenant in Supabase.');
  };

  const handleCompleteMoveOut = (payload: {
    tenantId: string;
    unitId: string;
    move_out_date: string;
    deductions: DeductionRow[];
    final_refundable_amount: number;
  }) => {
    const prevState = datasetRef.current;
    const targetTenant = prevState.tenants.find((t) => t.id === payload.tenantId);
    const updatedTenant: TenantRecord | null = targetTenant
      ? {
          ...targetTenant,
          is_active: false,
          move_out_date: payload.move_out_date,
          deductions: payload.deductions,
          final_refundable_amount: payload.final_refundable_amount,
        }
      : null;

    const nextTenants = prevState.tenants.map((t) =>
      t.id === payload.tenantId && updatedTenant ? updatedTenant : t
    );
    const targetUnit = prevState.units.find((u) => u.unit_id === payload.unitId);
    const updatedUnit: Unit | null = targetUnit
      ? { ...targetUnit, status: 'VACANT', current_tenant_id: null }
      : null;
    const nextUnits = prevState.units.map((u) =>
      u.unit_id === payload.unitId && updatedUnit ? updatedUnit : u
    );

    setDataset((prev) => ({
      ...prev,
      tenants: nextTenants,
      units: nextUnits,
    }));

    const parentHouse = updatedUnit
      ? prevState.properties.find((p) => p.property_id === updatedUnit.property_id)
      : undefined;

    void persistSupabaseMutation(async () => {
      if (updatedTenant) {
        await upsertTenantToSupabase(updatedTenant);
      }
      if (updatedUnit) {
        await upsertPropertyToSupabase(updatedUnit, parentHouse);
      }
      setPullFeedback(
        `${targetTenant?.full_name || 'Tenant'} moved out and unit marked VACANT.`
      );
    }, 'Failed saving move-out settlement to Supabase.');
  };

  // OLTP Mutation Handlers — Building Maintenance (1 bill per property per month)
  const handleSaveHouseMaintenanceBill = (
    bill: HouseMaintenanceBill,
    isEdit: boolean
  ) => {
    const prevState = datasetRef.current;
    const nextBills = isEdit
      ? prevState.houseMaintenanceBills.map((m) => (m.id === bill.id ? bill : m))
      : [bill, ...prevState.houseMaintenanceBills];
    const tempState = { ...prevState, houseMaintenanceBills: nextBills };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) =>
        inv.property_id === bill.property_id &&
        inv.billing_month === bill.billing_month
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    if (updatedInvoices.length > 0) {
      setPullFeedback(
        `Maintenance saved and auto-synced to ${updatedInvoices.length} unpaid/upcoming bill(s).`
      );
    }

    const targetPropRowId =
      prevState.units.find((u) => u.property_id === bill.property_id)?.unit_id || '';
    void persistSupabaseMutation(async () => {
      if (!targetPropRowId) {
        throw new Error(
          'Add at least one unit under this property before saving maintenance to Supabase.'
        );
      }
      await upsertMaintenanceBillToSupabase(bill, targetPropRowId);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed saving maintenance bill to Supabase.');
  };

  // OLTP Mutation Handlers — Utility Meter Readings & EB
  const handleSaveUtilityReading = (reading: UtilityReading, isNew: boolean) => {
    const prevState = datasetRef.current;
    const nextUnits = prevState.units.map((u) =>
      u.unit_id === reading.unit_id
        ? {
            ...u,
            last_water_reading_1: reading.curr_reading_1,
            last_water_reading_2: reading.curr_reading_2,
          }
        : u
    );
    const nextReadings = isNew
      ? [reading, ...prevState.utilityReadings]
      : prevState.utilityReadings.map((r) => (r.id === reading.id ? reading : r));

    const tempState = {
      ...prevState,
      units: nextUnits,
      utilityReadings: nextReadings,
    };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) =>
        inv.unit_id === reading.unit_id &&
        inv.billing_month === reading.billing_month
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    if (updatedInvoices.length > 0) {
      setPullFeedback(
        `Meter reading saved and auto-synced to ${updatedInvoices.length} unpaid/upcoming bill(s).`
      );
    }

    void persistSupabaseMutation(async () => {
      await upsertUtilityReadingsToSupabase([reading], prevState.tenants);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed saving utility reading to Supabase.');
  };

  const handleSaveUtilityReadingsBatch = (readings: UtilityReading[]) => {
    if (readings.length === 0) return;
    const prevState = datasetRef.current;
    const readingByUnitId = new Map<string, UtilityReading>();
    readings.forEach((r) => readingByUnitId.set(r.unit_id, r));

    const nextUnits = prevState.units.map((u) => {
      const r = readingByUnitId.get(u.unit_id);
      if (!r) return u;
      return {
        ...u,
        last_water_reading_1: r.curr_reading_1,
        last_water_reading_2: r.curr_reading_2,
      };
    });

    const replacedKeys = new Set(
      readings.map((r) => `${r.unit_id}::${r.billing_month}`)
    );
    const retainedReadings = prevState.utilityReadings.filter(
      (r) => !replacedKeys.has(`${r.unit_id}::${r.billing_month}`)
    );
    const nextReadings = [...readings, ...retainedReadings];

    const tempState = {
      ...prevState,
      units: nextUnits,
      utilityReadings: nextReadings,
    };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) => replacedKeys.has(`${inv.unit_id}::${inv.billing_month}`)
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    if (updatedInvoices.length > 0) {
      setPullFeedback(
        `Meter readings saved and auto-synced to ${updatedInvoices.length} unpaid/upcoming bill(s).`
      );
    }

    void persistSupabaseMutation(async () => {
      await upsertUtilityReadingsToSupabase(readings, prevState.tenants);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed saving utility readings batch to Supabase.');
  };

  // OLTP Mutation Handlers — Invoices (with Supabase duplicate guard & rollback)
  const handleCreateInvoice = (invoice: InvoiceRecord) => {
    const nextInvoices = [invoice, ...datasetRef.current.invoices];
    setDataset((prev) => ({
      ...prev,
      invoices: nextInvoices,
    }));

    void (async () => {
      if (!isSupabaseConfigured) return;
      setSyncStatus('Syncing...');
      try {
        await insertInvoiceToSupabase(invoice);
        setSyncStatus('Synced');
      } catch (err) {
        setSyncStatus('Offline/Error');
        setDataset((prev) => ({
          ...prev,
          invoices: prev.invoices.filter((i) => i.id !== invoice.id),
        }));
        setPullFeedback(
          formatErrorMessage(err, 'Failed creating invoice in Supabase.')
        );
      }
    })();
  };

  const handleUpdateInvoice = (updatedInvoice: InvoiceRecord) => {
    const prevState = datasetRef.current;
    const nextInvoicesRaw = prevState.invoices.map((inv) =>
      inv.id === updatedInvoice.id ? updatedInvoice : inv
    );
    const tempState = { ...prevState, invoices: nextInvoicesRaw };
    const { nextInvoices, updatedInvoices } = recalculateOpenInvoices(
      tempState,
      (inv) =>
        inv.tenant_id === updatedInvoice.tenant_id &&
        inv.billing_month > updatedInvoice.billing_month
    );

    setDataset({ ...tempState, invoices: nextInvoices });
    void persistSupabaseMutation(async () => {
      await upsertInvoiceToSupabase(updatedInvoice);
      for (const inv of updatedInvoices) {
        await upsertInvoiceToSupabase(inv);
      }
    }, 'Failed updating invoice status in Supabase.');
  };

  // OLTP Mutation Handlers — Expenses
  const handleAddExpensesBatch = (newExpenses: ExpenseRecord[]) => {
    const prevUnits = datasetRef.current.units;
    const nextExpenses = [...newExpenses, ...(datasetRef.current.expenses || [])];
    setDataset((prev) => ({
      ...prev,
      expenses: nextExpenses,
    }));
    void persistSupabaseMutation(async () => {
      await upsertExpensesToSupabase(newExpenses, prevUnits);
    }, 'Failed saving expenses to Supabase.');
  };

  const handleUpdateExpense = (updated: ExpenseRecord) => {
    const prevUnits = datasetRef.current.units;
    const nextExpenses = (datasetRef.current.expenses || []).map((exp) =>
      exp.id === updated.id ? updated : exp
    );
    setDataset((prev) => ({
      ...prev,
      expenses: nextExpenses,
    }));
    void persistSupabaseMutation(async () => {
      await upsertExpensesToSupabase([updated], prevUnits);
    }, 'Failed updating expense in Supabase.');
  };

  const handleDeleteExpense = (expenseId: string) => {
    const nextExpenses = (datasetRef.current.expenses || []).filter(
      (exp) => exp.id !== expenseId
    );
    setDataset((prev) => ({
      ...prev,
      expenses: nextExpenses,
    }));
    void persistSupabaseMutation(async () => {
      await deleteExpenseFromSupabase(expenseId);
    }, 'Failed deleting expense from Supabase.');
  };

  const handleSaveSettings = (nextSettings: AppSettings) => {
    if (isValidAutoLockMode(nextSettings.auto_lock_timer)) {
      saveAutoLockTimerMode(nextSettings.auto_lock_timer);
      setAutoLockTimer(nextSettings.auto_lock_timer);
    }
    setDataset((prev) => ({
      ...prev,
      settings: nextSettings,
    }));
    void persistSupabaseMutation(async () => {
      await saveAppSettingsToSupabase(nextSettings);
    }, 'Failed saving settings to Supabase.');
  };

  const pendingInvoiceCount = useMemo(
    () =>
      dataset.invoices.filter(
        (inv) =>
          inv.billing_month === billingMonth &&
          (inv.payment_status === 'Unpaid' || inv.payment_status === 'Partially Paid')
      ).length,
    [dataset.invoices, billingMonth]
  );

  const activeTenantCount = useMemo(
    () => dataset.tenants.filter((t) => t.is_active).length,
    [dataset.tenants]
  );

  const monthSelectOptions = useMemo(() => {
    const set = new Set<string>(['2026-12', '2026-11', '2026-10', billingMonth]);
    dataset.invoices.forEach((inv) => {
      if (inv.billing_month) set.add(inv.billing_month);
    });
    (dataset.expenses || []).forEach((exp) => {
      if (exp.month) set.add(exp.month);
    });
    return Array.from(set).sort((a, b) => b.localeCompare(a));
  }, [dataset.invoices, dataset.expenses, billingMonth]);

  if (!session) {
    return (
      <LoginGate
        lockNotice={lockNotice}
        onDismissNotice={() => setLockNotice(null)}
        onAuthenticated={(nextSession) => void handleAuthenticated(nextSession)}
      />
    );
  }

  const isReadOnly = session.accessType === 'viewer';
  const senderSignature = session.fullName
    ? `${session.fullName}, House Owner`
    : dataset.settings.merchant_name || 'SRKP Rental Management';

  const desktopTitleMap: Record<AppView, string> = {
    dashboard: 'Master Dashboard',
    properties: 'Houses & Properties',
    units: 'Units & RR Numbers',
    tenants: 'Tenants & Leases',
    meters: 'Utility Meter Capture',
    maintenance: 'Building Maintenance Bills',
    invoices: 'Invoices & WhatsApp',
    expenses: 'Expenses & P&L',
    'add-expense': 'Record Batch Expenses',
    announcements: 'Tenant Announcements',
    profile: 'Profile & Security',
  };

  const mainViewContent = (
    <>
      {activeView === 'dashboard' && (
          <MasterDashboard
            session={session}
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            houseMaintenanceBills={dataset.houseMaintenanceBills}
            utilityReadings={dataset.utilityReadings}
            invoices={dataset.invoices}
            billingMonth={billingMonth}
            selectedPropertyId={selectedPropertyId}
            ownerWhatsappPhone={dataset.settings.owner_whatsapp_phone}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            onOpenProperties={() => setActiveView('properties')}
            onOpenUnits={() => setActiveView('units')}
            onOpenTenants={() => setActiveView('tenants')}
            onOpenInvoices={() => setActiveView('invoices')}
            onOpenMeters={() => {
              setMeterUnitId(null);
              setActiveView('meters');
            }}
            onOpenMetersForUnit={(unitId) => {
              setMeterUnitId(unitId);
              setActiveView('meters');
            }}
            onOpenMaintenance={() => {
              setMaintPropertyId(null);
              setActiveView('maintenance');
            }}
            onOpenExpenses={() => setActiveView('expenses')}
            onOpenAnnouncements={() => setActiveView('announcements')}
            onOpenSettings={() => {
              if (!isReadOnly) setShowSettingsModal(true);
            }}
            onOpenProfile={() => setActiveView('profile')}
            onRefreshData={() => void handleRefreshFromSupabase()}
            isRefreshing={isRefreshing}
            onQuickLock={() => lockApp('App locked.')}
            onOpenOnboardUnit={(unitId) => {
              if (isReadOnly) return;
              setOnboardUnitId(unitId ?? null);
              setActiveView('tenants');
            }}
            onOpenMoveOutUnit={(unitId) => {
              if (isReadOnly) return;
              setMoveOutUnitId(unitId);
              setActiveView('tenants');
            }}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {(activeView === 'properties' || activeView === 'units') && (
          <UnitsManagementView
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            selectedPropertyId={selectedPropertyId}
            initialTab={activeView === 'units' ? 'units' : 'properties'}
            onBack={() => setActiveView('dashboard')}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            onSaveProperty={handleSaveProperty}
            onDeleteProperty={handleDeleteProperty}
            onSaveUnit={handleSaveUnit}
            onDeleteUnit={handleDeleteUnit}
            isReadOnly={isReadOnly}
          />
        )}

        {activeView === 'tenants' && (
          <TenantLifecycleView
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            invoices={dataset.invoices}
            ownerWhatsappPhone={dataset.settings.owner_whatsapp_phone}
            selectedPropertyId={selectedPropertyId}
            onBack={() => setActiveView('dashboard')}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            initialOnboardUnitId={onboardUnitId}
            initialMoveOutUnitId={moveOutUnitId}
            onClearInitialTriggers={() => {
              setOnboardUnitId(null);
              setMoveOutUnitId(null);
            }}
            onCompleteOnboarding={handleCompleteOnboarding}
            onUpdateTenant={handleUpdateTenant}
            onCompleteMoveOut={handleCompleteMoveOut}
            authToken={session.authToken}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {activeView === 'maintenance' && (
          <MaintenanceView
            properties={dataset.properties}
            units={dataset.units}
            houseMaintenanceBills={dataset.houseMaintenanceBills}
            billingMonth={billingMonth}
            initialPropertyId={maintPropertyId}
            onBack={() => setActiveView('dashboard')}
            onChangeBillingMonth={setBillingMonth}
            onSaveHouseMaintenanceBill={handleSaveHouseMaintenanceBill}
            isReadOnly={isReadOnly}
          />
        )}

        {activeView === 'meters' && (
          <UtilityMeterCapture
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            utilityReadings={dataset.utilityReadings}
            billingMonth={billingMonth}
            selectedPropertyId={selectedPropertyId}
            onBack={() => setActiveView('dashboard')}
            onChangeBillingMonth={setBillingMonth}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            initialUnitId={meterUnitId}
            onSaveUtilityReading={handleSaveUtilityReading}
            onSaveUtilityReadingsBatch={handleSaveUtilityReadingsBatch}
            isReadOnly={isReadOnly}
          />
        )}

        {activeView === 'invoices' && (
          <InvoicesView
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            houseMaintenanceBills={dataset.houseMaintenanceBills}
            utilityReadings={dataset.utilityReadings}
            invoices={dataset.invoices}
            settings={dataset.settings}
            billingMonth={billingMonth}
            selectedPropertyId={selectedPropertyId}
            onBack={() => setActiveView('dashboard')}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            onChangeBillingMonth={setBillingMonth}
            onCreateInvoice={handleCreateInvoice}
            onUpdateInvoice={handleUpdateInvoice}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {activeView === 'expenses' && (
          <ExpensesView
            properties={dataset.properties}
            invoices={dataset.invoices}
            expenses={dataset.expenses || []}
            billingMonth={billingMonth}
            ownerWhatsappPhone={dataset.settings.owner_whatsapp_phone}
            onBack={() => setActiveView('dashboard')}
            onChangeBillingMonth={setBillingMonth}
            onOpenAddExpenses={() => {
              if (!isReadOnly) setActiveView('add-expense');
            }}
            onUpdateExpense={handleUpdateExpense}
            onDeleteExpense={handleDeleteExpense}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {activeView === 'add-expense' && (
          <AddExpensesView
            session={session}
            properties={dataset.properties}
            invoices={dataset.invoices}
            expenses={dataset.expenses || []}
            billingMonth={billingMonth}
            ownerWhatsappPhone={dataset.settings.owner_whatsapp_phone}
            onBack={() => setActiveView('expenses')}
            onChangeBillingMonth={setBillingMonth}
            onSaveExpensesBatch={handleAddExpensesBatch}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {activeView === 'announcements' && (
          <AnnouncementsView
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            utilityReadings={dataset.utilityReadings}
            invoices={dataset.invoices}
            billingMonth={billingMonth}
            selectedPropertyId={selectedPropertyId}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            onBack={() => setActiveView('dashboard')}
            isReadOnly={isReadOnly}
            senderSignature={senderSignature}
          />
        )}

        {activeView === 'profile' && (
          <ProfileView
            session={session}
            onBack={() => setActiveView('dashboard')}
            onLogout={() => lockApp('Signed out of Supabase.', true)}
          />
        )}
    </>
  );

  const biometricBanner = showBiometricPrompt && biometricSupported && (
    <div
      className={`${
        isDesktopLayout ? 'rounded-2xl' : 'mx-3 mt-3 rounded-2xl'
      } border border-[#489E44]/30 bg-white px-4 py-3 shadow-sm flex flex-wrap items-center justify-between gap-3 print:hidden`}
    >
      <div className="flex items-start gap-2.5 min-w-0 flex-1">
        <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#3E8E41]">
          <Fingerprint className="w-4 h-4" />
        </div>
        <div className="min-w-0 flex-1">
          <div className="text-xs font-bold text-[#0f172a]">
            Enable Fingerprint / Face ID Quick Login
          </div>
          <p className="text-[11px] text-gray-500 mt-0.5">
            Sign in as {session.fullName || session.username} with one tap next time.
          </p>
          {biometricPromptFeedback && (
            <p className="text-[11px] font-semibold text-rose-700 mt-1">
              {safeUiText(biometricPromptFeedback)}
            </p>
          )}
        </div>
      </div>
      <div className="flex items-center gap-2 shrink-0">
        <button
          type="button"
          onClick={() => setShowBiometricPrompt(false)}
          className="rounded-xl border border-gray-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-gray-600 hover:bg-gray-50 cursor-pointer"
        >
          Later
        </button>
        <button
          type="button"
          onClick={() => void handleEnableBiometricPrompt()}
          className="inline-flex items-center gap-1 rounded-xl bg-[#489E44] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#3E8E41] cursor-pointer"
        >
          <Fingerprint className="w-3.5 h-3.5" />
          <span>Enable</span>
        </button>
      </div>
    </div>
  );

  const syncNotificationBanner = pullFeedback && !showSettingsModal && (
    <div
      className={`${
        isDesktopLayout ? 'rounded-2xl' : 'mx-3 mt-3 rounded-2xl'
      } border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 flex items-center justify-between gap-2 text-xs font-semibold text-[#3E8E41] print:hidden`}
    >
      <span className="min-w-0 flex-1 break-words">{safeUiText(pullFeedback)}</span>
      <button
        type="button"
        onClick={() => setPullFeedback(null)}
        className="p-1 rounded-lg hover:bg-emerald-100 cursor-pointer shrink-0"
        aria-label="Dismiss sync notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  return (
    <>
      {isDesktopLayout ? (
        <div className="min-h-screen w-full bg-slate-50 flex text-[#0f172a] print:block print:bg-white">
          <DesktopSidebar
            activeView={activeView}
            session={session}
            pendingInvoiceCount={pendingInvoiceCount}
            propertyCount={dataset.properties.length}
            unitCount={dataset.units.length}
            activeTenantCount={activeTenantCount}
            syncStatus={syncStatus}
            isRefreshing={isRefreshing}
            isReadOnly={isReadOnly}
            onSelectView={(view) => {
              if (view === 'meters') setMeterUnitId(null);
              if (view === 'maintenance') setMaintPropertyId(null);
              setActiveView(view);
            }}
            onOpenSettings={() => {
              if (!isReadOnly) setShowSettingsModal(true);
            }}
            onRefresh={() => void handleRefreshFromSupabase()}
            onQuickLock={() => lockApp('App locked.')}
          />

          <div className="flex-1 min-w-0 flex flex-col">
            <header className="sticky top-0 z-30 border-b border-slate-200 bg-white/95 backdrop-blur-sm px-6 py-3 flex flex-wrap items-center justify-between gap-3 print:hidden">
              <div className="flex flex-wrap items-center gap-3 min-w-0">
                <h1 className="text-base font-extrabold tracking-tight text-slate-900 whitespace-nowrap">
                  {desktopTitleMap[activeView]}
                </h1>

                <div className="h-4 w-px bg-slate-200 hidden sm:block" />

                <select
                  aria-label="Global House Filter"
                  value={selectedPropertyId}
                  onChange={(e) => setSelectedPropertyId(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-white cursor-pointer"
                >
                  <option value="ALL">All Houses ({dataset.properties.length})</option>
                  {dataset.properties.map((p) => (
                    <option key={p.property_id} value={p.property_id}>
                      {p.property_name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Global Billing Month"
                  value={billingMonth}
                  onChange={(e) => setBillingMonth(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-1.5 text-xs font-semibold text-slate-800 hover:bg-white cursor-pointer"
                >
                  {monthSelectOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatBillingMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex flex-wrap items-center gap-2 shrink-0">
                <span
                  className={`hidden xl:inline-flex items-center gap-1.5 rounded-xl border px-2.5 py-1.5 text-[11px] font-semibold ${
                    syncStatus === 'Synced'
                      ? 'border-emerald-200 bg-emerald-50 text-[#3E8E41]'
                      : syncStatus === 'Syncing...'
                        ? 'border-amber-200 bg-amber-50 text-amber-800'
                        : 'border-rose-200 bg-rose-50 text-rose-700'
                  }`}
                >
                  <span
                    className={`h-1.5 w-1.5 rounded-full ${
                      syncStatus === 'Synced'
                        ? 'bg-[#489E44]'
                        : syncStatus === 'Syncing...'
                          ? 'bg-amber-500 animate-pulse'
                          : 'bg-rose-500'
                    }`}
                  />
                  <span>{syncStatus}</span>
                </span>

                <ViewModeSwitch variant="light" />

                <button
                  type="button"
                  onClick={() => void handleRefreshFromSupabase()}
                  disabled={isRefreshing}
                  title="Sync Data from Supabase"
                  aria-label="Sync Data from Supabase"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 disabled:opacity-60 cursor-pointer"
                >
                  <RefreshCw
                    className={`w-4 h-4 text-[#489E44] ${isRefreshing ? 'animate-spin' : ''}`}
                  />
                </button>

                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => setShowSettingsModal(true)}
                    title="Settings"
                    aria-label="Open Settings"
                    className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-50 hover:text-slate-900 cursor-pointer"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                )}

                <button
                  type="button"
                  onClick={() => lockApp('App locked.')}
                  title="Lock Session"
                  aria-label="Lock Session"
                  className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
                >
                  <Lock className="w-4 h-4" />
                </button>
              </div>
            </header>

            <main className="w-full max-w-7xl mx-auto px-6 py-6 flex-1 min-w-0 space-y-5 print:p-0 print:max-w-none">
              {biometricBanner}
              {syncNotificationBanner}
              {mainViewContent}
            </main>
          </div>
        </div>
      ) : (
        <div className="min-h-screen w-full max-w-md mx-auto bg-gray-50 shadow-xl relative overflow-x-hidden text-[#0f172a] print:max-w-none print:bg-white print:shadow-none print:overflow-visible">
          {biometricBanner}
          {syncNotificationBanner}

          {/* Active Screen Canvas */}
          <main className="w-full min-w-0 print:p-0">{mainViewContent}</main>

          {/* Fixed 4-Tab Bottom Navigation Bar (Home | Expenses | Invoices | Profile) */}
          <nav
            className="fixed bottom-0 left-0 right-0 z-40 print:hidden"
            aria-label="Bottom Navigation"
          >
            <div className="max-w-md mx-auto bg-white/95 backdrop-blur-md border-t border-gray-200 grid grid-cols-4 h-16 pb-safe">
              <button
                type="button"
                onClick={() => setActiveView('dashboard')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'dashboard'
                    ? 'text-[#489E44]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Home className="w-5 h-5" />
                <span className="text-[11px] font-bold">Home</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('expenses')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'expenses' || activeView === 'add-expense'
                    ? 'text-[#489E44]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Receipt className="w-5 h-5" />
                <span className="text-[11px] font-bold">Expenses</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('invoices')}
                className={`relative flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'invoices'
                    ? 'text-[#489E44]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <div className="relative">
                  <FileText className="w-5 h-5" />
                  {pendingInvoiceCount > 0 && (
                    <span className="absolute -top-1.5 -right-2.5 min-w-[16px] h-[16px] rounded-full bg-rose-500 text-white text-[9px] font-extrabold flex items-center justify-center px-1">
                      {pendingInvoiceCount}
                    </span>
                  )}
                </div>
                <span className="text-[11px] font-bold">Invoices</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('profile')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'profile'
                    ? 'text-[#489E44]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <User className="w-5 h-5" />
                <span className="text-[11px] font-bold">Profile</span>
              </button>
            </div>
          </nav>
        </div>
      )}

      {!isReadOnly && (
        <SettingsModal
          isOpen={showSettingsModal}
          session={session}
          settings={dataset.settings}
          autoLockTimer={autoLockTimer}
          syncStatus={syncStatus}
          isPulling={isRefreshing}
          pullFeedback={pullFeedback}
          onClose={() => setShowSettingsModal(false)}
          onSaveSettings={handleSaveSettings}
          onChangeAutoLockTimer={handleChangeAutoLockTimer}
          onRefreshFromSupabase={() => void handleRefreshFromSupabase()}
          onOpenInstallModal={() => setShowInstallModal(true)}
          onSeedSampleData={handleSeedSampleData}
        />
      )}

      <InstallAppModal
        isOpen={showInstallModal}
        onClose={() => setShowInstallModal(false)}
      />

      <OfflineIndicator />
    </>
  );
}

export default function App() {
  return (
    <LayoutModeProvider>
      <AppContent />
    </LayoutModeProvider>
  );
}
