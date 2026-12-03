import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  Building2,
  Calendar,
  Droplets,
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
  Search,
  Settings,
  User,
  Users,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useLayoutMode, ViewModeSwitch } from '../context/LayoutModeContext';
import {
  AuthSession,
  HouseMaintenanceBill,
  InvoiceRecord,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityReading,
} from '../types/estate';
import {
  calculateLeaseEndDate,
  formatBillingMonthLabel,
  formatCompactINR,
  formatINR,
  formatInvoiceExportFileName,
  formatTenureReminderWhatsApp,
  formatUnitEbDisplay,
  getFloorSortRank,
  getTenureRemainingInfo,
  getUnitDisplayName,
  getUnitOriginalName,
  normalizeWhatsAppDigits,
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
  billingMonth: string;
  selectedPropertyId: string;
  ownerWhatsappPhone: string;
  onChangeSelectedPropertyId: (propertyId: string) => void;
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

type TenantFilterMode = 'active' | 'expiring' | 'vacated' | 'all';

const AVATAR_PALETTES = [
  'bg-emerald-100 text-[#3E8E41]',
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

export const MasterDashboard: React.FC<MasterDashboardProps> = ({
  session,
  properties,
  units,
  tenants,
  houseMaintenanceBills,
  utilityReadings,
  invoices,
  billingMonth,
  selectedPropertyId,
  ownerWhatsappPhone,
  onChangeSelectedPropertyId,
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
  onOpenProfile,
  onRefreshData,
  isRefreshing = false,
  onQuickLock,
  onOpenOnboardUnit,
  onOpenMoveOutUnit,
  isReadOnly = false,
  senderSignature = 'SRKP Rental Management',
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [tenantFilter, setTenantFilter] = useState<TenantFilterMode>('active');
  const [desktopUnitFilter, setDesktopUnitFilter] = useState<
    'ALL' | 'OCCUPIED' | 'VACANT' | 'EXPIRING'
  >('ALL');
  const [desktopSearch, setDesktopSearch] = useState('');
  const [showAlertsModal, setShowAlertsModal] = useState(false);
  const [selectedTenantId, setSelectedTenantId] = useState<string | null>(null);
  const [pdfNotice, setPdfNotice] = useState<string | null>(null);

  const todayFormatted = useMemo(() => {
    return new Date().toLocaleDateString('en-US', {
      weekday: 'long',
      month: 'short',
      day: 'numeric',
    });
  }, []);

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

  const vacatedTenants = useMemo(
    () => scopedTenants.filter((t) => !t.is_active),
    [scopedTenants]
  );

  const expiringTenants = useMemo(() => {
    return activeTenants
      .filter((t) => {
        const endDate =
          t.lease_end_date ||
          calculateLeaseEndDate(t.move_in_date, t.tenure_months || 11);
        return getTenureRemainingInfo(endDate).isExpiringSoon;
      })
      .map((tenant) => {
        const property = properties.find((p) => p.property_id === tenant.property_id);
        const unit = units.find((u) => u.unit_id === tenant.unit_id);
        const endDate =
          tenant.lease_end_date ||
          calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 11);
        const tenureInfo = getTenureRemainingInfo(endDate);
        return { tenant, property, unit, tenureInfo };
      })
      .sort((a, b) => a.tenureInfo.daysRemaining - b.tenureInfo.daysRemaining);
  }, [activeTenants, properties, units]);

  const monthStats = useMemo(() => {
    const monthInvoices = invoices.filter((inv) => {
      if (inv.billing_month !== billingMonth) return false;
      if (selectedPropertyId !== 'ALL' && inv.property_id !== selectedPropertyId) {
        return false;
      }
      return true;
    });
    const payableToOwner = monthInvoices.reduce(
      (s, inv) => s + inv.total_payable_to_owner,
      0
    );
    const collectedAmount = monthInvoices.reduce(
      (s, inv) => s + (inv.amount_paid || 0),
      0
    );
    const pendingInvoices = invoices.filter((inv) => {
      if (inv.billing_month !== billingMonth) return false;
      if (selectedPropertyId !== 'ALL' && inv.property_id !== selectedPropertyId) {
        return false;
      }
      return (
        inv.payment_status === 'Unpaid' || inv.payment_status === 'Partially Paid'
      );
    });
    const pendingInvoicesCount = pendingInvoices.length;
    const pendingDuesAmount = pendingInvoices.reduce(
      (s, inv) => s + Math.max(0, inv.balance_due ?? inv.total_payable_to_owner - (inv.amount_paid || 0)),
      0
    );

    // Fallback projected monthly rent when no invoices generated yet for the month
    const projectedMonthlyRent = activeTenants.reduce(
      (s, t) => s + (t.lease_type === 'Rental' ? t.monthly_rent : 0) + t.monthly_maintenance_charge,
      0
    );

    const kpiIncome = monthInvoices.length > 0 ? payableToOwner : projectedMonthlyRent;

    return {
      kpiIncome,
      collectedAmount,
      pendingInvoicesCount,
      pendingDuesAmount,
      monthInvoicesCount: monthInvoices.length,
    };
  }, [invoices, billingMonth, selectedPropertyId, activeTenants]);

  const occupancyStats = useMemo(() => {
    const total = scopedUnits.length;
    const occupied = scopedUnits.filter((u) => u.status === 'OCCUPIED').length;
    const vacant = total - occupied;
    const pct = total > 0 ? Math.round((occupied / total) * 100) : 0;
    return { total, occupied, vacant, pct };
  }, [scopedUnits]);

  const desktopPropertyCards = useMemo(() => {
    const q = desktopSearch.trim().toLowerCase();
    const expiringIds = new Set(expiringTenants.map((item) => item.tenant.id));

    return [...scopedUnits]
      .sort((a, b) => {
        if (a.property_id !== b.property_id) {
          return a.property_id.localeCompare(b.property_id);
        }
        const rankDiff = getFloorSortRank(a.floor) - getFloorSortRank(b.floor);
        if (rankDiff !== 0) return rankDiff;
        return a.unit_name.localeCompare(b.unit_name);
      })
      .map((unit) => {
        const property = properties.find((p) => p.property_id === unit.property_id);
        const tenant = unit.current_tenant_id
          ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active) ||
            null
          : null;
        const isExpiring = tenant ? expiringIds.has(tenant.id) : false;
        return { unit, property, tenant, isExpiring };
      })
      .filter(({ unit, property, tenant, isExpiring }) => {
        if (desktopUnitFilter === 'OCCUPIED' && unit.status !== 'OCCUPIED') return false;
        if (desktopUnitFilter === 'VACANT' && unit.status !== 'VACANT') return false;
        if (desktopUnitFilter === 'EXPIRING' && !isExpiring) return false;
        if (!q) return true;
        return (
          unit.unit_name.toLowerCase().includes(q) ||
          getUnitOriginalName(unit).toLowerCase().includes(q) ||
          getUnitDisplayName(unit, tenants).toLowerCase().includes(q) ||
          unit.floor.toLowerCase().includes(q) ||
          unit.eb_rr_number.toLowerCase().includes(q) ||
          (unit.eb_account_number || '').toLowerCase().includes(q) ||
          unit.water_rr_number.toLowerCase().includes(q) ||
          (unit.water_rr_number2 || '').toLowerCase().includes(q) ||
          (property?.property_name || '').toLowerCase().includes(q) ||
          (tenant?.full_name || '').toLowerCase().includes(q)
        );
      });
  }, [scopedUnits, properties, tenants, expiringTenants, desktopUnitFilter, desktopSearch]);

  const displayedTenants = useMemo(() => {
    const base =
      tenantFilter === 'active'
        ? activeTenants
        : tenantFilter === 'vacated'
          ? vacatedTenants
          : tenantFilter === 'expiring'
            ? expiringTenants.map((item) => item.tenant)
            : scopedTenants;

    return [...base].sort((a, b) => {
      if (a.is_active !== b.is_active) return a.is_active ? -1 : 1;
      return a.full_name.localeCompare(b.full_name);
    });
  }, [tenantFilter, activeTenants, vacatedTenants, expiringTenants, scopedTenants]);

  const vacantUnits = useMemo(
    () => scopedUnits.filter((u) => u.status === 'VACANT'),
    [scopedUnits]
  );

  const selectedTenantDetail = useMemo(() => {
    if (!selectedTenantId) return null;
    const tenant = tenants.find((t) => t.id === selectedTenantId);
    if (!tenant) return null;
    const property = properties.find((p) => p.property_id === tenant.property_id);
    const unit = units.find((u) => u.unit_id === tenant.unit_id);
    const endDate =
      tenant.lease_end_date ||
      calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 11);
    const tenureInfo = getTenureRemainingInfo(endDate);
    return { tenant, property, unit, tenureInfo };
  }, [selectedTenantId, tenants, properties, units]);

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
        `No generated invoices found for ${formatBillingMonthLabel(
          billingMonth
        )}. Open Invoices to generate monthly bills first.`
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
      filterSummary: `Month: ${formatBillingMonthLabel(
        billingMonth
      )}  |  House: ${houseLabel}`,
      fileName: formatInvoiceExportFileName(billingMonth),
    });
  };

  // Strictly 8 launcher items in a 4x2 grid (NO Requests / Tickets module)
  const launcherGrid = [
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
      badge: monthStats.pendingInvoicesCount,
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
      label: 'Maintenance',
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

  return (
    <div className="min-h-full">
      {isDesktopLayout ? (
        <div className="space-y-6">
          {/* Desktop Top Summary Bar */}
          <div className="flex flex-wrap items-center justify-between gap-4">
            <div>
              <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                Master Portfolio Overview
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                {todayFormatted} · Billing Cycle: {formatBillingMonthLabel(billingMonth)}
              </p>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              {expiringTenants.length > 0 && (
                <button
                  type="button"
                  onClick={() => setShowAlertsModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 cursor-pointer whitespace-nowrap"
                >
                  <AlertTriangle className="w-3.5 h-3.5 text-amber-600" />
                  <span>{expiringTenants.length} Expiring Tenure(s)</span>
                </button>
              )}

              <button
                type="button"
                onClick={handleExportInvoicesPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-bold text-slate-900 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-[#3E8E41]" />
                <span>Export {formatBillingMonthLabel(billingMonth)} PDF</span>
              </button>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#489E44] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] cursor-pointer whitespace-nowrap"
                >
                  <Plus className="w-4 h-4" />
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
                  className="rounded-lg bg-amber-200/80 px-2.5 py-1 text-[11px] font-bold text-amber-950 hover:bg-amber-200 cursor-pointer"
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

          {/* 4-Column Top Summary Row */}
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-4">
            <button
              type="button"
              onClick={onOpenUnits}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#489E44]/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Occupancy Ratio
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#489E44]">
                  <Building2 className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                  {occupancyStats.occupied}/{occupancyStats.total}
                </span>
                <span className="text-xs font-mono font-bold text-[#3E8E41]">
                  {occupancyStats.pct}%
                </span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {occupancyStats.vacant} vacant unit{occupancyStats.vacant === 1 ? '' : 's'} ready
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenInvoices}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#489E44]/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Monthly Revenue KPI
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-emerald-50 text-[#489E44]">
                  <Wallet className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-slate-900 truncate">
                {formatINR(monthStats.kpiIncome)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums truncate">
                {monthStats.monthInvoicesCount > 0
                  ? `Collected: ${formatINR(monthStats.collectedAmount)}`
                  : 'Projected recurring rent'}
              </div>
            </button>

            <button
              type="button"
              onClick={onOpenInvoices}
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-amber-300 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Pending Dues
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-amber-50 text-amber-600">
                  <FileText className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 text-2xl font-extrabold font-mono tabular-nums text-amber-700 truncate">
                {formatINR(monthStats.pendingDuesAmount)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {monthStats.pendingInvoicesCount} open invoice
                {monthStats.pendingInvoicesCount === 1 ? '' : 's'} ({formatBillingMonthLabel(billingMonth)})
              </div>
            </button>

            <button
              type="button"
              onClick={() =>
                expiringTenants.length > 0 ? setShowAlertsModal(true) : onOpenTenants()
              }
              className="rounded-xl border border-slate-200 bg-white p-4 text-left hover:border-[#489E44]/50 transition-colors cursor-pointer"
            >
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-500">
                  Active Tenancies
                </span>
                <div className="flex h-8 w-8 items-center justify-center rounded-lg bg-slate-100 text-slate-700">
                  <Users className="w-4 h-4" />
                </div>
              </div>
              <div className="mt-2 flex items-baseline gap-2">
                <span className="text-2xl font-extrabold font-mono tabular-nums text-slate-900">
                  {activeTenants.length}
                </span>
                <span className="text-xs font-semibold text-slate-500">
                  across {properties.length} house{properties.length === 1 ? '' : 's'}
                </span>
              </div>
              <div
                className={`mt-1 text-[11px] font-medium ${
                  expiringTenants.length > 0 ? 'text-amber-700' : 'text-slate-500'
                }`}
              >
                {expiringTenants.length > 0
                  ? `${expiringTenants.length} expiring within 4 months`
                  : 'All active leases nominal'}
              </div>
            </button>
          </div>

          {/* Filter Toolbar for Property Cards Grid */}
          <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl border border-slate-200 bg-white px-4 py-3">
            <div className="flex flex-wrap items-center gap-2">
              <div className="inline-flex rounded-lg border border-slate-200 bg-slate-50 p-0.5">
                {(
                  [
                    { id: 'ALL', label: `All (${scopedUnits.length})` },
                    { id: 'OCCUPIED', label: `Occupied (${occupancyStats.occupied})` },
                    { id: 'VACANT', label: `Vacant (${occupancyStats.vacant})` },
                    { id: 'EXPIRING', label: `Expiring (${expiringTenants.length})` },
                  ] as const
                ).map((f) => (
                  <button
                    key={f.id}
                    type="button"
                    onClick={() => setDesktopUnitFilter(f.id)}
                    className={`rounded-md px-3 py-1.5 text-xs font-semibold cursor-pointer whitespace-nowrap transition-colors ${
                      desktopUnitFilter === f.id
                        ? 'bg-white text-[#3E8E41] shadow-2xs border border-slate-200/80'
                        : 'text-slate-600 hover:text-slate-900'
                    }`}
                  >
                    {f.label}
                  </button>
                ))}
              </div>

              <select
                aria-label="Filter Property Cards by House"
                value={selectedPropertyId}
                onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-900 min-h-[34px]"
              >
                <option value="ALL">All Houses ({properties.length})</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>
            </div>

            <div className="relative w-full sm:w-64">
              <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={desktopSearch}
                onChange={(e) => setDesktopSearch(e.target.value)}
                placeholder="Search unit, tenant, RR #..."
                className="w-full rounded-lg border border-slate-200 bg-slate-50 pl-8 pr-3 py-1.5 text-xs text-slate-900 min-h-[34px]"
              />
            </div>
          </div>

          {/* Multi-Column Grid of Property Cards */}
          {desktopPropertyCards.length === 0 ? (
            <div className="rounded-xl border border-dashed border-slate-200 bg-white p-10 text-center space-y-2">
              <Building2 className="w-8 h-8 text-slate-300 mx-auto" />
              <div className="text-sm font-semibold text-slate-700">
                No property units match the selected filters.
              </div>
              <p className="text-xs text-slate-500">
                Adjust the house or tenancy status filter above to inspect units.
              </p>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4">
              {desktopPropertyCards.map(({ unit, property, tenant, isExpiring }) => {
                const statusBadge =
                  unit.status === 'VACANT'
                    ? {
                        label: 'VACANT',
                        cls: 'border-amber-200 bg-amber-50 text-amber-800',
                      }
                    : isExpiring
                      ? {
                          label: 'EXPIRING SOON',
                          cls: 'border-amber-200 bg-amber-50 text-amber-800',
                        }
                      : {
                          label: 'OCCUPIED',
                          cls: 'border-emerald-200 bg-emerald-50 text-[#3E8E41]',
                        };

                return (
                  <article
                    key={unit.unit_id}
                    className="rounded-xl border border-slate-200 bg-white p-4 flex flex-col justify-between gap-3.5 hover:border-[#489E44]/40 transition-colors"
                  >
                    <div className="space-y-3">
                      {/* Header Row: House / Unit / Floor + Tenancy Status */}
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-[11px] font-semibold text-[#3E8E41] truncate">
                            {property?.property_name || unit.property_id}
                          </div>
                          <h3 className="text-base font-bold text-slate-900 truncate">
                            {getUnitDisplayName(unit, tenants)}{' '}
                            <span className="text-xs font-medium text-slate-500">
                              · {unit.unit_type}
                            </span>
                          </h3>
                          <div className="text-xs text-slate-500 mt-0.5 truncate">
                            {unit.status === 'OCCUPIED' && getUnitOriginalName(unit)
                              ? `${getUnitOriginalName(unit)} · `
                              : ''}
                            Floor: <strong className="text-slate-700">{unit.floor}</strong>
                          </div>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold tracking-wide whitespace-nowrap shrink-0 ${statusBadge.cls}`}
                        >
                          {statusBadge.label}
                        </span>
                      </div>

                      {/* Utility RR Numbers Grid */}
                      <div className="rounded-lg border border-slate-100 bg-slate-50 px-3 py-2.5 space-y-1.5 text-xs">
                        <div className="flex items-start justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500 shrink-0">
                            <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                            <span>EB ({property?.utility_provider || 'EB'})</span>
                          </span>
                          <span className="font-mono font-semibold text-slate-900 text-right">
                            {formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500">
                            <Droplets className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                            <span>Water RR #1</span>
                          </span>
                          <span className="font-mono font-semibold text-slate-900">
                            {unit.water_rr_number}
                          </span>
                        </div>
                        <div className="flex items-center justify-between gap-2">
                          <span className="inline-flex items-center gap-1.5 text-slate-500">
                            <Droplets className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                            <span>Water RR #2</span>
                          </span>
                          <span className="font-mono font-semibold text-slate-900">
                            {unit.water_rr_number2 || '—'}
                          </span>
                        </div>
                      </div>

                      {/* Tenancy Details */}
                      {tenant ? (
                        <div
                          onClick={() => setSelectedTenantId(tenant.id)}
                          className="rounded-lg border border-slate-100 bg-white px-3 py-2 flex items-center justify-between gap-2 cursor-pointer hover:bg-slate-50"
                        >
                          <div className="flex items-center gap-2.5 min-w-0">
                            <div
                              className={`flex h-8 w-8 shrink-0 items-center justify-center rounded-full font-bold text-xs ${getAvatarTone(
                                tenant.full_name
                              )}`}
                            >
                              {getInitials(tenant.full_name)}
                            </div>
                            <div className="min-w-0">
                              <div className="text-xs font-bold text-slate-900 truncate">
                                {tenant.full_name}
                              </div>
                              <div className="text-[11px] text-slate-500 font-mono truncate">
                                {tenant.lease_type} · Ends {tenant.lease_end_date}
                              </div>
                            </div>
                          </div>
                          <div className="text-right shrink-0">
                            <div className="text-xs font-extrabold font-mono tabular-nums text-[#3E8E41]">
                              {tenant.lease_type === 'Rental'
                                ? formatINR(tenant.monthly_rent)
                                : formatINR(tenant.lease_deposit)}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              {tenant.lease_type === 'Rental' ? '/month' : 'deposit'}
                            </div>
                          </div>
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-slate-200 px-3 py-2 flex items-center justify-between gap-2 text-xs">
                          <span className="text-slate-500 font-medium">
                            Vacant Unit
                          </span>
                          <span className="text-[11px] font-medium text-amber-700">
                            Available to Lease
                          </span>
                        </div>
                      )}
                    </div>

                    {/* Card Quick Actions */}
                    <div className="flex items-center gap-2 pt-2 border-t border-slate-100">
                      <button
                        type="button"
                        onClick={() => onOpenMetersForUnit(unit.unit_id)}
                        className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                      >
                        <Gauge className="w-3.5 h-3.5 text-[#489E44]" />
                        <span>Meters</span>
                      </button>

                      {tenant ? (
                        <button
                          type="button"
                          onClick={() => setSelectedTenantId(tenant.id)}
                          className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer whitespace-nowrap"
                        >
                          <Users className="w-3.5 h-3.5 text-[#489E44]" />
                          <span>Tenant Details</span>
                        </button>
                      ) : (
                        !isReadOnly && (
                          <button
                            type="button"
                            onClick={() => onOpenOnboardUnit(unit.unit_id)}
                            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-lg bg-[#489E44] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer whitespace-nowrap"
                          >
                            <Plus className="w-3.5 h-3.5" />
                            <span>Onboard Tenant</span>
                          </button>
                        )
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      ) : (
        <>
          {/* 1. Emerald Green Hero Header (#489E44 -> #3E8E41) */}
          <header className="bg-gradient-to-b from-[#489E44] to-[#3E8E41] text-white px-4 pt-4 pb-9">
            {/* Top Bar: Logo + Date + Greeting & Role Pill | Bell + ViewToggle + User Avatar */}
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white text-[#3E8E41] font-extrabold text-xs shadow-xs">
                  SR
                </div>
                <div className="min-w-0">
                  <div className="text-[11px] font-medium text-emerald-50/90 truncate">
                    {todayFormatted}
                  </div>
                  <div className="flex items-center gap-1.5 mt-0.5">
                    <span className="text-base font-bold tracking-tight text-white truncate">
                      Hi, {session.fullName || session.username}
                    </span>
                    <span className="rounded-full bg-[#FACC15] px-2 py-0.5 text-[10px] font-extrabold text-[#0f172a] leading-none shrink-0">
                      {session.accessType === 'admin' ? 'Admin' : 'Viewer'}
                    </span>
                  </div>
                </div>
              </div>

              <div className="flex items-center gap-1 sm:gap-1.5 shrink-0">
                <ViewModeSwitch variant="emerald" compact />

                <button
                  type="button"
                  onClick={() => setShowAlertsModal(true)}
                  className="relative flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                  aria-label="Tenure Expiry Notifications"
                >
                  <Bell className="w-4 h-4" />
                  {expiringTenants.length > 0 && (
                    <span className="absolute -top-0.5 -right-0.5 flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[9px] font-bold text-white shadow-xs">
                      {expiringTenants.length}
                    </span>
                  )}
                </button>

                <button
                  type="button"
                  onClick={onQuickLock}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                  title="Quick Lock App"
                  aria-label="Quick Lock"
                >
                  <Lock className="w-4 h-4" />
                </button>

                {!isReadOnly ? (
                  <button
                    type="button"
                    onClick={onOpenSettings}
                    className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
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
                      className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white/15 text-white hover:bg-white/25 disabled:opacity-60 transition-colors cursor-pointer"
                      title="Refresh data from Supabase"
                      aria-label="Refresh Data"
                    >
                      <RefreshCw className={`w-4 h-4 ${isRefreshing ? 'animate-spin' : ''}`} />
                    </button>
                  )
                )}

                <button
                  type="button"
                  onClick={onOpenProfile}
                  className="flex h-8 w-8 sm:h-9 sm:w-9 items-center justify-center rounded-full bg-white text-[#3E8E41] font-bold text-xs shadow-xs hover:bg-emerald-50 transition-colors cursor-pointer"
                  title={`Profile (${session.fullName || session.username})`}
                  aria-label="Open User Profile"
                >
                  <User className="w-4 h-4" />
                </button>
              </div>
            </div>

        {/* 3 Floating White Rounded KPI Cards */}
        <div className="grid grid-cols-3 gap-2.5 mt-4">
          <button
            type="button"
            onClick={onOpenTenants}
            className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-[#489E44]">
              <Users className="w-4 h-4" />
            </div>
            <div className="mt-2 text-[11px] font-medium text-gray-500">Tenants</div>
            <div className="text-lg font-extrabold text-[#0f172a] font-mono tabular-nums leading-tight mt-0.5">
              {activeTenants.length}
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenUnits}
            className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-[#489E44]">
              <Building2 className="w-4 h-4" />
            </div>
            <div className="mt-2 text-[11px] font-medium text-gray-500">Units</div>
            <div className="text-lg font-extrabold text-[#0f172a] font-mono tabular-nums leading-tight mt-0.5">
              {scopedUnits.length}
            </div>
          </button>

          <button
            type="button"
            onClick={onOpenInvoices}
            className="rounded-2xl bg-white p-3.5 shadow-sm text-left hover:bg-emerald-50/40 transition-colors cursor-pointer"
          >
            <div className="flex h-7 w-7 items-center justify-center rounded-lg bg-emerald-50 text-[#489E44]">
              <Wallet className="w-4 h-4" />
            </div>
            <div className="mt-2 text-[11px] font-medium text-gray-500">Income</div>
            <div className="text-lg font-extrabold text-[#0f172a] font-mono tabular-nums leading-tight mt-0.5 truncate">
              {formatCompactINR(monthStats.kpiIncome)}
            </div>
          </button>
        </div>

        {/* 4x2 White Outline Icon Action Grid (NO Requests Icon) */}
        <div className="grid grid-cols-4 gap-y-4 gap-x-2 mt-5">
          {launcherGrid.map((item) => {
            const Icon = item.icon;
            return (
              <button
                key={item.id}
                type="button"
                onClick={item.onClick}
                className="flex flex-col items-center gap-1.5 group cursor-pointer"
              >
                <div className="relative flex h-12 w-12 items-center justify-center rounded-2xl border border-white/40 bg-white/10 text-white group-hover:bg-white/20 transition-colors">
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

      {/* 2. Curved White Lower Sheet */}
      <section className="bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-24 min-h-[55vh] space-y-4">
        {/* Filter & Quick-Add Bar */}
        <div className="flex items-center justify-between gap-2">
          <div className="flex items-center gap-2 min-w-0 flex-1">
            <select
              aria-label="Filter Tenants List"
              value={tenantFilter}
              onChange={(e) => setTenantFilter(e.target.value as TenantFilterMode)}
              className="rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-bold text-[#0f172a] min-h-[38px] max-w-[58%] truncate"
            >
              <option value="active">Active tenants ({activeTenants.length})</option>
              <option value="expiring">Expiring soon ({expiringTenants.length})</option>
              <option value="vacated">Vacated ({vacatedTenants.length})</option>
              <option value="all">All tenants ({scopedTenants.length})</option>
            </select>

            {properties.length > 1 && (
              <select
                aria-label="Filter by Property House"
                value={selectedPropertyId}
                onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                className="rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-2 text-[11px] font-semibold text-gray-700 min-h-[38px] max-w-[42%] truncate"
              >
                <option value="ALL">All Houses</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>
            )}
          </div>

          <div className="flex items-center gap-1.5 shrink-0">
            <button
              type="button"
              onClick={handleExportInvoicesPdf}
              className="inline-flex h-9 items-center justify-center gap-1 rounded-xl border border-gray-200 bg-white px-2.5 text-[11px] font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer whitespace-nowrap"
              title={`Export ${formatBillingMonthLabel(billingMonth)} Invoices PDF`}
              aria-label="Export Invoices PDF"
            >
              <FileDown className="w-3.5 h-3.5 text-[#3E8E41]" />
              <span>Export PDF</span>
            </button>
            {!isReadOnly && (
              <button
                type="button"
                onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#489E44] text-white hover:bg-[#3E8E41] shadow-xs cursor-pointer"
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

        {/* Expiring Tenure Callout Strip (compact) */}
        {expiringTenants.length > 0 && tenantFilter !== 'vacated' && (
          <button
            type="button"
            onClick={() => setShowAlertsModal(true)}
            className="w-full rounded-2xl border border-amber-200 bg-amber-50/90 px-3.5 py-2.5 flex items-center justify-between gap-2 text-left cursor-pointer hover:bg-amber-100/70 transition-colors"
          >
            <div className="flex items-center gap-2 min-w-0">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0" />
              <span className="text-xs font-semibold text-amber-950 truncate">
                {expiringTenants.length} tenure{expiringTenants.length === 1 ? '' : 's'} expiring within 4 months
              </span>
            </div>
            <span className="text-[11px] font-bold text-amber-800 shrink-0">
              View →
            </span>
          </button>
        )}

        {/* Stacked White Tenant Cards with Diagonal Corner Ribbons */}
        {displayedTenants.length === 0 ? (
          <div className="rounded-2xl border border-dashed border-gray-200 bg-gray-50/60 p-8 text-center space-y-2">
            <Users className="w-7 h-7 text-gray-400 mx-auto" />
            <div className="text-xs font-semibold text-gray-600">
              No tenants in this filter.
            </div>
            {!isReadOnly && vacantUnits.length > 0 && (
              <button
                type="button"
                onClick={() => onOpenOnboardUnit(vacantUnits[0]?.unit_id)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#489E44] px-3.5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Onboard to Vacant Unit</span>
              </button>
            )}
          </div>
        ) : (
          <div className="space-y-3">
            {displayedTenants.map((tenant) => {
              const property = properties.find(
                (p) => p.property_id === tenant.property_id
              );
              const unit = units.find((u) => u.unit_id === tenant.unit_id);
              const endDate =
                tenant.lease_end_date ||
                calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 11);
              const tenureInfo = getTenureRemainingInfo(endDate);

              const ribbonLabel = !tenant.is_active
                ? 'VACATED'
                : tenureInfo.isExpiringSoon
                  ? 'EXPIRING'
                  : 'ACTIVE';
              const ribbonBg = !tenant.is_active
                ? 'bg-slate-500'
                : tenureInfo.isExpiringSoon
                  ? 'bg-amber-600'
                  : 'bg-[#489E44]';

              return (
                <article
                  key={tenant.id}
                  onClick={() => setSelectedTenantId(tenant.id)}
                  className="relative overflow-hidden rounded-2xl border border-gray-100 bg-white p-4 shadow-xs hover:border-[#489E44]/40 transition-colors cursor-pointer"
                >
                  {/* Diagonal Corner Ribbon */}
                  <div
                    className={`absolute top-3 -right-8 w-28 rotate-45 text-center text-[9px] font-extrabold tracking-wider py-0.5 text-white shadow-2xs pointer-events-none ${ribbonBg}`}
                  >
                    {ribbonLabel}
                  </div>

                  <div className="flex items-center gap-3.5 pr-8">
                    <div
                      className={`flex h-12 w-12 shrink-0 items-center justify-center rounded-full font-bold text-sm ${getAvatarTone(
                        tenant.full_name
                      )}`}
                    >
                      {getInitials(tenant.full_name)}
                    </div>

                    <div className="min-w-0 flex-1">
                      <h3 className="text-sm font-bold text-[#0f172a] truncate">
                        {tenant.full_name}
                      </h3>
                      <div className="text-[11px] text-gray-500 truncate mt-0.5">
                        {unit ? `${unit.unit_name} · ${unit.floor}` : tenant.unit_id}
                        {property ? ` · ${property.property_name}` : ''}
                      </div>
                      <div className="mt-1.5 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                        {tenant.lease_type === 'Rental' ? (
                          <span className="font-semibold text-[#3E8E41] font-mono tabular-nums">
                            Monthly Rent: {formatINR(tenant.monthly_rent)}
                          </span>
                        ) : (
                          <span className="font-semibold text-[#3E8E41] font-mono tabular-nums">
                            Lease Deposit: {formatINR(tenant.lease_deposit)}
                          </span>
                        )}
                        <span className="text-[10px] text-gray-400">
                          · {tenant.lease_type}
                        </span>
                      </div>
                    </div>
                  </div>
                </article>
              );
            })}
          </div>
        )}

        {/* Quick Vacant Units Strip (1-tap onboard) */}
        {vacantUnits.length > 0 && (
          <div className="pt-2 space-y-2">
            <div className="flex items-center justify-between px-1">
              <span className="text-[11px] font-bold uppercase tracking-wider text-gray-400">
                Vacant Units Ready ({vacantUnits.length})
              </span>
              <button
                type="button"
                onClick={onOpenUnits}
                className="text-[11px] font-semibold text-[#489E44] hover:underline cursor-pointer"
              >
                All Units →
              </button>
            </div>
            <div className="space-y-2">
              {vacantUnits.slice(0, 3).map((u) => {
                const prop = properties.find((p) => p.property_id === u.property_id);
                return (
                  <div
                    key={u.unit_id}
                    className="rounded-2xl border border-gray-100 bg-gray-50/80 px-3.5 py-2.5 flex items-center justify-between gap-2"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-bold text-[#0f172a] truncate">
                        {u.unit_name} ({u.unit_type})
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {prop?.property_name} · {u.floor}
                      </div>
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={() => onOpenOnboardUnit(u.unit_id)}
                        className="rounded-xl bg-[#489E44] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-[#3E8E41] shrink-0 cursor-pointer"
                      >
                        + Onboard
                      </button>
                    )}
                  </div>
                );
              })}
            </div>
          </div>
        )}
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
                  Active tenancies within final 4 months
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

            {expiringTenants.length === 0 ? (
              <div className="rounded-2xl bg-gray-50 p-6 text-center text-xs text-gray-500">
                No leases expiring within the next 4 months.
              </div>
            ) : (
              <div className="space-y-3">
                {expiringTenants.map(({ tenant, property, unit, tenureInfo }) => {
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
                      className="rounded-2xl border border-amber-200 bg-amber-50/60 p-3.5 space-y-2.5"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div>
                          <div className="text-[11px] font-semibold text-[#3E8E41]">
                            {propName} · {unitName}
                          </div>
                          <div className="text-sm font-bold text-[#0f172a]">
                            {tenant.full_name}
                          </div>
                          <div className="text-[11px] font-mono text-gray-500">
                            Ends {tenant.lease_end_date} ({tenant.lease_type})
                          </div>
                        </div>
                        <span className="rounded-lg bg-amber-100 px-2 py-0.5 text-[11px] font-mono font-bold text-amber-900">
                          {tenureInfo.label}
                        </span>
                      </div>

                      {!isReadOnly && (
                        <div className="flex gap-2">
                          <a
                            href={tenantWaHref}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#489E44] px-2.5 py-2 text-[11px] font-semibold text-white hover:bg-[#3E8E41]"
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
                            <MessageSquare className="w-3.5 h-3.5 text-[#489E44]" />
                            <span>Alert Owner</span>
                          </a>
                        </div>
                      )}
                    </div>
                  );
                })}
              </div>
            )}
          </div>
        </div>
      )}

      {/* Tenant Quick-Detail Modal (when tapping a tenant card on Home Dashboard) */}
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
                  {selectedTenantDetail.tenant.lease_type} ({selectedTenantDetail.tenant.tenure_months}m)
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-gray-500">
                  {selectedTenantDetail.tenant.lease_type === 'Rental'
                    ? 'Monthly Rent'
                    : 'Lease Deposit'}
                </span>
                <span className="font-mono font-bold text-[#3E8E41]">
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
                <Gauge className="w-4 h-4 text-[#489E44]" />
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
                <FileText className="w-4 h-4 text-[#489E44]" />
                <span>View Invoices</span>
              </button>

              <button
                type="button"
                onClick={() => {
                  setSelectedTenantId(null);
                  onOpenTenants();
                }}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-3 py-2.5 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer"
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
