import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calendar,
  FileDown,
  FileText,
  Gauge,
  Home,
  Lock,
  Megaphone,
  MessageSquare,
  Plus,
  Receipt,
  RefreshCw,
  Settings,
  Users,
  Wallet,
  Wrench,
  X,
} from 'lucide-react';
import { useLayoutMode, ViewModeSwitch } from '../context/LayoutModeContext';
import {
  AuthSession,
  ExpenseRecord,
  HouseMaintenanceBill,
  InvoiceRecord,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityReading,
} from '../types/estate';
import {
  buildWhatsAppInvoiceShareUrl,
  calculateLeaseEndDate,
  formatBillingMonthLabel,
  formatINR,
  formatInvoiceExportFileName,
  formatTenureReminderWhatsApp,
  formatUnitEbDisplay,
  getBillingCycleSchedule,
  getInvoiceBreakdown,
  getRecentBillingMonthOptions,
  getTenureRemainingInfo,
  normalizeWhatsAppDigits,
  TenureRemainingInfo,
} from '../utils/billingEngine';
import { exportInvoicesSummaryPdf } from '../utils/invoicePdfExport';
import { safeUiText } from '../utils/errorFormat';

interface MasterDashboardProps {
  session: AuthSession;
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  houseMaintenanceBills: HouseMaintenanceBill[];
  utilityReadings: UtilityReading[];
  invoices: InvoiceRecord[];
  expenses?: ExpenseRecord[];
  billingMonth: string;
  selectedPropertyId: string;
  ownerWhatsappPhone: string;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  onChangeBillingMonth?: (month: string) => void;
  onOpenProperties: () => void;
  onOpenUnits: () => void;
  onOpenTenants: () => void;
  onOpenInvoices: () => void;
  onOpenMeters: () => void;
  onOpenMetersForUnit: (unitId: string) => void;
  onOpenMaintenance: () => void;
  onOpenExpenses: () => void;
  onOpenAnnouncements: () => void;
  onOpenSettings: () => void;
  onOpenProfile: () => void;
  onRefreshData?: () => void;
  isRefreshing?: boolean;
  onQuickLock: () => void;
  onOpenOnboardUnit: (unitId?: string) => void;
  onOpenMoveOutUnit: (unitId: string) => void;
  isReadOnly?: boolean;
  senderSignature?: string;
}

type WatchlistTab = 'unpaid' | 'tenure';
type MobileBottomTab = 'actions' | 'houses' | 'watchlist';

const AVATAR_PALETTES = [
  'bg-emerald-100 text-[#15803D]',
  'bg-amber-100 text-amber-800',
  'bg-teal-100 text-teal-800',
  'bg-sky-100 text-sky-800',
  'bg-indigo-100 text-indigo-800',
];

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

function getAvatarTone(name: string): string {
  let hash = 0;
  for (let i = 0; i < name.length; i++) {
    hash = (hash * 31 + name.charCodeAt(i)) | 0;
  }
  return AVATAR_PALETTES[Math.abs(hash) % AVATAR_PALETTES.length];
}

function parseIsoDateLocal(dateStr: string): Date | null {
  const parts = String(dateStr || '').trim().split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => Number.isNaN(n))) return null;
  return new Date(parts[0], parts[1] - 1, parts[2]);
}

function formatShortMonthDay(dateStr: string, includeYear: boolean): string {
  const d = parseIsoDateLocal(dateStr);
  if (!d) return dateStr;
  return d.toLocaleDateString('en-US', {
    month: 'short',
    day: 'numeric',
    ...(includeYear ? { year: 'numeric' } : {}),
  });
}

function getShortMonthWord(yyyyMm: string): string {
  const [y, m] = String(yyyyMm || '').split('-').map(Number);
  if (!y || !m) return yyyyMm;
  return new Date(y, m - 1, 1).toLocaleDateString('en-US', { month: 'short' });
}

interface TenantTenureItem {
  tenant: TenantRecord;
  property?: PropertyHouse;
  unit?: Unit;
  endDate: string;
  tenureInfo: TenureRemainingInfo;
}

export const MasterDashboard: React.FC<MasterDashboardProps> = ({
  session,
  properties,
  units,
  tenants,
  invoices,
  expenses = [],
  billingMonth,
  selectedPropertyId,
  ownerWhatsappPhone,
  onChangeSelectedPropertyId,
  onChangeBillingMonth,
  onOpenProperties,
  onOpenUnits,
  onOpenTenants,
  onOpenInvoices,
  onOpenMeters,
  onOpenMetersForUnit,
  onOpenMaintenance,
  onOpenExpenses,
  onOpenAnnouncements,
  onOpenSettings,
  onRefreshData,
  isRefreshing = false,
  onOpenOnboardUnit,
  onOpenMoveOutUnit,
  isReadOnly = false,
  senderSignature = 'SRKP Rental Management',
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [watchlistTab, setWatchlistTab] = useState<WatchlistTab>('unpaid');
  const [mobileBottomTab, setMobileBottomTab] = useState<MobileBottomTab>('actions');
  const [showAlertsModal, setShowAlertsModal] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);

  const today = useMemo(() => new Date(), []);
  const cycleSchedule = useMemo(
    () => getBillingCycleSchedule(billingMonth, today),
    [billingMonth, today]
  );

  const todayFormatted = useMemo(() => {
    return today.toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  }, [today]);

  const monthSelectOptions = useMemo(() => {
    const extra: string[] = [billingMonth];
    invoices.forEach((inv) => {
      if (inv.billing_month) extra.push(inv.billing_month);
    });
    expenses.forEach((exp) => {
      if (exp.month) extra.push(exp.month);
    });
    return getRecentBillingMonthOptions(extra, 6);
  }, [invoices, expenses, billingMonth]);

  const monthLabel = useMemo(
    () => formatBillingMonthLabel(billingMonth),
    [billingMonth]
  );
  const shortMonthWord = useMemo(
    () => getShortMonthWord(billingMonth),
    [billingMonth]
  );

  const visibleProperties = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? properties
        : properties.filter((p) => p.property_id === selectedPropertyId),
    [properties, selectedPropertyId]
  );

  const scopedUnits = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? units
        : units.filter((u) => u.property_id === selectedPropertyId),
    [units, selectedPropertyId]
  );

  const scopedTenants = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? tenants
        : tenants.filter((t) => t.property_id === selectedPropertyId),
    [tenants, selectedPropertyId]
  );

  const activeTenants = useMemo(
    () => scopedTenants.filter((t) => t.is_active),
    [scopedTenants]
  );

  const vacantUnits = useMemo(
    () => scopedUnits.filter((u) => u.status === 'VACANT'),
    [scopedUnits]
  );

  const occupancyStats = useMemo(() => {
    const total = scopedUnits.length;
    const occupied = scopedUnits.filter((u) => u.status === 'OCCUPIED').length;
    const vacant = total - occupied;
    const pct = total > 0 ? Math.round((occupied / total) * 100) : 0;
    return { total, occupied, vacant, pct };
  }, [scopedUnits]);

  // Tenure classification across active scoped tenants
  const tenureStats = useMemo(() => {
    const allItems: TenantTenureItem[] = activeTenants.map((tenant) => {
      const property = properties.find((p) => p.property_id === tenant.property_id);
      const unit = units.find((u) => u.unit_id === tenant.unit_id);
      const endDate =
        tenant.lease_end_date ||
        calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 11);
      const tenureInfo = getTenureRemainingInfo(endDate, today);
      return { tenant, property, unit, endDate, tenureInfo };
    });

    const expired = allItems
      .filter((item) => item.tenureInfo.isExpired)
      .sort((a, b) => a.tenureInfo.daysRemaining - b.tenureInfo.daysRemaining);

    const dueWithin60Days = allItems
      .filter(
        (item) => !item.tenureInfo.isExpired && item.tenureInfo.daysRemaining <= 60
      )
      .sort((a, b) => a.tenureInfo.daysRemaining - b.tenureInfo.daysRemaining);

    const urgentWatchlist = [...expired, ...dueWithin60Days];

    // Modal also surfaces any lease within 4 months so no advance alert is hidden
    const alertsModalList = allItems
      .filter((item) => item.tenureInfo.isExpired || item.tenureInfo.isExpiringSoon)
      .sort((a, b) => a.tenureInfo.daysRemaining - b.tenureInfo.daysRemaining);

    return {
      expired,
      dueWithin60Days,
      urgentWatchlist,
      alertsModalList,
      totalExpiringCount: urgentWatchlist.length,
    };
  }, [activeTenants, properties, units, today]);

  // Financial, Collection Progress, Aging & Expenses scoped to billingMonth + selectedPropertyId
  const financialStats = useMemo(() => {
    const monthInvoices = invoices.filter((inv) => {
      if (inv.billing_month !== billingMonth) return false;
      if (selectedPropertyId !== 'ALL' && inv.property_id !== selectedPropertyId) {
        return false;
      }
      return true;
    });

    let totalBilled = 0;
    let totalCollected = 0;
    let totalPending = 0;

    const unpaidList: Array<{
      invoice: InvoiceRecord;
      pendingBalance: number;
    }> = [];
    const unpaidHouseIds = new Set<string>();

    monthInvoices.forEach((inv) => {
      const b = getInvoiceBreakdown(inv);
      const effectivePaid = Math.min(b.totalAmount, b.paidAmount);
      const pending = Math.max(0, b.totalAmount - effectivePaid);
      totalBilled += b.totalAmount;
      totalCollected += effectivePaid;
      totalPending += pending;

      if (pending > 0) {
        unpaidHouseIds.add(inv.property_id);
        unpaidList.push({
          invoice: inv,
          pendingBalance: pending,
        });
      }
    });

    unpaidList.sort((a, b) => b.pendingBalance - a.pendingBalance);

    const projectedMonthlyRent = activeTenants.reduce(
      (sum, t) =>
        sum + (t.lease_type === 'Rental' ? t.monthly_rent : 0) + t.monthly_maintenance_charge,
      0
    );

    const kpiRevenue = monthInvoices.length > 0 ? totalBilled : projectedMonthlyRent;
    const collectedPct =
      totalBilled > 0 ? Math.round((totalCollected / totalBilled) * 100) : 0;

    const monthExpenses = expenses.filter((exp) => {
      if (exp.month !== billingMonth) return false;
      if (selectedPropertyId !== 'ALL' && exp.house_id !== selectedPropertyId) {
        return false;
      }
      return true;
    });

    const totalExpense = monthExpenses.reduce(
      (sum, exp) => sum + (exp.amount || 0),
      0
    );
    const netBalance = totalBilled - totalExpense;

    const collectedBarPct =
      totalBilled > 0 ? Math.min(100, (totalCollected / totalBilled) * 100) : 0;
    const unpaidBarPct =
      totalBilled > 0 ? Math.max(0, 100 - collectedBarPct) : 0;

    return {
      monthInvoicesCount: monthInvoices.length,
      kpiRevenue,
      totalBilled,
      totalCollected,
      collectedPct,
      totalPending,
      unpaidCount: unpaidList.length,
      unpaidHouseCount: unpaidHouseIds.size,
      unpaidList,
      totalExpense,
      expenseCount: monthExpenses.length,
      netBalance,
      collectedBarPct,
      unpaidBarPct,
    };
  }, [invoices, expenses, billingMonth, selectedPropertyId, activeTenants]);

  // Per-house summary for P&L strip and Property-Wise Portfolio Health table
  const houseHealthRows = useMemo(() => {
    return visibleProperties.map((property) => {
      const propUnits = units.filter((u) => u.property_id === property.property_id);
      const occupiedCount = propUnits.filter((u) => u.status === 'OCCUPIED').length;
      const totalUnitsCount = propUnits.length;
      const occupancyPct =
        totalUnitsCount > 0 ? Math.round((occupiedCount / totalUnitsCount) * 100) : 0;

      const propInvoices = invoices.filter(
        (inv) =>
          inv.billing_month === billingMonth &&
          inv.property_id === property.property_id
      );

      let billed = 0;
      let unpaidAmount = 0;
      let unpaidCount = 0;

      propInvoices.forEach((inv) => {
        const b = getInvoiceBreakdown(inv);
        billed += b.totalAmount;
        if (b.pendingBalance > 0) {
          unpaidAmount += b.pendingBalance;
          unpaidCount += 1;
        }
      });

      const houseExpense = expenses
        .filter(
          (exp) =>
            exp.month === billingMonth && exp.house_id === property.property_id
        )
        .reduce((sum, exp) => sum + (exp.amount || 0), 0);

      const houseExpiredCount = tenureStats.expired.filter(
        (t) => t.tenant.property_id === property.property_id
      ).length;
      const houseExpiringCount = tenureStats.dueWithin60Days.filter(
        (t) => t.tenant.property_id === property.property_id
      ).length;

      const subtitleParts: string[] = [];
      if (unpaidCount > 0) subtitleParts.push(`${unpaidCount} unpaid`);
      if (houseExpiredCount > 0) {
        subtitleParts.push(
          `${houseExpiredCount} expired lease${houseExpiredCount > 1 ? 's' : ''}`
        );
      } else if (houseExpiringCount > 0) {
        subtitleParts.push(`${houseExpiringCount} expiring soon`);
      }

      return {
        property,
        occupiedCount,
        totalUnitsCount,
        occupancyPct,
        billed,
        unpaidAmount,
        unpaidCount,
        houseExpense,
        houseNet: billed - houseExpense,
        subtitle:
          subtitleParts.length > 0
            ? subtitleParts.join(' · ')
            : `${occupiedCount}/${totalUnitsCount} occupied · All settled`,
      };
    });
  }, [visibleProperties, units, invoices, expenses, billingMonth, tenureStats]);

  // Action queue item count matching rendered tasks
  const actionQueueCount = useMemo(() => {
    let count = 0;
    if (financialStats.unpaidCount > 0) count += 1;
    count += tenureStats.expired.length;
    if (tenureStats.dueWithin60Days.length > 0) count += 1;
    if (vacantUnits.length > 0) count += 1;
    return count;
  }, [financialStats.unpaidCount, tenureStats.expired.length, tenureStats.dueWithin60Days.length, vacantUnits.length]);

  const vacantUnitsSummary = useMemo(() => {
    if (vacantUnits.length === 0) return '';
    const labels = vacantUnits.slice(0, 2).map((u) => {
      const prop = properties.find((p) => p.property_id === u.property_id);
      const shortProp = prop ? prop.property_name.split(/\s+/).slice(0, 2).join(' ') : '';
      return `${shortProp} ${u.unit_name || u.floor}`.trim();
    });
    const extra = vacantUnits.length > 2 ? ` +${vacantUnits.length - 2} more` : '';
    return `${labels.join(' & ')}${extra}`;
  }, [vacantUnits, properties]);

  const selectedTenantDetail = useMemo(() => {
    if (!selectedTenantId) return null;
    const tenant = tenants.find((t) => t.id === selectedTenantId);
    if (!tenant) return null;
    const property = properties.find((p) => p.property_id === tenant.property_id);
    const unit = units.find((u) => u.unit_id === tenant.unit_id);
    const endDate =
      tenant.lease_end_date ||
      calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 11);
    const tenureInfo = getTenureRemainingInfo(endDate, today);
    return { tenant, property, unit, tenureInfo };
  }, [selectedTenantId, tenants, properties, units, today]);

  const handleExportInvoicesPdf = () => {
    setPdfNotice(null);
    const matchingInvoices = invoices
      .filter((inv) => {
        if (inv.billing_month !== billingMonth) return false;
        if (selectedPropertyId !== 'ALL' && inv.property_id !== selectedPropertyId) {
          return false;
        }
        return true;
      })
      .sort((a, b) =>
        `${a.property_name}-${a.unit_name}`.localeCompare(
          `${b.property_name}-${b.unit_name}`
        )
      );

    if (matchingInvoices.length === 0) {
      setPdfNotice(
        `No generated invoices found for ${monthLabel}. Open Invoices to generate monthly bills first.`
      );
      return;
    }

    const houseLabel =
      selectedPropertyId === 'ALL'
        ? 'All Houses'
        : properties.find((p) => p.property_id === selectedPropertyId)
            ?.property_name || selectedPropertyId;

    exportInvoicesSummaryPdf({
      invoices: matchingInvoices,
      units,
      properties,
      isAllHouses: selectedPropertyId === 'ALL',
      filterSummary: `Month: ${monthLabel}  |  House: ${houseLabel}`,
      fileName: formatInvoiceExportFileName(billingMonth),
    });
  };

  // Mobile 2x4 Quick Navigation Grid
  const mobileQuickNav = [
    {
      id: 'properties',
      label: 'Properties',
      icon: Building2,
      badge: properties.length,
      onClick: onOpenProperties,
    },
    {
      id: 'units',
      label: 'Units',
      icon: Home,
      badge: units.length,
      onClick: onOpenUnits,
    },
    {
      id: 'tenants',
      label: 'Tenants',
      icon: Users,
      badge: tenants.filter((t) => t.is_active).length,
      onClick: onOpenTenants,
    },
    {
      id: 'invoices',
      label: 'Invoices',
      icon: FileText,
      badge: financialStats.unpaidCount,
      onClick: onOpenInvoices,
    },
    {
      id: 'meters',
      label: 'Meters',
      icon: Gauge,
      badge: 0,
      onClick: onOpenMeters,
    },
    {
      id: 'maintenance',
      label: 'Maint.',
      icon: Wrench,
      badge: 0,
      onClick: onOpenMaintenance,
    },
    {
      id: 'expenses',
      label: 'Expenses',
      icon: Receipt,
      badge: 0,
      onClick: onOpenExpenses,
    },
    {
      id: 'announce',
      label: 'Announce',
      icon: Megaphone,
      badge: 0,
      onClick: onOpenAnnouncements,
    },
  ];

  const firstNameGreeting = useMemo(() => {
    const raw = (session.fullName || session.username || 'Owner').trim();
    return raw.split(/\s+/)[0] || raw;
  }, [session.fullName, session.username]);

  return (
    <div className="min-h-full">
      {isDesktopLayout ? (
        <div className="space-y-5">
          {/* Desktop Page Header */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                Master Portfolio Overview
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {todayFormatted} · Billing Cycle: {monthLabel}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2.5">
              <button
                type="button"
                onClick={handleExportInvoicesPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shadow-2xs"
              >
                <FileDown className="w-3.5 h-3.5 text-[#15803D]" />
                <span>Export {monthLabel} PDF</span>
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F763E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B5D30] cursor-pointer whitespace-nowrap shadow-2xs"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Onboard Tenant</span>
                </button>
              )}
            </div>
          </div>

          {pdfNotice && (
            <div className="flex items-center justify-between gap-2 rounded-xl border border-amber-200 bg-amber-50 px-4 py-2.5 text-xs font-semibold text-amber-900">
              <span className="min-w-0">{safeUiText(pdfNotice)}</span>
              <div className="flex items-center gap-2 shrink-0">
                <button
                  type="button"
                  onClick={() => {
                    setPdfNotice(null);
                    onOpenInvoices();
                  }}
                  className="rounded-lg bg-amber-200/80 px-2.5 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-200 cursor-pointer whitespace-nowrap"
                >
                  Open Invoices
                </button>
                <button
                  type="button"
                  onClick={() => setPdfNotice(null)}
                  className="p-0.5 text-amber-700 hover:text-amber-950 cursor-pointer"
                  aria-label="Dismiss PDF export notice"
                >
                  <X className="w-4 h-4" />
                </button>
              </div>
            </div>
          )}

          {/* Top 4 KPI Cards */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            {/* 1. Occupancy Ratio */}
            <button
              type="button"
              onClick={onOpenUnits}
              className="rounded-2xl border border-slate-200/90 bg-white p-4 text-left hover:border-emerald-300 transition-colors cursor-pointer shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Occupancy Ratio
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#15803D]">
                  <Building2 className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                  {occupancyStats.occupied}/{occupancyStats.total}
                </span>
                <span className="text-xs font-mono font-bold text-[#15803D]">
                  {occupancyStats.pct}%
                </span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500">
                {occupancyStats.vacant} vacant unit
                {occupancyStats.vacant === 1 ? '' : 's'} ready to let
              </div>
            </button>

            {/* 2. Monthly Revenue */}
            <button
              type="button"
              onClick={onOpenInvoices}
              className="rounded-2xl border border-slate-200/90 bg-white p-4 text-left hover:border-emerald-300 transition-colors cursor-pointer shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Monthly Revenue
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#15803D]">
                  <Wallet className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2.5 flex items-baseline gap-2 min-w-0">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 truncate">
                  {formatINR(financialStats.kpiRevenue)}
                </span>
                <span className="text-xs font-medium text-slate-400 whitespace-nowrap shrink-0">
                  {monthLabel}
                </span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums truncate">
                {financialStats.monthInvoicesCount > 0
                  ? `Collected: ${formatINR(financialStats.totalCollected)} (${financialStats.collectedPct}%)`
                  : 'Projected recurring rent'}
              </div>
            </button>

            {/* 3. Unpaid */}
            <button
              type="button"
              onClick={onOpenInvoices}
              className="rounded-2xl border border-slate-200/90 bg-white p-4 text-left hover:border-rose-300 transition-colors cursor-pointer shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Unpaid
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                  <FileText className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2.5 flex items-center gap-2 min-w-0">
                <span
                  className={`text-2xl font-extrabold font-mono tabular-nums truncate ${
                    financialStats.totalPending > 0
                      ? 'text-[#DC2626]'
                      : 'text-emerald-700'
                  }`}
                >
                  {formatINR(financialStats.totalPending)}
                </span>
                <span className="rounded-md border border-rose-200 bg-rose-50 px-2 py-0.5 text-[11px] font-bold text-rose-700 whitespace-nowrap shrink-0">
                  {financialStats.unpaidCount} unpaid
                </span>
              </div>
              <div className="mt-1.5 text-xs text-slate-500 font-mono tabular-nums truncate">
                Due {cycleSchedule.dueDateLabel}
              </div>
            </button>

            {/* 4. Tenure Expiring */}
            <button
              type="button"
              onClick={() =>
                tenureStats.alertsModalList.length > 0
                  ? setShowAlertsModal(true)
                  : onOpenTenants()
              }
              className="rounded-2xl border border-slate-200/90 bg-white p-4 text-left hover:border-amber-300 transition-colors cursor-pointer shadow-2xs"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Tenure Expiring
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                  <Calendar className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2.5 flex items-center gap-2 min-w-0">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900 whitespace-nowrap">
                  {tenureStats.totalExpiringCount} Lease
                  {tenureStats.totalExpiringCount === 1 ? '' : 's'}
                </span>
                {tenureStats.expired.length > 0 && (
                  <span className="rounded-md border border-amber-200 bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800 whitespace-nowrap shrink-0">
                    {tenureStats.expired.length} expired
                  </span>
                )}
              </div>
              <div className="mt-1.5 text-xs text-slate-500 truncate">
                {tenureStats.totalExpiringCount === 0
                  ? 'All active leases nominal'
                  : tenureStats.expired.length > 0
                    ? `${tenureStats.dueWithin60Days.length} more due within 60 days`
                    : `${tenureStats.dueWithin60Days.length} due within 60 days`}
              </div>
            </button>
          </div>

          {/* Middle Row: Income/Expenses/Net (8 cols) + Priority Action Queue (4 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Income, Expenses & Net Summary */}
            <section className="lg:col-span-8 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between gap-5 shadow-2xs">
              <div className="flex flex-wrap items-start justify-between gap-3">
                <div>
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Income, Expenses &amp; Net Summary
                  </h3>
                  <p className="text-xs text-slate-500 mt-0.5">
                    {monthLabel} P&amp;L snapshot synced with Expenses &amp; P&amp;L
                  </p>
                </div>
                <button
                  type="button"
                  onClick={onOpenExpenses}
                  className="text-xs font-bold text-[#0F763E] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Open Expenses &amp; P&amp;L
                </button>
              </div>

              {/* 3 Financial Summary Boxes */}
              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3.5">
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/40 p-3.5">
                  <div className="text-xs font-medium text-slate-500">
                    Total Income
                  </div>
                  <div className="mt-1.5 text-xl font-extrabold font-mono tabular-nums text-slate-900">
                    {formatINR(financialStats.totalBilled)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                    Collected: {formatINR(financialStats.totalCollected)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/90 bg-slate-50/40 p-3.5">
                  <div className="text-xs font-medium text-slate-500">
                    Total Expense
                  </div>
                  <div className="mt-1.5 text-xl font-extrabold font-mono tabular-nums text-slate-900">
                    {formatINR(financialStats.totalExpense)}
                  </div>
                  <div className="mt-1 text-[11px] text-slate-500">
                    {financialStats.expenseCount} recorded item
                    {financialStats.expenseCount === 1 ? '' : 's'}
                  </div>
                </div>

                <div
                  className={`rounded-xl border p-3.5 ${
                    financialStats.netBalance >= 0
                      ? 'border-emerald-500/70 bg-emerald-50/55'
                      : 'border-rose-300 bg-rose-50/55'
                  }`}
                >
                  <div
                    className={`text-xs font-semibold ${
                      financialStats.netBalance >= 0
                        ? 'text-[#0F763E]'
                        : 'text-rose-700'
                    }`}
                  >
                    Net Balance
                  </div>
                  <div
                    className={`mt-1.5 text-xl font-extrabold font-mono tabular-nums ${
                      financialStats.netBalance >= 0
                        ? 'text-[#0F763E]'
                        : 'text-rose-700'
                    }`}
                  >
                    {financialStats.netBalance < 0 ? '-' : ''}
                    {formatINR(Math.abs(financialStats.netBalance))}
                  </div>
                  <div
                    className={`mt-1 text-[11px] font-medium ${
                      financialStats.netBalance >= 0
                        ? 'text-[#15803D]'
                        : 'text-rose-700'
                    }`}
                  >
                    Income minus expenses
                  </div>
                </div>
              </div>

              {/* Collection Progress Segmented Bar */}
              <div className="space-y-2">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    {monthLabel} Collection Progress
                  </span>
                  <span className="font-mono tabular-nums font-bold text-slate-900">
                    {formatINR(financialStats.totalCollected)} /{' '}
                    {formatINR(financialStats.totalBilled)} ({financialStats.collectedPct}%)
                  </span>
                </div>

                <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  {financialStats.totalBilled > 0 ? (
                    <>
                      {financialStats.collectedBarPct > 0 && (
                        <div
                          className="h-full bg-[#16A34A] transition-all"
                          style={{ width: `${financialStats.collectedBarPct}%` }}
                        />
                      )}
                      {financialStats.unpaidBarPct > 0 && (
                        <div
                          className="h-full bg-[#DC2626] transition-all"
                          style={{ width: `${financialStats.unpaidBarPct}%` }}
                        />
                      )}
                    </>
                  ) : (
                    <div className="h-full w-0" />
                  )}
                </div>

                <div className="flex flex-wrap items-center justify-between gap-2 text-[11px] font-mono tabular-nums font-semibold">
                  <span className="text-[#15803D]">
                    Collected: {formatINR(financialStats.totalCollected)}
                  </span>
                  <span className="text-[#DC2626]">
                    Unpaid (Due {cycleSchedule.dueDateLabel}):{' '}
                    {formatINR(financialStats.totalPending)}
                  </span>
                </div>
              </div>

              {/* Per-House Net Strip */}
              {houseHealthRows.length > 0 && (
                <div className="pt-3 border-t border-slate-100 grid grid-cols-1 sm:grid-cols-3 gap-3">
                  {houseHealthRows.map((row) => (
                    <div key={row.property.property_id} className="min-w-0">
                      <div className="text-[11px] text-slate-500 truncate">
                        {row.property.property_name}
                      </div>
                      <div className="text-xs font-extrabold font-mono tabular-nums text-slate-900 mt-0.5 truncate">
                        {row.houseNet < 0 ? '-' : ''}
                        {formatINR(Math.abs(row.houseNet))} net ·{' '}
                        {formatINR(row.houseExpense)} exp
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>

            {/* Right: Priority Action Queue */}
            <section className="lg:col-span-4 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
              <div>
                <div className="flex items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Priority Action Queue
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Items needing attention this week
                    </p>
                  </div>
                  <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-bold text-slate-600 whitespace-nowrap shrink-0">
                    {actionQueueCount} task{actionQueueCount === 1 ? '' : 's'}
                  </span>
                </div>

                {actionQueueCount === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    All caught up for {monthLabel}.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {financialStats.unpaidCount > 0 && (
                      <div className="py-3.5 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-rose-50 text-rose-600">
                            <FileText className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {financialStats.unpaidCount} Unpaid {shortMonthWord} Invoice
                              {financialStats.unpaidCount === 1 ? '' : 's'}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate font-mono tabular-nums">
                              {formatINR(financialStats.totalPending)} pending · Due{' '}
                              {cycleSchedule.dueDateShortLabel} ·{' '}
                              {cycleSchedule.isReminderActive
                                ? `Reminders active (from ${cycleSchedule.reminderStartLabel})`
                                : `Reminders start ${cycleSchedule.reminderStartLabel}`}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={onOpenInvoices}
                          className={`rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                            cycleSchedule.isReminderActive
                              ? 'bg-[#0F763E] text-white hover:bg-[#0B5D30]'
                              : 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                          }`}
                        >
                          {cycleSchedule.isReminderActive
                            ? 'Send WhatsApp'
                            : `Starts ${cycleSchedule.reminderStartLabel}`}
                        </button>
                      </div>
                    )}

                    {tenureStats.expired.map(({ tenant, property, endDate }) => (
                      <div
                        key={tenant.id}
                        className="py-3.5 flex items-center justify-between gap-2.5"
                      >
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-700">
                            <AlertTriangle className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              Expired Lease: {tenant.full_name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {property?.property_name || tenant.property_id} · Ended{' '}
                              {formatShortMonthDay(endDate, true)}
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAlertsModal(true)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Renew
                        </button>
                      </div>
                    ))}

                    {tenureStats.dueWithin60Days.length > 0 && (
                      <div className="py-3.5 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                            <Calendar className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {tenureStats.dueWithin60Days.length} Tenure
                              {tenureStats.dueWithin60Days.length === 1 ? '' : 's'} Expiring Soon
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              Due within 60 days · Renewal prep
                            </div>
                          </div>
                        </div>
                        <button
                          type="button"
                          onClick={() => setShowAlertsModal(true)}
                          className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                        >
                          Review
                        </button>
                      </div>
                    )}

                    {vacantUnits.length > 0 && (
                      <div className="py-3.5 flex items-center justify-between gap-2.5">
                        <div className="flex items-center gap-2.5 min-w-0">
                          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-50 text-[#15803D]">
                            <Building2 className="w-4 h-4" />
                          </div>
                          <div className="min-w-0">
                            <div className="text-xs font-bold text-slate-900 truncate">
                              {vacantUnits.length} Vacant Unit
                              {vacantUnits.length === 1 ? '' : 's'} Ready
                            </div>
                            <div className="text-[11px] text-slate-500 truncate">
                              {vacantUnitsSummary}
                            </div>
                          </div>
                        </div>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Onboard
                          </button>
                        )}
                      </div>
                    )}
                  </div>
                )}
              </div>
            </section>
          </div>

          {/* Bottom Row: Property-Wise Portfolio Health (7 cols) + Unpaid Invoices & Tenure Watchlist (5 cols) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left: Property-Wise Portfolio Health */}
            <section className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-3 mb-4">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Property-Wise Portfolio Health
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Occupancy and {monthLabel} billing summary by house
                    </p>
                  </div>
                  <button
                    type="button"
                    onClick={onOpenProperties}
                    className="text-xs font-bold text-[#0F763E] hover:underline cursor-pointer whitespace-nowrap"
                  >
                    Manage Houses
                  </button>
                </div>

                <div className="overflow-x-auto">
                  <table className="w-full text-left border-collapse">
                    <thead>
                      <tr className="border-b border-slate-200 text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 pr-3">Property</th>
                        <th className="py-2.5 px-3">Occupancy</th>
                        <th className="py-2.5 px-3 text-right">Billed</th>
                        <th className="py-2.5 pl-3 text-right">Unpaid</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 text-xs">
                      {houseHealthRows.map((row) => (
                        <tr
                          key={row.property.property_id}
                          onClick={() =>
                            onChangeSelectedPropertyId(
                              selectedPropertyId === row.property.property_id
                                ? 'ALL'
                                : row.property.property_id
                            )
                          }
                          className="hover:bg-slate-50/80 transition-colors cursor-pointer"
                        >
                          <td className="py-3 pr-3">
                            <div className="font-bold text-slate-900">
                              {row.property.property_name}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {row.subtitle}
                            </div>
                          </td>
                          <td className="py-3 px-3 whitespace-nowrap font-mono tabular-nums">
                            <span className="font-bold text-slate-900">
                              {row.occupiedCount}/{row.totalUnitsCount}
                            </span>{' '}
                            <span className="font-semibold text-[#15803D]">
                              ({row.occupancyPct}%)
                            </span>
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                            {formatINR(row.billed)}
                          </td>
                          <td
                            className={`py-3 pl-3 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                              row.unpaidAmount > 0 ? 'text-[#DC2626]' : 'text-emerald-700'
                            }`}
                          >
                            {formatINR(row.unpaidAmount)}
                          </td>
                        </tr>
                      ))}
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/60 text-xs font-extrabold">
                        <td className="py-3 pr-3 text-slate-900">
                          Total ({visibleProperties.length} House
                          {visibleProperties.length === 1 ? '' : 's'})
                        </td>
                        <td className="py-3 px-3 font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {occupancyStats.occupied}/{occupancyStats.total}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatINR(financialStats.totalBilled)}
                        </td>
                        <td
                          className={`py-3 pl-3 text-right font-mono tabular-nums whitespace-nowrap ${
                            financialStats.totalPending > 0
                              ? 'text-[#DC2626]'
                              : 'text-emerald-700'
                          }`}
                        >
                          {formatINR(financialStats.totalPending)}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </section>

            {/* Right: Unpaid Invoices & Tenure Watchlist */}
            <section className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2 pb-3 border-b border-slate-100">
                  <div className="min-w-0">
                    <h3 className="text-sm font-extrabold text-slate-900">
                      Unpaid Invoices &amp; Tenure Watchlist
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Payment follow-ups (Due {cycleSchedule.dueDateLabel}) and lease renewals
                    </p>
                  </div>

                  <div className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5 shrink-0">
                    <button
                      type="button"
                      onClick={() => setWatchlistTab('unpaid')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                        watchlistTab === 'unpaid'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Unpaid ({financialStats.unpaidCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setWatchlistTab('tenure')}
                      className={`rounded-lg px-2.5 py-1 text-[11px] font-bold cursor-pointer whitespace-nowrap transition-colors ${
                        watchlistTab === 'tenure'
                          ? 'bg-white text-slate-900 shadow-2xs'
                          : 'text-slate-500 hover:text-slate-800'
                      }`}
                    >
                      Tenure Expiring ({tenureStats.totalExpiringCount})
                    </button>
                  </div>
                </div>

                {watchlistTab === 'unpaid' ? (
                  financialStats.unpaidList.length === 0 ? (
                    <div className="py-10 text-center text-xs text-slate-500">
                      All {monthLabel} invoices are settled.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {financialStats.unpaidList.slice(0, 4).map(({ invoice, pendingBalance }) => {
                        const badgeText =
                          invoice.payment_status === 'Partially Paid'
                            ? `Part-Paid · Due ${cycleSchedule.dueDateShortLabel}`
                            : `Due ${cycleSchedule.dueDateShortLabel}`;
                        const badgeCls =
                          invoice.payment_status === 'Partially Paid'
                            ? 'bg-sky-50 text-sky-700 border-sky-200'
                            : 'bg-amber-50 text-amber-800 border-amber-200';
                        const waHref = buildWhatsAppInvoiceShareUrl(
                          invoice,
                          senderSignature
                        );

                        return (
                          <div
                            key={invoice.id}
                            className="py-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTenantId(invoice.tenant_id)}
                                  className="text-xs font-bold text-slate-900 hover:text-[#0F763E] truncate text-left cursor-pointer"
                                >
                                  {invoice.tenant_name}
                                </button>
                                <span
                                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${badgeCls}`}
                                >
                                  {badgeText}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {invoice.property_name} ·{' '}
                                {invoice.floor || invoice.unit_type || invoice.unit_name}
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-xs font-extrabold font-mono tabular-nums text-slate-900">
                                {formatINR(pendingBalance)}
                              </span>
                              {!isReadOnly && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold whitespace-nowrap ${
                                    cycleSchedule.isReminderActive
                                      ? 'border-emerald-300 bg-emerald-50 text-[#0F763E] hover:bg-emerald-100'
                                      : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                                  }`}
                                >
                                  Remind
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </div>
                  )
                ) : tenureStats.urgentWatchlist.length === 0 ? (
                  <div className="py-10 text-center text-xs text-slate-500">
                    No leases expired or expiring within 60 days.
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {tenureStats.urgentWatchlist
                      .slice(0, 4)
                      .map(({ tenant, property, unit, endDate, tenureInfo }) => {
                        const propName =
                          property?.property_name || tenant.property_id;
                        const unitName = unit?.unit_name || tenant.unit_id;
                        const waHref = `https://wa.me/${normalizeWhatsAppDigits(
                          tenant.whatsapp_phone
                        )}?text=${encodeURIComponent(
                          formatTenureReminderWhatsApp({
                            recipient: 'tenant',
                            tenant,
                            propertyName: propName,
                            unitName,
                            remainingLabel: tenureInfo.label,
                            senderSignature,
                          })
                        )}`;

                        return (
                          <div
                            key={tenant.id}
                            className="py-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex items-center gap-2 flex-wrap">
                                <button
                                  type="button"
                                  onClick={() => setSelectedTenantId(tenant.id)}
                                  className="text-xs font-bold text-slate-900 hover:text-[#0F763E] truncate text-left cursor-pointer"
                                >
                                  {tenant.full_name}
                                </button>
                                <span
                                  className={`rounded-md border px-1.5 py-0.5 text-[10px] font-bold whitespace-nowrap ${
                                    tenureInfo.isExpired
                                      ? 'bg-rose-50 text-rose-700 border-rose-200'
                                      : 'bg-amber-50 text-amber-800 border-amber-200'
                                  }`}
                                >
                                  {tenureInfo.label}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                {propName} · {unit?.floor || unitName}
                              </div>
                            </div>

                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-[11px] font-mono tabular-nums font-semibold text-slate-600 whitespace-nowrap">
                                {formatShortMonthDay(endDate, false)}
                              </span>
                              {!isReadOnly && (
                                <a
                                  href={waHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-emerald-50 hover:border-emerald-200 hover:text-[#0F763E] whitespace-nowrap"
                                >
                                  Remind
                                </a>
                              )}
                            </div>
                          </div>
                        );
                      })}
                  </div>
                )}
              </div>

              <div className="pt-3 mt-2 border-t border-slate-100 flex items-center justify-between gap-2">
                <span className="text-[11px] text-slate-400">
                  Showing top urgent accounts
                </span>
                <button
                  type="button"
                  onClick={onOpenInvoices}
                  className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                >
                  View all in Invoices &amp; WhatsApp
                </button>
              </div>
            </section>
          </div>
        </div>
      ) : (
        <>
          {/* Mobile View: Deep Forest Green Hero Header */}
          <header className="bg-gradient-to-b from-[#0C5E2D] to-[#0B4F26] text-white px-4 pt-4 pb-9">
            {/* Top Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#0C5E2D] font-extrabold text-xs shadow-xs">
                  SR
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-emerald-100/85 truncate">
                    {todayFormatted}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-base font-extrabold tracking-tight text-white truncate">
                      Hi, {firstNameGreeting}
                    </span>
                    <span className="rounded-full bg-[#FACC15] px-2 py-0.5 text-[10px] font-extrabold text-[#0f172a] leading-none shrink-0">
                      {session.accessType === 'admin' ? 'Admin' : 'Viewer'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <ViewModeSwitch variant="emerald" compact />

                <button
                  type="button"
                  onClick={() => setShowAlertsModal(true)}
                  className="relative flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                  aria-label="Tenure Expiry Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {tenureStats.alertsModalList.length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[9px] font-bold text-white shadow-xs">
                      {tenureStats.alertsModalList.length}
                    </span>
                  )}
                </button>

                {!isReadOnly ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                    title="Settings & Sync"
                    aria-label="Open Settings"
                  >
                    <Settings className="w-4 h-4" />
                  </button>
                ) : (
                  onRefreshData && (
                    <button
                      type="button"
                      onClick={onRefreshData}
                      disabled={isRefreshing}
                      className="flex h-8 w-8 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-60 transition-colors cursor-pointer"
                      title="Refresh data from Supabase"
                      aria-label="Refresh Data"
                    >
                      <RefreshCw
                        className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`}
                      />
                    </button>
                  )
                )}
              </div>
            </div>

            {/* 2x2 White KPI Cards */}
            <div className="grid grid-cols-2 gap-2.5 mt-4">
              {/* Occupancy */}
              <button
                type="button"
                onClick={onOpenUnits}
                className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-slate-500">
                    Occupancy
                  </span>
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50 text-[#15803D]">
                    <Building2 className="w-3.5 h-3.5" />
                  </div>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-xl font-extrabold font-mono tabular-nums text-slate-900 leading-tight">
                    {occupancyStats.occupied}/{occupancyStats.total}
                  </span>
                  <span className="text-xs font-mono font-bold text-[#15803D]">
                    {occupancyStats.pct}%
                  </span>
                </div>
                <div className="mt-1 text-[11px] text-slate-500 truncate">
                  {occupancyStats.vacant} vacant ready
                </div>
              </button>

              {/* Revenue */}
              <button
                type="button"
                onClick={onOpenInvoices}
                className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-slate-500">
                    Revenue
                  </span>
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-emerald-50 text-[#15803D]">
                    <Wallet className="w-3.5 h-3.5" />
                  </div>
                </div>
                <div className="mt-1.5 text-xl font-extrabold font-mono tabular-nums text-slate-900 leading-tight truncate">
                  {formatINR(financialStats.kpiRevenue)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums truncate">
                  {formatINR(financialStats.totalCollected)} collected
                </div>
              </button>

              {/* Unpaid */}
              <button
                type="button"
                onClick={onOpenInvoices}
                className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-rose-50/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-slate-500">
                    Unpaid
                  </span>
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-rose-50 text-rose-600">
                    <FileText className="w-3.5 h-3.5" />
                  </div>
                </div>
                <div
                  className={`mt-1.5 text-xl font-extrabold font-mono tabular-nums leading-tight truncate ${
                    financialStats.totalPending > 0
                      ? 'text-[#DC2626]'
                      : 'text-emerald-700'
                  }`}
                >
                  {formatINR(financialStats.totalPending)}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 truncate">
                  {financialStats.unpaidCount} unpaid · Due {cycleSchedule.dueDateShortLabel}
                </div>
              </button>

              {/* Expiring */}
              <button
                type="button"
                onClick={() =>
                  tenureStats.alertsModalList.length > 0
                    ? setShowAlertsModal(true)
                    : onOpenTenants()
                }
                className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-amber-50/40 transition-colors cursor-pointer"
              >
                <div className="flex items-center justify-between gap-1.5">
                  <span className="text-xs font-medium text-slate-500">
                    Expiring
                  </span>
                  <div className="flex h-6 w-6 items-center justify-center rounded-md bg-amber-50 text-amber-600">
                    <Calendar className="w-3.5 h-3.5" />
                  </div>
                </div>
                <div className="mt-1.5 flex items-baseline gap-1.5">
                  <span className="text-xl font-extrabold font-mono tabular-nums text-slate-900 leading-tight">
                    {tenureStats.totalExpiringCount}
                  </span>
                  {tenureStats.expired.length > 0 && (
                    <span className="text-[11px] font-bold text-amber-700 whitespace-nowrap">
                      {tenureStats.expired.length} expired
                    </span>
                  )}
                </div>
                <div className="mt-1 text-[11px] text-slate-500 truncate">
                  {tenureStats.dueWithin60Days.length} due in 60d
                </div>
              </button>
            </div>

            {/* 2x4 Quick Navigation Grid */}
            <div className="grid grid-cols-4 gap-y-3.5 gap-x-2 mt-4">
              {mobileQuickNav.map((item) => {
                const Icon = item.icon;
                return (
                  <button
                    key={item.id}
                    type="button"
                    onClick={item.onClick}
                    className="flex flex-col items-center gap-1.5 group cursor-pointer"
                  >
                    <div className="relative flex h-11 w-11 items-center justify-center rounded-2xl border border-white/25 bg-white/14 text-white group-hover:bg-white/25 transition-colors">
                      <Icon className="w-5 h-5" />
                      {item.badge > 0 && (
                        <span className="absolute -top-1.5 -right-1.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[9px] font-bold text-white shadow-xs">
                          {item.badge}
                        </span>
                      )}
                    </div>
                    <span className="text-[11px] font-semibold text-white/95 tracking-tight truncate max-w-full">
                      {item.label}
                    </span>
                  </button>
                );
              })}
            </div>
          </header>

          {/* Curved Lower Body */}
          <section className="bg-slate-50 rounded-t-[26px] -mt-5 pt-4 px-3.5 pb-24 min-h-[55vh] space-y-3.5">
            {/* Filter & Action Bar */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0 flex-1">
                <select
                  aria-label="Filter by Property House"
                  value={selectedPropertyId}
                  onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-900 min-h-[36px] max-w-[56%] truncate"
                >
                  <option value="ALL">All Houses ({properties.length})</option>
                  {properties.map((p) => (
                    <option key={p.property_id} value={p.property_id}>
                      {p.property_name}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Select Billing Cycle Month"
                  value={billingMonth}
                  onChange={(e) => onChangeBillingMonth?.(e.target.value)}
                  className="rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-xs font-bold text-slate-900 min-h-[36px] max-w-[44%] truncate"
                >
                  {monthSelectOptions.map((m) => (
                    <option key={m} value={m}>
                      {formatBillingMonthLabel(m)}
                    </option>
                  ))}
                </select>
              </div>

              <div className="flex items-center gap-1.5 shrink-0">
                <button
                  type="button"
                  onClick={handleExportInvoicesPdf}
                  className="flex h-9 w-9 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
                  title={`Export ${monthLabel} Invoices PDF`}
                  aria-label="Export Invoices PDF"
                >
                  <FileDown className="w-4 h-4" />
                </button>
                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                    className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0C5E2D] text-white hover:bg-[#094922] shadow-xs cursor-pointer"
                    title="Onboard New Tenant"
                    aria-label="Onboard New Tenant"
                  >
                    <Plus className="w-5 h-5" />
                  </button>
                )}
              </div>
            </div>

            {pdfNotice && (
              <div className="flex items-center justify-between gap-2 rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
                <span className="min-w-0">{safeUiText(pdfNotice)}</span>
                <div className="flex items-center gap-2 shrink-0">
                  <button
                    type="button"
                    onClick={() => {
                      setPdfNotice(null);
                      onOpenInvoices();
                    }}
                    className="rounded-lg bg-amber-200/80 px-2 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-200 cursor-pointer"
                  >
                    Open Invoices
                  </button>
                  <button
                    type="button"
                    onClick={() => setPdfNotice(null)}
                    className="p-0.5 text-amber-700 hover:text-amber-950 cursor-pointer"
                    aria-label="Dismiss PDF export notice"
                  >
                    <X className="w-4 h-4" />
                  </button>
                </div>
              </div>
            )}

            {/* Mobile Card 1: Income, Expenses & Net */}
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3.5 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h3 className="text-sm font-extrabold text-slate-900">
                  Income, Expenses &amp; Net
                </h3>
                <button
                  type="button"
                  onClick={onOpenExpenses}
                  className="text-xs font-bold text-[#0C5E2D] hover:underline cursor-pointer whitespace-nowrap"
                >
                  Expenses &amp; P&amp;L →
                </button>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 p-2.5 min-w-0">
                  <div className="text-[11px] text-slate-500">Income</div>
                  <div className="mt-1 text-sm font-extrabold font-mono tabular-nums text-slate-900 truncate">
                    {formatINR(financialStats.totalBilled)}
                  </div>
                </div>

                <div className="rounded-xl border border-slate-200/90 bg-slate-50/50 p-2.5 min-w-0">
                  <div className="text-[11px] text-slate-500">Expense</div>
                  <div className="mt-1 text-sm font-extrabold font-mono tabular-nums text-slate-900 truncate">
                    {formatINR(financialStats.totalExpense)}
                  </div>
                </div>

                <div
                  className={`rounded-xl border p-2.5 min-w-0 ${
                    financialStats.netBalance >= 0
                      ? 'border-emerald-500/70 bg-emerald-50/60'
                      : 'border-rose-300 bg-rose-50/60'
                  }`}
                >
                  <div
                    className={`text-[11px] font-semibold ${
                      financialStats.netBalance >= 0
                        ? 'text-[#0C5E2D]'
                        : 'text-rose-700'
                    }`}
                  >
                    Net
                  </div>
                  <div
                    className={`mt-1 text-sm font-extrabold font-mono tabular-nums truncate ${
                      financialStats.netBalance >= 0
                        ? 'text-[#0C5E2D]'
                        : 'text-rose-700'
                    }`}
                  >
                    {financialStats.netBalance < 0 ? '-' : ''}
                    {formatINR(Math.abs(financialStats.netBalance))}
                  </div>
                </div>
              </div>

              <div className="space-y-1.5">
                <div className="flex items-center justify-between gap-2 text-xs">
                  <span className="font-semibold text-slate-700">
                    Collection Progress
                  </span>
                  <span className="font-mono tabular-nums font-bold text-slate-900">
                    {financialStats.collectedPct}% (
                    {formatINR(financialStats.totalCollected)})
                  </span>
                </div>
                <div className="h-2 w-full rounded-full bg-slate-100 overflow-hidden flex">
                  {financialStats.totalBilled > 0 && (
                    <>
                      {financialStats.collectedBarPct > 0 && (
                        <div
                          className="h-full bg-[#16A34A]"
                          style={{ width: `${financialStats.collectedBarPct}%` }}
                        />
                      )}
                      {financialStats.unpaidBarPct > 0 && (
                        <div
                          className="h-full bg-[#DC2626]"
                          style={{ width: `${financialStats.unpaidBarPct}%` }}
                        />
                      )}
                    </>
                  )}
                </div>
                <div className="flex items-center justify-between gap-2 text-[10px] font-mono text-slate-500">
                  <span>Unpaid: {formatINR(financialStats.totalPending)}</span>
                  <span>Due {cycleSchedule.dueDateShortLabel}</span>
                </div>
              </div>
            </div>

            {/* Mobile Card 2: Tabbed Bottom Card (Actions | Houses | Watchlist) */}
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3 shadow-2xs">
              <div className="grid grid-cols-3 rounded-xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setMobileBottomTab('actions')}
                  className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                    mobileBottomTab === 'actions'
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-500 font-semibold'
                  }`}
                >
                  Actions ({actionQueueCount})
                </button>
                <button
                  type="button"
                  onClick={() => setMobileBottomTab('houses')}
                  className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                    mobileBottomTab === 'houses'
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-500 font-semibold'
                  }`}
                >
                  Houses ({houseHealthRows.length})
                </button>
                <button
                  type="button"
                  onClick={() => setMobileBottomTab('watchlist')}
                  className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                    mobileBottomTab === 'watchlist'
                      ? 'bg-white text-slate-900 font-bold shadow-2xs'
                      : 'text-slate-500 font-semibold'
                  }`}
                >
                  Watchlist
                </button>
              </div>

              {mobileBottomTab === 'actions' && (
                <div className="divide-y divide-slate-100">
                  {actionQueueCount === 0 ? (
                    <div className="py-8 text-center text-xs text-slate-500">
                      All caught up for {monthLabel}.
                    </div>
                  ) : (
                    <>
                      {financialStats.unpaidCount > 0 && (
                        <div className="py-3 flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">
                              {financialStats.unpaidCount} Unpaid {shortMonthWord} Invoice
                              {financialStats.unpaidCount === 1 ? '' : 's'}
                            </div>
                            <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                              {formatINR(financialStats.totalPending)} pending ·{' '}
                              {cycleSchedule.isReminderActive
                                ? `Due ${cycleSchedule.dueDateShortLabel} · Active`
                                : `Reminders start ${cycleSchedule.reminderStartLabel}`}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={onOpenInvoices}
                            className={`rounded-xl px-3.5 py-2 text-xs font-bold cursor-pointer whitespace-nowrap shrink-0 ${
                              cycleSchedule.isReminderActive
                                ? 'bg-[#0C5E2D] text-white hover:bg-[#094922]'
                                : 'border border-amber-200 bg-amber-50 text-amber-800 hover:bg-amber-100'
                            }`}
                          >
                            {cycleSchedule.isReminderActive
                              ? 'WhatsApp'
                              : `Starts ${cycleSchedule.reminderStartLabel}`}
                          </button>
                        </div>
                      )}

                      {tenureStats.expired.map(({ tenant, property, endDate }) => (
                        <div
                          key={tenant.id}
                          className="py-3 flex items-center justify-between gap-2.5"
                        >
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">
                              Expired: {tenant.full_name}
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {property?.property_name || tenant.property_id} · Ended{' '}
                              {formatShortMonthDay(endDate, false)}
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowAlertsModal(true)}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Renew
                          </button>
                        </div>
                      ))}

                      {tenureStats.dueWithin60Days.length > 0 && (
                        <div className="py-3 flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">
                              {tenureStats.dueWithin60Days.length} Tenure
                              {tenureStats.dueWithin60Days.length === 1 ? '' : 's'} Expiring Soon
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              Due within 60 days · Renewal prep
                            </div>
                          </div>
                          <button
                            type="button"
                            onClick={() => setShowAlertsModal(true)}
                            className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                          >
                            Review
                          </button>
                        </div>
                      )}

                      {vacantUnits.length > 0 && (
                        <div className="py-3 flex items-center justify-between gap-2.5">
                          <div className="min-w-0">
                            <div className="text-xs font-extrabold text-slate-900 truncate">
                              {vacantUnits.length} Vacant Unit
                              {vacantUnits.length === 1 ? '' : 's'} Ready
                            </div>
                            <div className="text-[11px] text-slate-500 truncate mt-0.5">
                              {vacantUnitsSummary}
                            </div>
                          </div>
                          {!isReadOnly && (
                            <button
                              type="button"
                              onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                              className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shrink-0"
                            >
                              Onboard
                            </button>
                          )}
                        </div>
                      )}
                    </>
                  )}
                </div>
              )}

              {mobileBottomTab === 'houses' && (
                <div className="divide-y divide-slate-100">
                  {houseHealthRows.map((row) => (
                    <div
                      key={row.property.property_id}
                      onClick={() =>
                        onChangeSelectedPropertyId(
                          selectedPropertyId === row.property.property_id
                            ? 'ALL'
                            : row.property.property_id
                        )
                      }
                      className="py-3 flex items-center justify-between gap-2 cursor-pointer"
                    >
                      <div className="min-w-0">
                        <div className="text-xs font-extrabold text-slate-900 truncate">
                          {row.property.property_name}
                        </div>
                        <div className="text-[11px] text-slate-500 truncate mt-0.5">
                          {row.occupiedCount}/{row.totalUnitsCount} ({row.occupancyPct}%) ·{' '}
                          {row.subtitle}
                        </div>
                      </div>
                      <div className="text-right shrink-0 font-mono tabular-nums">
                        <div className="text-xs font-bold text-slate-900">
                          {formatINR(row.billed)}
                        </div>
                        <div
                          className={`text-[11px] font-bold ${
                            row.unpaidAmount > 0 ? 'text-[#DC2626]' : 'text-emerald-700'
                          }`}
                        >
                          Unpaid: {formatINR(row.unpaidAmount)}
                        </div>
                      </div>
                    </div>
                  ))}
                </div>
              )}

              {mobileBottomTab === 'watchlist' && (
                <div className="space-y-2.5">
                  <div className="grid grid-cols-2 gap-2">
                    <button
                      type="button"
                      onClick={() => setWatchlistTab('unpaid')}
                      className={`rounded-xl border py-1.5 text-[11px] font-bold cursor-pointer ${
                        watchlistTab === 'unpaid'
                          ? 'border-[#0C5E2D] bg-emerald-50 text-[#0C5E2D]'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      Unpaid ({financialStats.unpaidCount})
                    </button>
                    <button
                      type="button"
                      onClick={() => setWatchlistTab('tenure')}
                      className={`rounded-xl border py-1.5 text-[11px] font-bold cursor-pointer ${
                        watchlistTab === 'tenure'
                          ? 'border-[#0C5E2D] bg-emerald-50 text-[#0C5E2D]'
                          : 'border-slate-200 bg-white text-slate-600'
                      }`}
                    >
                      Tenure Expiring ({tenureStats.totalExpiringCount})
                    </button>
                  </div>

                  {watchlistTab === 'unpaid' ? (
                    financialStats.unpaidList.length === 0 ? (
                      <div className="py-6 text-center text-xs text-slate-500">
                        All {monthLabel} invoices are settled.
                      </div>
                    ) : (
                      <div className="divide-y divide-slate-100">
                        {financialStats.unpaidList.slice(0, 5).map(({ invoice, pendingBalance }) => (
                          <div
                            key={invoice.id}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span className="text-xs font-bold text-slate-900 truncate">
                                  {invoice.tenant_name}
                                </span>
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    invoice.payment_status === 'Partially Paid'
                                      ? 'bg-sky-50 text-sky-700'
                                      : 'bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {invoice.payment_status === 'Partially Paid'
                                    ? 'Part-Paid'
                                    : `Due ${cycleSchedule.dueDateShortLabel}`}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {invoice.property_name} · {invoice.floor || invoice.unit_name}
                              </div>
                            </div>
                            <div className="flex items-center gap-2 shrink-0">
                              <span className="text-xs font-extrabold font-mono tabular-nums text-slate-900">
                                {formatINR(pendingBalance)}
                              </span>
                              {!isReadOnly && (
                                <a
                                  href={buildWhatsAppInvoiceShareUrl(invoice, senderSignature)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`rounded-lg border px-2.5 py-1 text-[11px] font-bold ${
                                    cycleSchedule.isReminderActive
                                      ? 'border-emerald-300 bg-emerald-50 text-[#0C5E2D]'
                                      : 'border-slate-200 bg-white text-slate-800'
                                  }`}
                                >
                                  Remind
                                </a>
                              )}
                            </div>
                          </div>
                        ))}
                      </div>
                    )
                  ) : tenureStats.urgentWatchlist.length === 0 ? (
                    <div className="py-6 text-center text-xs text-slate-500">
                      No leases expired or expiring within 60 days.
                    </div>
                  ) : (
                    <div className="divide-y divide-slate-100">
                      {tenureStats.urgentWatchlist.map(({ tenant, property, unit, tenureInfo }) => {
                        const propName = property?.property_name || tenant.property_id;
                        const unitName = unit?.unit_name || tenant.unit_id;
                        const waHref = `https://wa.me/${normalizeWhatsAppDigits(
                          tenant.whatsapp_phone
                        )}?text=${encodeURIComponent(
                          formatTenureReminderWhatsApp({
                            recipient: 'tenant',
                            tenant,
                            propertyName: propName,
                            unitName,
                            remainingLabel: tenureInfo.label,
                            senderSignature,
                          })
                        )}`;
                        return (
                          <div
                            key={tenant.id}
                            className="py-2.5 flex items-center justify-between gap-2"
                          >
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {tenant.full_name}
                              </div>
                              <div className="text-[11px] text-slate-500 truncate">
                                {propName} · {tenureInfo.label}
                              </div>
                            </div>
                            {!isReadOnly && (
                              <a
                                href={waHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 shrink-0"
                              >
                                Remind
                              </a>
                            )}
                          </div>
                        );
                      })}
                    </div>
                  )}
                </div>
              )}
            </div>
          </section>
        </>
      )}

      {/* Notification Bell Modal: Tenure Expiry Alerts */}
      {showAlertsModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-0 sm:p-4 print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[85vh] overflow-y-auto rounded-t-[28px] sm:rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <h2 className="text-base font-bold text-[#0f172a]">
                  Tenure Expiry Alerts
                </h2>
                <p className="text-xs text-gray-500 mt-0.5">
                  Expired leases &amp; active tenancies within final 4 months
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowAlertsModal(false)}
                className="p-2 rounded-xl text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close alerts"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {tenureStats.alertsModalList.length === 0 ? (
              <div className="rounded-2xl bg-gray-50 p-6 text-center text-xs text-gray-500">
                No expired leases or tenancies expiring within the next 4 months.
              </div>
            ) : (
              <div className="space-y-3">
                {tenureStats.alertsModalList.map(
                  ({ tenant, property, unit, endDate, tenureInfo }) => {
                    const propName = property?.property_name || tenant.property_id;
                    const unitName = unit?.unit_name || tenant.unit_id;
                    const tenantWaHref = `https://wa.me/${normalizeWhatsAppDigits(
                      tenant.whatsapp_phone
                    )}?text=${encodeURIComponent(
                      formatTenureReminderWhatsApp({
                        recipient: 'tenant',
                        tenant,
                        propertyName: propName,
                        unitName,
                        remainingLabel: tenureInfo.label,
                        senderSignature,
                      })
                    )}`;
                    const ownerWaHref = `https://wa.me/${normalizeWhatsAppDigits(
                      ownerWhatsappPhone || tenant.whatsapp_phone
                    )}?text=${encodeURIComponent(
                      formatTenureReminderWhatsApp({
                        recipient: 'owner',
                        tenant,
                        propertyName: propName,
                        unitName,
                        remainingLabel: tenureInfo.label,
                        senderSignature,
                      })
                    )}`;

                    return (
                      <div
                        key={tenant.id}
                        className={`rounded-2xl border p-3.5 space-y-2.5 ${
                          tenureInfo.isExpired
                            ? 'border-rose-200 bg-rose-50/60'
                            : 'border-amber-200 bg-amber-50/60'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div>
                            <div className="text-[11px] font-semibold text-[#15803D]">
                              {propName} · {unitName}
                            </div>
                            <div className="text-sm font-bold text-[#0f172a]">
                              {tenant.full_name}
                            </div>
                            <div className="text-[11px] font-mono text-gray-500">
                              Ends {endDate} ({tenant.lease_type})
                            </div>
                          </div>
                          <span
                            className={`rounded-lg px-2 py-0.5 text-[11px] font-mono font-bold ${
                              tenureInfo.isExpired
                                ? 'bg-rose-100 text-rose-900'
                                : 'bg-amber-100 text-amber-900'
                            }`}
                          >
                            {tenureInfo.label}
                          </span>
                        </div>

                        {!isReadOnly && (
                          <div className="flex gap-2">
                            <a
                              href={tenantWaHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#0F763E] px-2.5 py-2 text-[11px] font-semibold text-white hover:bg-[#0B5D30]"
                            >
                              <MessageSquare className="w-3.5 h-3.5" />
                              <span>Remind Tenant</span>
                            </a>
                            <a
                              href={ownerWaHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-[11px] font-semibold text-[#0f172a] hover:bg-gray-50"
                            >
                              <MessageSquare className="w-3.5 h-3.5 text-[#0F763E]" />
                              <span>Alert Owner</span>
                            </a>
                          </div>
                        )}
                      </div>
                    );
                  }
                )}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tenant Quick-Detail Modal */}
      {selectedTenantDetail && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-0 sm:p-4 print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[88vh] overflow-y-auto rounded-t-[28px] sm:rounded-2xl bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-full font-bold text-sm ${getAvatarTone(
                    selectedTenantDetail.tenant.full_name
                  )}`}
                >
                  {getInitials(selectedTenantDetail.tenant.full_name)}
                </div>
                <div className="min-w-0">
                  <h2 className="text-base font-bold text-[#0f172a] truncate">
                    {selectedTenantDetail.tenant.full_name}
                  </h2>
                  <p className="text-xs text-gray-500 truncate">
                    {selectedTenantDetail.property?.property_name} ·{' '}
                    {selectedTenantDetail.unit?.unit_name} (
                    {selectedTenantDetail.unit?.floor})
                  </p>
                </div>
              </div>
              <button
                type="button"
                onClick={() => setSelectedTenantId(null)}
                className="p-2 rounded-xl text-gray-400 hover:bg-gray-100 cursor-pointer shrink-0"
                aria-label="Close tenant details"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="rounded-2xl border border-gray-100 bg-gray-50/70 p-3.5 space-y-2 text-xs">
              <div className="flex justify-between">
                <span className="text-gray-500">Agreement Type</span>
                <span className="font-bold text-[#0f172a]">
                  {selectedTenantDetail.tenant.lease_type} (
                  {selectedTenantDetail.tenant.tenure_months}m)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">
                  {selectedTenantDetail.tenant.lease_type === 'Rental'
                    ? 'Monthly Rent'
                    : 'Lease Deposit'}
                </span>
                <span className="font-mono font-bold text-[#15803D]">
                  {selectedTenantDetail.tenant.lease_type === 'Rental'
                    ? formatINR(selectedTenantDetail.tenant.monthly_rent)
                    : formatINR(selectedTenantDetail.tenant.lease_deposit)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Monthly Cleaning Fee</span>
                <span className="font-mono font-semibold text-[#0f172a]">
                  {formatINR(selectedTenantDetail.tenant.monthly_maintenance_charge)}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Water Rate</span>
                <span className="font-mono font-semibold text-[#0f172a]">
                  ₹{selectedTenantDetail.tenant.water_charge} / L
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">Lease Period</span>
                <span className="font-mono text-[#0f172a] inline-flex items-center gap-1">
                  <Calendar className="w-3 h-3 text-gray-400" />
                  {selectedTenantDetail.tenant.move_in_date} →{' '}
                  {selectedTenantDetail.tenant.lease_end_date}
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">WhatsApp</span>
                <span className="font-mono text-[#0f172a]">
                  {selectedTenantDetail.tenant.whatsapp_phone}
                </span>
              </div>
              {selectedTenantDetail.unit && (
                <div className="flex justify-between gap-3">
                  <span className="text-gray-500 shrink-0">EB Meter</span>
                  <span className="font-mono font-semibold text-[#0f172a] text-right">
                    {formatUnitEbDisplay(
                      selectedTenantDetail.unit.eb_rr_number,
                      selectedTenantDetail.unit.eb_account_number
                    )}
                  </span>
                </div>
              )}
            </div>

            <div className="grid grid-cols-2 gap-2.5">
              <button
                type="button"
                onClick={() => {
                  const uId = selectedTenantDetail.tenant.unit_id;
                  setSelectedTenantId(null);
                  onOpenMetersForUnit(uId);
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
              >
                <Gauge className="w-4 h-4 text-[#0F763E]" />
                <span>Capture Meters</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedTenantId(null);
                  onOpenInvoices();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
              >
                <FileText className="w-4 h-4 text-[#0F763E]" />
                <span>View Invoices</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedTenantId(null);
                  onOpenTenants();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0F763E] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#0B5D30] cursor-pointer"
              >
                <Users className="w-4 h-4" />
                <span>{isReadOnly ? 'View Tenant Info' : 'Edit & Agreement'}</span>
              </button>

              {!isReadOnly && selectedTenantDetail.tenant.is_active && (
                <button
                  type="button"
                  onClick={() => {
                    const uId = selectedTenantDetail.tenant.unit_id;
                    setSelectedTenantId(null);
                    onOpenMoveOutUnit(uId);
                  }}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-xs font-semibold text-amber-900 hover:bg-amber-100 cursor-pointer"
                >
                  <Lock className="w-3.5 h-3.5" />
                  <span>Move-Out Settle</span>
                </button>
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
