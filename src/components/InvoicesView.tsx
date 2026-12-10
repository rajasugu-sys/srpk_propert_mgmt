import React, { useMemo, useRef, useState } from 'react';
import { toBlob } from 'html-to-image';
import {
  AlertTriangle,
  ArrowDown,
  ArrowUp,
  ArrowUpDown,
  Check,
  CheckCircle2,
  Clock,
  Download,
  Eye,
  FileDown,
  Image as ImageIcon,
  LayoutGrid,
  Lock,
  MessageCircle,
  Pencil,
  Plus,
  Printer,
  RefreshCw,
  Share2,
  Table2,
  X,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  AppSettings,
  EbCollectionMode,
  HouseMaintenanceBill,
  InvoiceRecord,
  PaymentMode,
  PaymentStatus,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityReading,
} from '../types/estate';
import type { InvoicePaymentEventInput } from '../services/supabaseData';
import {
  buildDefaultWaterReference,
  buildWhatsAppInvoiceShareUrl,
  calculateUnitBuildingShares,
  computeWaterConsumptionAndCost,
  DEFAULT_WATER_RATE,
  formatBillingMonthLabel,
  formatFullMonthYearLabel,
  formatINR,
  formatInvoiceExportFileName,
  formatPaymentHistoryLine,
  formatShortPaymentDate,
  formatUnitEbDisplay,
  getBillingCycleSchedule,
  getInvoiceBreakdown,
  getRecentBillingMonthOptions,
  getUnitDisplayName,
  getUnitOriginalName,
  isInvoiceLockedStatus,
  normalizePaymentMode,
  normalizeWaterRate,
  normalizeWhatsAppDigits,
  PAYMENT_MODE_OPTIONS,
  resolveEbCollectionMode,
} from '../utils/billingEngine';
import { exportInvoicesSummaryPdf } from '../utils/invoicePdfExport';
import { safeUiText } from '../utils/errorFormat';
import { InvoiceImageTemplate } from './InvoiceImageTemplate';
import { MobileShellHeader } from './MobileShellHeader';

const INVOICES_VIEW_MODE_KEY = 'srpk_invoices_view_mode_v1';
type InvoiceViewMode = 'card' | 'table';
type InvoiceSortKey =
  | 'tenant'
  | 'unit'
  | 'rent'
  | 'water'
  | 'cleaning'
  | 'motor'
  | 'others'
  | 'lastBalance'
  | 'total'
  | 'paidAmount'
  | 'pendingBalance'
  | 'eb'
  | 'status';

interface InvoicesViewProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  houseMaintenanceBills: HouseMaintenanceBill[];
  utilityReadings: UtilityReading[];
  invoices: InvoiceRecord[];
  settings: AppSettings;
  billingMonth: string;
  selectedPropertyId: string;
  onBack: () => void;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  onChangeBillingMonth: (month: string) => void;
  onCreateInvoice: (invoice: InvoiceRecord) => Promise<boolean> | boolean | void;
  onUpdateInvoice: (
    invoice: InvoiceRecord,
    paymentEvent?: InvoicePaymentEventInput | null
  ) => Promise<boolean> | boolean | void;
  onSyncUnpaidInvoices?: (
    billingMonth: string,
    selectedPropertyId: string
  ) => Promise<number | false> | number | false | void;
  isReadOnly?: boolean;
  senderSignature?: string;
}

const ALL_STATUSES: PaymentStatus[] = [
  'Unpaid',
  'Partially Paid',
  'Partially Paid & Closed',
  'Paid & Closed',
];

function getStatusBadgeClasses(status: PaymentStatus): string {
  switch (status) {
    case 'Paid & Closed':
      return 'bg-emerald-50 text-[#3E8E41] border-emerald-200';
    case 'Partially Paid & Closed':
      return 'bg-purple-50 text-purple-700 border-purple-200';
    case 'Partially Paid':
      return 'bg-sky-50 text-sky-700 border-sky-200';
    case 'Unpaid':
    default:
      return 'bg-amber-50 text-amber-700 border-amber-200';
  }
}

function wrapCanvasLines(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i++) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

async function renderInvoiceToCanvasBlob(
  invoice: InvoiceRecord,
  unit: Unit | null
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;
  const scale = 2;
  const width = 400;
  const col1Width = Math.round(width * 0.7);
  const col2Width = width - col1Width;

  const floorAndUnit =
    `${invoice.floor || ''} ${invoice.unit_type || ''}`.trim() ||
    invoice.unit_name;
  const monthHeader = formatFullMonthYearLabel(invoice.billing_month);
  const {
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
    paidDateLabel,
    paymentHistory,
  } = getInvoiceBreakdown(invoice);

  const waterRef =
    invoice.water_reference !== undefined && invoice.water_reference.trim() !== ''
      ? invoice.water_reference.trim()
      : buildDefaultWaterReference({
          waterRr1: unit?.water_rr_number || '',
          waterRr2: unit?.water_rr_number2 || '',
          prev1: invoice.water_prev_1,
          curr1: invoice.water_curr_1,
          prev2: invoice.water_prev_2,
          curr2: invoice.water_curr_2,
        });
  const unitEbDisplay = unit
    ? formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)
    : 'N/A';
  const kebAccId =
    unitEbDisplay !== 'N/A'
      ? unitEbDisplay
      : (invoice.keb_account_id || '').trim();

  type CanvasRow = {
    fullSpan?: boolean;
    left: string;
    right?: string;
    leftBg: string;
    rightBg?: string;
    leftColor?: string;
    rightColor?: string;
    boldLeft?: boolean;
    boldRight?: boolean;
    fontSize?: number;
  };

  const paymentRows: CanvasRow[] =
    paymentHistory.length > 0
      ? [
          ...paymentHistory.map((p) => ({
            left: `Paid (${formatShortPaymentDate(p.paid_date)} · ${p.payment_mode})`,
            right: formatINR(p.amount_paid),
            leftBg: '#FFFFFF',
            rightBg: '#FFFFFF',
            boldRight: true,
          })),
          {
            left: 'Total Paid',
            right: formatINR(paidAmount),
            leftBg: '#FFFF00',
            rightBg: '#FFC000',
            boldLeft: true,
            boldRight: true,
          },
          ...(pendingBalance > 0
            ? [
                {
                  left: 'Balance Due',
                  right: formatINR(pendingBalance),
                  leftBg: '#FEE2E2',
                  rightBg: '#FECACA',
                  leftColor: '#B91C1C',
                  rightColor: '#B91C1C',
                  boldLeft: true,
                  boldRight: true,
                },
              ]
            : []),
        ]
      : [
          {
            left: 'Paid Date',
            right: paidDateLabel || '',
            leftBg: '#FFFF00',
            rightBg: '#FFC000',
            boldLeft: true,
            boldRight: true,
          },
        ];

  const rows: CanvasRow[] = [
    {
      fullSpan: true,
      left: `${invoice.tenant_name}   ${floorAndUnit}`,
      leftBg: '#FFFF00',
      boldLeft: true,
      fontSize: 14,
    },
    {
      fullSpan: true,
      left: monthHeader,
      leftBg: '#FFFF00',
      boldLeft: true,
      fontSize: 13,
    },
    {
      left: 'Rent',
      right: formatINR(rent),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    {
      left: `Water Bill${waterRef ? ` ${waterRef}` : ''}`,
      right: formatINR(water),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    {
      left: 'Maintenance (Cleaning)',
      right: formatINR(cleaning),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    {
      left: 'Motor Bill',
      right: formatINR(motor),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    {
      left: 'Others',
      right: formatINR(others),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    ...(lastMonthBalance > 0
      ? [
          {
            left: 'Last Month Balance',
            right: formatINR(lastMonthBalance),
            leftBg: '#FFFFFF',
            rightBg: '#FFFFFF',
            boldRight: true,
          },
        ]
      : []),
    {
      left: 'Total Amount',
      right: formatINR(totalAmount),
      leftBg: '#FFFF00',
      rightBg: '#FFC000',
      boldLeft: true,
      boldRight: true,
    },
    {
      left: `KEB Acc ID: ${kebAccId || 'N/A'}`,
      right: '',
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      leftColor: '#C00000',
      boldLeft: true,
    },
    {
      left: 'KEB (BESCOM) Bill',
      right: formatINR(eb),
      leftBg: '#FFFFFF',
      rightBg: '#FFFFFF',
      boldRight: true,
    },
    ...paymentRows,
  ];

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;

  const padX = 9;
  const padY = 8;
  const computedRows = rows.map((row) => {
    const fSize = row.fontSize || 13;
    const lineHeight = Math.round(fSize * 1.35);
    mCtx.font = `${row.boldLeft ? '700' : '400'} ${fSize}px Arial, Helvetica, sans-serif`;
    const maxW = (row.fullSpan ? width : col1Width) - padX * 2;
    const leftLines = wrapCanvasLines(mCtx, row.left, maxW);
    const height = Math.max(32, leftLines.length * lineHeight + padY * 2);
    return { ...row, fSize, lineHeight, leftLines, height };
  });

  const padOuter = 8;
  const totalTableHeight = computedRows.reduce((acc, r) => acc + r.height, 0);
  const canvasWidth = (width + padOuter * 2) * scale;
  const canvasHeight = (totalTableHeight + padOuter * 2) * scale;

  const canvas = document.createElement('canvas');
  canvas.width = canvasWidth;
  canvas.height = canvasHeight;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width + padOuter * 2, totalTableHeight + padOuter * 2);

  let y = padOuter;
  const x0 = padOuter;

  computedRows.forEach((row) => {
    if (row.fullSpan) {
      ctx.fillStyle = row.leftBg;
      ctx.fillRect(x0, y, width, row.height);
      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0, y, width, row.height);

      ctx.fillStyle = row.leftColor || '#000000';
      ctx.font = `${row.boldLeft ? '700' : '400'} ${row.fSize}px Arial, Helvetica, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const totalTextH = row.leftLines.length * row.lineHeight;
      let textY = y + (row.height - totalTextH) / 2 + row.lineHeight / 2;
      row.leftLines.forEach((line) => {
        ctx.fillText(line, x0 + width / 2, textY);
        textY += row.lineHeight;
      });
    } else {
      ctx.fillStyle = row.leftBg;
      ctx.fillRect(x0, y, col1Width, row.height);
      ctx.fillStyle = row.rightBg || '#FFFFFF';
      ctx.fillRect(x0 + col1Width, y, col2Width, row.height);

      ctx.strokeStyle = '#000000';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0, y, col1Width, row.height);
      ctx.strokeRect(x0 + col1Width, y, col2Width, row.height);

      ctx.fillStyle = row.leftColor || '#000000';
      ctx.font = `${row.boldLeft ? '700' : '400'} ${row.fSize}px Arial, Helvetica, sans-serif`;
      ctx.textAlign = 'center';
      ctx.textBaseline = 'middle';
      const totalTextH = row.leftLines.length * row.lineHeight;
      let textY = y + (row.height - totalTextH) / 2 + row.lineHeight / 2;
      row.leftLines.forEach((line) => {
        ctx.fillText(line, x0 + col1Width / 2, textY);
        textY += row.lineHeight;
      });

      if (row.right) {
        ctx.fillStyle = row.rightColor || '#000000';
        ctx.font = `${row.boldRight ? '700' : '600'} ${row.fSize}px Arial, Helvetica, sans-serif`;
        ctx.fillText(row.right, x0 + col1Width + col2Width / 2, y + row.height / 2);
      }
    }
    y += row.height;
  });

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export const InvoicesView: React.FC<InvoicesViewProps> = ({
  properties,
  units,
  tenants,
  houseMaintenanceBills,
  utilityReadings,
  invoices,
  settings,
  billingMonth,
  selectedPropertyId,
  onBack,
  onChangeSelectedPropertyId,
  onChangeBillingMonth,
  onCreateInvoice,
  onUpdateInvoice,
  onSyncUnpaidInvoices,
  isReadOnly = false,
  senderSignature,
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const effectiveSignature =
    senderSignature || settings.merchant_name || 'SRKP Rental Management';
  const [floorFilter, setFloorFilter] = useState<string>('ALL');
  const [unitFilter, setUnitFilter] = useState<string>('ALL');
  const [statusFilter, setStatusFilter] = useState<'ALL' | PaymentStatus>('ALL');
  const [sortKey, setSortKey] = useState<InvoiceSortKey>('unit');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');
  const [desktopViewMode, setDesktopViewMode] = useState<InvoiceViewMode>('table');
  const [viewMode, setViewMode] = useState<InvoiceViewMode>(() => {
    try {
      const saved = localStorage.getItem(INVOICES_VIEW_MODE_KEY);
      return saved === 'table' ? 'table' : 'card';
    } catch {
      return 'card';
    }
  });

  const activeDisplayMode: InvoiceViewMode = isDesktopLayout ? desktopViewMode : viewMode;

  const handleChangeViewMode = (mode: InvoiceViewMode) => {
    if (isDesktopLayout) {
      setDesktopViewMode(mode);
      return;
    }
    setViewMode(mode);
    try {
      localStorage.setItem(INVOICES_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage write issues
    }
  };

  const handleToggleSort = (key: InvoiceSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir(
        key === 'total' ||
          key === 'rent' ||
          key === 'eb' ||
          key === 'water' ||
          key === 'lastBalance' ||
          key === 'paidAmount' ||
          key === 'pendingBalance'
          ? 'desc'
          : 'asc'
      );
    }
  };

  const [isGenerating, setIsGenerating] = useState(false);
  const [isSyncingInvoices, setIsSyncingInvoices] = useState(false);
  const [genWarning, setGenWarning] = useState<string | null>(null);
  const [genSuccess, setGenSuccess] = useState<string | null>(null);

  const [viewingInvoiceId, setViewingInvoiceId] = useState<string | null>(null);
  const [printingInvoiceId, setPrintingInvoiceId] = useState<string | null>(null);

  // Non-Editable PNG Invoice Preview & Share Modal State
  const [sharingInvoiceId, setSharingInvoiceId] = useState<string | null>(null);
  const [isGeneratingImage, setIsGeneratingImage] = useState(false);
  const [shareFeedback, setShareFeedback] = useState<string | null>(null);
  const invoiceCaptureRef = useRef<HTMLDivElement | null>(null);

  // Edit / Update Status Modal state (payment mode, installment payments, EB mode & dates)
  const [editingInvoiceId, setEditingInvoiceId] = useState<string | null>(null);
  const [editStatus, setEditStatus] = useState<PaymentStatus>('Unpaid');
  const [editInstallmentAmount, setEditInstallmentAmount] = useState<string>('');
  const [editPaidDate, setEditPaidDate] = useState<string>('');
  const [editPaymentMode, setEditPaymentMode] = useState<PaymentMode>('GPay');
  const [editPaymentNotes, setEditPaymentNotes] = useState<string>('');
  const [editEbCollectionMode, setEditEbCollectionMode] =
    useState<EbCollectionMode>('Unpaid');
  const [editEbPaidDate, setEditEbPaidDate] = useState<string>('');
  const [isSavingStatus, setIsSavingStatus] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Inline KEB (BESCOM) independent status + Paid Date drafts (works even on locked invoices)
  const [inlineEbDrafts, setInlineEbDrafts] = useState<
    Record<string, { mode: EbCollectionMode; paidDate: string }>
  >({});
  const [savingInlineEbId, setSavingInlineEbId] = useState<string | null>(null);

  const scopedUnits = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? units
        : units.filter((u) => u.property_id === selectedPropertyId),
    [units, selectedPropertyId]
  );

  const availableFloors = useMemo(() => {
    const set = new Set<string>();
    scopedUnits.forEach((u) => set.add(u.floor));
    return Array.from(set);
  }, [scopedUnits]);

  const floorScopedUnits = useMemo(
    () =>
      floorFilter === 'ALL'
        ? scopedUnits
        : scopedUnits.filter((u) => u.floor === floorFilter),
    [scopedUnits, floorFilter]
  );

  const occupiedUnits = useMemo(
    () =>
      floorScopedUnits.filter(
        (u) => u.status === 'OCCUPIED' && Boolean(u.current_tenant_id)
      ),
    [floorScopedUnits]
  );

  const buildInvoiceForUnit = (
    unit: Unit
  ): { invoice?: InvoiceRecord; error?: string } => {
    const property = properties.find((p) => p.property_id === unit.property_id);
    if (!property) {
      return { error: `Parent property missing for unit ${unit.unit_name}.` };
    }

    const tenant =
      (unit.current_tenant_id
        ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active)
        : undefined) ||
      tenants.find((t) => t.unit_id === unit.unit_id && t.is_active);
    if (!tenant) {
      return { error: `No active tenant found for ${unit.unit_name}.` };
    }

    // Strict Idempotency Check: UNIQUE(unit_id, tenant_id, billing_month)
    const duplicate = invoices.find(
      (inv) =>
        inv.unit_id === unit.unit_id &&
        inv.tenant_id === tenant.id &&
        inv.billing_month === billingMonth
    );
    if (duplicate) {
      return {
        error: `Duplicate Blocked: Invoice ${duplicate.id} already exists for ${property.property_name} · ${unit.unit_name} (${tenant.full_name}) in ${formatBillingMonthLabel(billingMonth)}.`,
      };
    }

    const reading = utilityReadings.find(
      (r) => r.unit_id === unit.unit_id && r.billing_month === billingMonth
    );

    const rentAmount = tenant.lease_type === 'Lease' ? 0 : tenant.monthly_rent;
    const tenantCleaningFee = tenant.monthly_maintenance_charge;

    const houseMaint = houseMaintenanceBills.find(
      (m) =>
        m.property_id === unit.property_id && m.billing_month === billingMonth
    );
    const bldgTotal = houseMaint?.total_house_maintenance ?? 0;
    const {
      occupiedCount,
      motorBillAmount,
      buildingMaintenanceShare: bldgShare,
    } = calculateUnitBuildingShares({
      houseId: unit.property_id,
      commonEbTotal: houseMaint?.common_eb_amount ?? 0,
      totalHouseMaintenance: bldgTotal,
      units,
      tenants,
      targetUnitId: unit.unit_id,
    });
    const bldgItems = houseMaint
      ? [
          {
            name: `Common Motor Electricity (${property.utility_provider})`,
            amount: houseMaint.common_eb_amount,
          },
          ...houseMaint.additional_charges.map((c) => ({
            name: c.charge_name,
            amount: c.charge_amount,
          })),
        ]
      : [];

    const ebAmount = reading?.eb_bill_amount ?? 0;
    const ebCollectionMode: EbCollectionMode = 'Unpaid';
    const ebPaidToOwner = false;

    const waterPrev1 = reading?.prev_reading_1 ?? unit.last_water_reading_1;
    const waterCurr1 = reading?.curr_reading_1 ?? unit.last_water_reading_1;
    const waterPrev2 = reading?.prev_reading_2 ?? unit.last_water_reading_2;
    const waterCurr2 = reading?.curr_reading_2 ?? unit.last_water_reading_2;
    const isWaterRateCustom = Boolean(
      reading?.water_rate_custom ?? tenant.water_rate_custom
    );
    const rawWaterRate =
      reading?.water_rate ?? tenant.water_charge ?? DEFAULT_WATER_RATE;
    const waterCalc = computeWaterConsumptionAndCost({
      prev1: waterPrev1,
      curr1: waterCurr1,
      prev2: waterPrev2,
      curr2: waterCurr2,
      hasMeter2: Boolean(unit.water_rr_number2),
      waterRate: rawWaterRate,
      waterRateCustom: isWaterRateCustom,
    });
    const waterRate = normalizeWaterRate(
      waterCalc.waterRate,
      isWaterRateCustom,
      DEFAULT_WATER_RATE
    );
    const netWaterUnits = reading ? waterCalc.netLiters : 0;
    const waterAmount = reading ? waterCalc.waterCost : 0;

    // Automatic Balance Carry-Forward from most recent prior Partially Paid & Closed invoice
    const priorInvoices = invoices
      .filter(
        (inv) => inv.tenant_id === tenant.id && inv.billing_month < billingMonth
      )
      .sort((a, b) => b.billing_month.localeCompare(a.billing_month));
    const latestPrior = priorInvoices[0];
    const carriedForwardBalance =
      latestPrior &&
      latestPrior.payment_status === 'Partially Paid & Closed' &&
      latestPrior.balance_due > 0
        ? latestPrior.balance_due
        : 0;

    const totalBillValue =
      rentAmount +
      tenantCleaningFee +
      bldgShare +
      waterAmount +
      ebAmount +
      carriedForwardBalance;
    const totalPayableToOwner =
      rentAmount +
      tenantCleaningFee +
      bldgShare +
      waterAmount +
      carriedForwardBalance;

    const othersAmount = Math.max(0, bldgShare - motorBillAmount);

    const displayUnitName = getUnitDisplayName(unit, tenants);
    const invId = `INV-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`;
    const invoice: InvoiceRecord = {
      id: invId,
      property_id: property.property_id,
      property_name: property.property_name,
      unit_id: unit.unit_id,
      tenant_id: tenant.id,
      billing_month: billingMonth,
      unit_name: displayUnitName,
      unit_type: unit.unit_type,
      floor: unit.floor,
      tenant_name: tenant.full_name,
      whatsapp_phone: tenant.whatsapp_phone,
      lease_type: tenant.lease_type,
      rent_amount: rentAmount,
      tenant_cleaning_fee: tenantCleaningFee,
      building_maintenance_total: bldgTotal,
      building_unit_count: occupiedCount,
      building_maintenance_share: bldgShare,
      building_maintenance_items: bldgItems,
      eb_amount: ebAmount,
      eb_paid_to_owner: ebPaidToOwner,
      eb_collection_mode: ebCollectionMode,
      eb_paid_date: null,
      water_prev_1: waterPrev1,
      water_curr_1: waterCurr1,
      water_prev_2: waterPrev2,
      water_curr_2: waterCurr2,
      water_net_units: netWaterUnits,
      water_rate: waterRate,
      water_rate_custom: isWaterRateCustom,
      water_amount: waterAmount,
      carried_forward_balance: carriedForwardBalance,
      total_bill_value: totalBillValue,
      total_payable_to_owner: totalPayableToOwner,
      amount_paid: 0,
      balance_due: totalPayableToOwner,
      payment_status: 'Unpaid',
      is_locked: false,
      keb_account_id: formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number),
      water_reference: buildDefaultWaterReference({
        waterRr1: unit.water_rr_number,
        waterRr2: unit.water_rr_number2,
        prev1: waterPrev1,
        curr1: waterCurr1,
        prev2: waterPrev2,
        curr2: waterCurr2,
      }),
      motor_bill_amount: motorBillAmount,
      others_amount: othersAmount,
      generated_at: new Date().toISOString(),
      due_date: getBillingCycleSchedule(billingMonth).dueDateIso,
      paid_at: null,
      closed_at: null,
    };

    return { invoice };
  };

  const handleGenerateSingle = async () => {
    if (isGenerating) return;
    setGenWarning(null);
    setGenSuccess(null);

    let targetUnit: Unit | undefined;
    if (unitFilter !== 'ALL') {
      targetUnit = units.find((u) => u.unit_id === unitFilter);
      if (!targetUnit) return;
      const targetDisplayName = getUnitDisplayName(targetUnit, tenants);
      if (targetUnit.status !== 'OCCUPIED' || !targetUnit.current_tenant_id) {
        setGenWarning(
          `${targetDisplayName} is currently VACANT. Onboard a tenant before generating a bill.`
        );
        return;
      }
    } else {
      const unbilled = occupiedUnits.find(
        (u) =>
          !invoices.some(
            (inv) =>
              inv.unit_id === u.unit_id &&
              inv.tenant_id === u.current_tenant_id &&
              inv.billing_month === billingMonth
          )
      );
      targetUnit = unbilled || occupiedUnits[0];
    }

    if (!targetUnit) {
      setGenWarning('No occupied units found in the selected House / Floor filter.');
      return;
    }

    const result = buildInvoiceForUnit(targetUnit);
    if (result.error) {
      setGenWarning(result.error);
      return;
    }
    if (result.invoice) {
      setIsGenerating(true);
      try {
        const ok = await onCreateInvoice(result.invoice);
        if (ok === false) {
          setGenWarning(
            `Failed saving invoice ${result.invoice.id} to Supabase. Check the error banner and try again.`
          );
          return;
        }
        setGenSuccess(
          `Generated invoice ${result.invoice.id} for ${result.invoice.property_name} · ${result.invoice.unit_name} (${formatINR(
            result.invoice.total_payable_to_owner
          )} payable to owner${
            result.invoice.carried_forward_balance > 0
              ? `, incl. ${formatINR(result.invoice.carried_forward_balance)} arrears`
              : ''
          }).`
        );
      } finally {
        setIsGenerating(false);
      }
    }
  };

  const handleGenerateAllMissing = async () => {
    if (isGenerating) return;
    setGenWarning(null);
    setGenSuccess(null);
    let createdCount = 0;
    let skippedCount = 0;
    let failedCount = 0;

    const targetPool =
      unitFilter !== 'ALL'
        ? occupiedUnits.filter((u) => u.unit_id === unitFilter)
        : occupiedUnits;

    setIsGenerating(true);
    try {
      for (const unit of targetPool) {
        const res = buildInvoiceForUnit(unit);
        if (res.invoice) {
          const ok = await onCreateInvoice(res.invoice);
          if (ok === false) {
            failedCount++;
          } else {
            createdCount++;
          }
        } else {
          skippedCount++;
        }
      }

      if (failedCount > 0) {
        setGenWarning(
          `Saved ${createdCount} invoice(s), but ${failedCount} failed writing to Supabase. Check the error banner and retry.`
        );
      } else if (createdCount === 0 && skippedCount > 0) {
        setGenWarning(
          `All ${skippedCount} occupied unit(s) already have invoices for ${formatBillingMonthLabel(
            billingMonth
          )}. Duplicate creation prevented.`
        );
      } else {
        setGenSuccess(
          `Generated ${createdCount} new invoice(s) for ${formatBillingMonthLabel(
            billingMonth
          )}${skippedCount > 0 ? ` (${skippedCount} existing skipped to prevent duplicates)` : ''}.`
        );
      }
    } finally {
      setIsGenerating(false);
    }
  };

  const openEditStatusModal = (inv: InvoiceRecord) => {
    if (inv.is_locked) return;
    const resolvedMode = resolveEbCollectionMode(inv);
    const todayIso = new Date().toISOString().slice(0, 10);
    const breakdown = getInvoiceBreakdown(inv);
    const remaining = Math.max(0, breakdown.totalAmount - breakdown.paidAmount);

    setEditingInvoiceId(inv.id);
    setEditStatus(inv.payment_status);
    setEditInstallmentAmount(
      inv.payment_status === 'Paid & Closed' ? String(remaining) : ''
    );
    setEditPaidDate(todayIso);
    setEditPaymentMode(normalizePaymentMode(inv.payment_mode));
    setEditPaymentNotes('');
    setEditEbCollectionMode(resolvedMode);
    setEditEbPaidDate(
      resolvedMode === 'Unpaid'
        ? ''
        : inv.eb_paid_date
          ? String(inv.eb_paid_date).slice(0, 10)
          : todayIso
    );
    setEditError(null);
  };

  const editingInvoice = useMemo(
    () => invoices.find((inv) => inv.id === editingInvoiceId) || null,
    [invoices, editingInvoiceId]
  );

  const editingBreakdown = useMemo(
    () => (editingInvoice ? getInvoiceBreakdown(editingInvoice) : null),
    [editingInvoice]
  );

  const editingUnit = useMemo(
    () =>
      editingInvoice
        ? units.find((u) => u.unit_id === editingInvoice.unit_id) || null
        : null,
    [units, editingInvoice]
  );

  const editPreviewTotalPayable = useMemo(() => {
    if (!editingInvoice || !editingBreakdown) return 0;
    return editingBreakdown.totalAmount;
  }, [editingInvoice, editingBreakdown]);

  const editExistingPaid = useMemo(() => {
    if (!editingBreakdown) return 0;
    return editingBreakdown.paidAmount;
  }, [editingBreakdown]);

  const editRemainingBeforeNew = useMemo(
    () => Math.max(0, editPreviewTotalPayable - editExistingPaid),
    [editPreviewTotalPayable, editExistingPaid]
  );

  const getInlineEbDraft = (
    inv: InvoiceRecord
  ): { mode: EbCollectionMode; paidDate: string } => {
    const existing = inlineEbDrafts[inv.id];
    if (existing) return existing;
    const mode = resolveEbCollectionMode(inv);
    return {
      mode,
      paidDate:
        mode === 'Paid' && inv.eb_paid_date
          ? String(inv.eb_paid_date).slice(0, 10)
          : '',
    };
  };

  const handleChangeInlineEbMode = (
    inv: InvoiceRecord,
    nextMode: EbCollectionMode
  ) => {
    const todayIso = new Date().toISOString().slice(0, 10);
    const savedPaidDate = inv.eb_paid_date
      ? String(inv.eb_paid_date).slice(0, 10)
      : '';
    setInlineEbDrafts((prev) => ({
      ...prev,
      [inv.id]: {
        mode: nextMode,
        paidDate:
          nextMode === 'Paid'
            ? prev[inv.id]?.paidDate || savedPaidDate || todayIso
            : '',
      },
    }));
  };

  const handleChangeInlineEbDate = (inv: InvoiceRecord, nextDate: string) => {
    setInlineEbDrafts((prev) => ({
      ...prev,
      [inv.id]: {
        mode: 'Paid',
        paidDate: nextDate,
      },
    }));
  };

  const handleSaveInlineEb = async (inv: InvoiceRecord) => {
    if (isReadOnly || savingInlineEbId) return;
    const draft = getInlineEbDraft(inv);
    const todayIso = new Date().toISOString().slice(0, 10);
    const nextMode: EbCollectionMode = draft.mode === 'Paid' ? 'Paid' : 'Unpaid';
    const nextEbPaidDate =
      nextMode === 'Paid' ? draft.paidDate.trim() || todayIso : null;

    setSavingInlineEbId(inv.id);
    setGenWarning(null);
    setGenSuccess(null);
    try {
      const ok = await onUpdateInvoice({
        ...inv,
        eb_collection_mode: nextMode,
        eb_paid_to_owner: false,
        eb_paid_date: nextEbPaidDate,
      });
      if (ok === false) {
        setGenWarning(
          `Failed updating KEB status for ${inv.tenant_name || inv.unit_name}. Please retry.`
        );
        return;
      }
      setInlineEbDrafts((prev) => {
        const next = { ...prev };
        delete next[inv.id];
        return next;
      });
      setGenSuccess(
        `KEB status updated to ${nextMode}${
          nextEbPaidDate ? ` (${nextEbPaidDate})` : ''
        } for ${inv.tenant_name || inv.unit_name}.`
      );
    } finally {
      setSavingInlineEbId(null);
    }
  };

  const handleSaveStatusUpdate = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingInvoice || editingInvoice.is_locked) return;
    setEditError(null);

    const todayIso = new Date().toISOString().slice(0, 10);
    const existingPaid = editExistingPaid;
    const existingRemaining = editRemainingBeforeNew;
    let installmentAmount = 0;
    let nextPaid = existingPaid;

    if (editStatus === 'Unpaid') {
      if (existingPaid > 0) {
        setEditError(
          'This invoice already has recorded payment entries and cannot be reverted to Unpaid.'
        );
        return;
      }
      installmentAmount = 0;
      nextPaid = 0;
    } else {
      if (!PAYMENT_MODE_OPTIONS.includes(editPaymentMode)) {
        setEditError('Please select a valid Payment Mode (GPay, PhonePe, Credit, or Cash).');
        return;
      }
      if (!editPaidDate.trim()) {
        setEditError('Please select a Paid Date for this payment.');
        return;
      }

      if (editStatus === 'Paid & Closed') {
        installmentAmount = existingRemaining;
        nextPaid = editPreviewTotalPayable;
      } else {
        const rawInput = editInstallmentAmount.trim();
        const parsed = rawInput === '' ? 0 : Number(rawInput);
        if (!Number.isFinite(parsed) || parsed < 0) {
          setEditError('Enter a valid Payment Amount (0 or more).');
          return;
        }
        const roundedInstallment = Math.round(parsed);
        if (existingPaid === 0 && roundedInstallment <= 0) {
          setEditError('Enter a Payment Amount greater than ₹0.');
          return;
        }
        if (roundedInstallment > existingRemaining) {
          setEditError(
            `This payment (${formatINR(roundedInstallment)}) exceeds remaining balance (${formatINR(
              existingRemaining
            )}).`
          );
          return;
        }
        if (
          editStatus === 'Partially Paid & Closed' &&
          existingPaid + roundedInstallment >= editPreviewTotalPayable
        ) {
          setEditError(
            'Remaining balance is ₹0 — choose "Paid & Closed" instead.'
          );
          return;
        }
        installmentAmount = roundedInstallment;
        nextPaid = Math.min(editPreviewTotalPayable, existingPaid + installmentAmount);
      }
    }

    const nextBalance =
      editStatus === 'Paid & Closed'
        ? 0
        : Math.max(0, editPreviewTotalPayable - nextPaid);
    const nextLocked = isInvoiceLockedStatus(editStatus);
    const nextEbPaidToOwner = false;
    const nextEbPaidDate =
      editEbCollectionMode === 'Unpaid'
        ? null
        : editEbPaidDate.trim() || todayIso;

    const resolvedPaidDate = editPaidDate.trim() || todayIso;
    const trimmedNotes = editPaymentNotes.trim();
    const shouldAppendPaymentEvent =
      editStatus !== 'Unpaid' &&
      (installmentAmount > 0 ||
        editStatus !== editingInvoice.payment_status ||
        trimmedNotes !== '');

    const paymentEvent: InvoicePaymentEventInput | null = shouldAppendPaymentEvent
      ? {
          amount_paid: installmentAmount,
          payment_mode: editPaymentMode,
          paid_date: resolvedPaidDate,
          status: editStatus as Exclude<PaymentStatus, 'Unpaid'>,
          notes: trimmedNotes,
          legacyBaseline:
            (editingInvoice.payment_history?.length ?? 0) === 0 && existingPaid > 0
              ? {
                  amount_paid: existingPaid,
                  payment_mode: normalizePaymentMode(editingInvoice.payment_mode),
                  paid_date:
                    editingInvoice.paid_date || editingInvoice.paid_at || resolvedPaidDate,
                  status:
                    editingInvoice.payment_status === 'Unpaid'
                      ? 'Partially Paid'
                      : editingInvoice.payment_status,
                  notes: 'Previous recorded payment',
                }
              : null,
        }
      : null;

    const updated: InvoiceRecord = {
      ...editingInvoice,
      eb_collection_mode: editEbCollectionMode,
      eb_paid_to_owner: nextEbPaidToOwner,
      eb_paid_date: nextEbPaidDate,
      total_payable_to_owner: editPreviewTotalPayable,
      amount_paid: nextPaid,
      balance_due: nextBalance,
      payment_status: editStatus,
      payment_mode: editStatus === 'Unpaid' ? null : editPaymentMode,
      payment_notes:
        editStatus === 'Unpaid'
          ? ''
          : trimmedNotes || editingInvoice.payment_notes || '',
      is_locked: nextLocked,
      paid_date:
        nextPaid > 0
          ? resolvedPaidDate
          : editStatus === 'Unpaid'
            ? null
            : editingInvoice.paid_date || editingInvoice.paid_at || null,
      paid_at:
        nextPaid > 0
          ? resolvedPaidDate
          : editStatus === 'Unpaid'
            ? null
            : editingInvoice.paid_at || null,
      closed_at: nextLocked ? todayIso : null,
    };

    setIsSavingStatus(true);
    try {
      const ok = await onUpdateInvoice(updated, paymentEvent);
      if (ok === false) {
        setEditError(
          'Failed saving invoice payment in Supabase. Check the error banner and retry.'
        );
        return;
      }
      setEditingInvoiceId(null);
      setGenSuccess(
        paymentEvent
          ? `Recorded ${formatINR(installmentAmount)} (${editPaymentMode}) for ${editingInvoice.tenant_name || editingInvoice.unit_name}.`
          : `Updated invoice status for ${editingInvoice.tenant_name || editingInvoice.unit_name}.`
      );
    } finally {
      setIsSavingStatus(false);
    }
  };

  const filteredInvoices = useMemo(() => {
    const base = invoices.filter((inv) => {
      if (billingMonth && inv.billing_month !== billingMonth) return false;
      if (selectedPropertyId !== 'ALL' && inv.property_id !== selectedPropertyId) {
        return false;
      }
      if (floorFilter !== 'ALL' && inv.floor !== floorFilter) return false;
      if (unitFilter !== 'ALL' && inv.unit_id !== unitFilter) return false;
      if (statusFilter !== 'ALL' && inv.payment_status !== statusFilter) return false;
      return true;
    });

    return [...base].sort((a, b) => {
      const ba = getInvoiceBreakdown(a);
      const bb = getInvoiceBreakdown(b);
      let cmp = 0;
      switch (sortKey) {
        case 'tenant':
          cmp = (a.tenant_name || a.unit_name).localeCompare(
            b.tenant_name || b.unit_name
          );
          break;
        case 'rent':
          cmp = ba.rent - bb.rent;
          break;
        case 'water':
          cmp = ba.water - bb.water;
          break;
        case 'cleaning':
          cmp = ba.cleaning - bb.cleaning;
          break;
        case 'motor':
          cmp = ba.motor - bb.motor;
          break;
        case 'others':
          cmp = ba.others - bb.others;
          break;
        case 'lastBalance':
          cmp = ba.lastMonthBalance - bb.lastMonthBalance;
          break;
        case 'total':
          cmp = ba.totalAmount - bb.totalAmount;
          break;
        case 'paidAmount':
          cmp = ba.paidAmount - bb.paidAmount;
          break;
        case 'pendingBalance':
          cmp = ba.pendingBalance - bb.pendingBalance;
          break;
        case 'eb':
          cmp = ba.eb - bb.eb;
          break;
        case 'status':
          cmp = a.payment_status.localeCompare(b.payment_status);
          break;
        case 'unit':
        default:
          cmp = `${a.property_name}-${a.unit_name}-${a.tenant_name}`.localeCompare(
            `${b.property_name}-${b.unit_name}-${b.tenant_name}`
          );
          break;
      }
      if (cmp === 0) {
        cmp = `${a.property_name}-${a.unit_name}`.localeCompare(
          `${b.property_name}-${b.unit_name}`
        );
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
  }, [
    invoices,
    billingMonth,
    selectedPropertyId,
    floorFilter,
    unitFilter,
    statusFilter,
    sortKey,
    sortDir,
  ]);

  const activeModalInvoice = useMemo(
    () => invoices.find((inv) => inv.id === viewingInvoiceId) || null,
    [invoices, viewingInvoiceId]
  );

  const sharingInvoice = useMemo(
    () => invoices.find((inv) => inv.id === sharingInvoiceId) || null,
    [invoices, sharingInvoiceId]
  );

  const sharingUnit = useMemo(
    () =>
      sharingInvoice
        ? units.find((u) => u.unit_id === sharingInvoice.unit_id) || null
        : null,
    [units, sharingInvoice]
  );

  const printableInvoice = useMemo(
    () =>
      invoices.find((inv) => inv.id === (printingInvoiceId || viewingInvoiceId)) ||
      null,
    [invoices, printingInvoiceId, viewingInvoiceId]
  );

  const triggerPrint = (invoiceId: string) => {
    setPrintingInvoiceId(invoiceId);
    setTimeout(() => {
      window.print();
    }, 80);
  };

  const buildInvoiceFileName = (invoice: InvoiceRecord): string => {
    const safeTenant = (invoice.tenant_name || invoice.unit_name || 'Tenant')
      .trim()
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    const safeMonth = formatBillingMonthLabel(invoice.billing_month)
      .replace(/[^a-zA-Z0-9]+/g, '_')
      .replace(/^_+|_+$/g, '');
    return `Invoice-${safeTenant || 'Tenant'}-${safeMonth || invoice.billing_month}.png`;
  };

  const captureInvoicePngBlob = async (
    targetInvoice?: InvoiceRecord
  ): Promise<{
    blob: Blob;
    fileName: string;
  } | null> => {
    const inv = targetInvoice || sharingInvoice;
    if (!inv) return null;
    const fileName = buildInvoiceFileName(inv);
    const targetUnit = units.find((u) => u.unit_id === inv.unit_id) || null;

    if (invoiceCaptureRef.current && sharingInvoice?.id === inv.id) {
      try {
        if (document.fonts && document.fonts.ready) {
          await document.fonts.ready;
        }
      } catch {
        // Ignore font readiness issues
      }
      try {
        const blob = await toBlob(invoiceCaptureRef.current, {
          pixelRatio: 2,
          backgroundColor: '#ffffff',
          cacheBust: true,
          skipFonts: true,
          fontEmbedCSS: '',
        });
        if (blob) {
          return { blob, fileName };
        }
      } catch {
        // Fall through cleanly to Canvas 2D PNG renderer
      }
    }

    const fallbackBlob = await renderInvoiceToCanvasBlob(inv, targetUnit);
    if (!fallbackBlob) return null;
    return { blob: fallbackBlob, fileName };
  };

  const triggerPngDownload = (blob: Blob, fileName: string) => {
    const url = URL.createObjectURL(blob);
    const anchor = document.createElement('a');
    anchor.href = url;
    anchor.download = fileName;
    document.body.appendChild(anchor);
    anchor.click();
    document.body.removeChild(anchor);
    setTimeout(() => URL.revokeObjectURL(url), 1500);
  };

  const handleDownloadInvoicePng = async (targetInvoice?: InvoiceRecord) => {
    const inv = targetInvoice || sharingInvoice;
    if (isGeneratingImage || !inv) return;
    setIsGeneratingImage(true);
    setShareFeedback(null);
    try {
      const captured = await captureInvoicePngBlob(inv);
      if (!captured) {
        setGenWarning('Could not generate invoice image. Please retry.');
        return;
      }
      triggerPngDownload(captured.blob, captured.fileName);
      setShareFeedback(`Saved ${captured.fileName}`);
      setGenSuccess(`Downloaded ${captured.fileName}`);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const handleShareInvoicePng = async (targetInvoice?: InvoiceRecord) => {
    const inv = targetInvoice || sharingInvoice;
    if (isGeneratingImage || !inv) return;
    setIsGeneratingImage(true);
    setShareFeedback(null);
    setGenWarning(null);
    try {
      const captured = await captureInvoicePngBlob(inv);
      if (!captured) {
        setGenWarning('Could not generate invoice image. Please retry.');
        return;
      }

      const imageFile = new File([captured.blob], captured.fileName, {
        type: 'image/png',
      });

      // 1. Mobile / supported browsers: share PNG image directly via native share sheet (no formatted text)
      const canShareFiles =
        typeof navigator !== 'undefined' &&
        typeof navigator.share === 'function' &&
        typeof navigator.canShare === 'function' &&
        (() => {
          try {
            return navigator.canShare({ files: [imageFile] });
          } catch {
            return false;
          }
        })();

      if (canShareFiles) {
        try {
          await navigator.share({
            files: [imageFile],
          });
          const sharedMsg = `Shared ${captured.fileName} image directly.`;
          setShareFeedback(sharedMsg);
          setGenSuccess(sharedMsg);
          return;
        } catch (err) {
          if (err instanceof DOMException && err.name === 'AbortError') {
            return;
          }
          // Fall through to desktop PNG download + direct chat link if share throws
        }
      }

      // 2. Desktop / browsers without file-share support: download PNG + copy image + open tenant WhatsApp chat (NO text)
      triggerPngDownload(captured.blob, captured.fileName);

      let copiedImage = false;
      if (
        typeof navigator !== 'undefined' &&
        navigator.clipboard &&
        typeof navigator.clipboard.write === 'function' &&
        typeof ClipboardItem !== 'undefined'
      ) {
        try {
          await navigator.clipboard.write([
            new ClipboardItem({ 'image/png': captured.blob }),
          ]);
          copiedImage = true;
        } catch {
          copiedImage = false;
        }
      }

      const digits = normalizeWhatsAppDigits(inv.whatsapp_phone || '');
      const waUrl = digits
        ? `https://wa.me/${digits}`
        : 'https://web.whatsapp.com/';
      const waAnchor = document.createElement('a');
      waAnchor.href = waUrl;
      waAnchor.target = '_blank';
      waAnchor.rel = 'noopener noreferrer';
      document.body.appendChild(waAnchor);
      waAnchor.click();
      document.body.removeChild(waAnchor);

      const okMsg = copiedImage
        ? `${captured.fileName} downloaded & copied — paste (Ctrl+V) or attach the PNG directly in ${inv.tenant_name}'s WhatsApp chat.`
        : `${captured.fileName} downloaded — attach & send the PNG image in ${inv.tenant_name}'s WhatsApp chat.`;
      setShareFeedback(okMsg);
      setGenSuccess(okMsg);
    } finally {
      setIsGeneratingImage(false);
    }
  };

  const cycleSchedule = useMemo(
    () => getBillingCycleSchedule(billingMonth),
    [billingMonth]
  );

  const monthSelectOptions = useMemo(
    () =>
      getRecentBillingMonthOptions(
        [billingMonth, ...invoices.map((i) => i.billing_month)],
        6
      ),
    [billingMonth, invoices]
  );

  return (
    <div>
      <div className="print:hidden">
        <MobileShellHeader
          title="Invoices"
          subtitle={`Billing, EB Mode & PNG Invoices · ${formatBillingMonthLabel(billingMonth)}`}
          onBack={onBack}
          rightSlot={
            <select
              aria-label="Billing Month"
              value={billingMonth}
              onChange={(e) => onChangeBillingMonth(e.target.value)}
              className="rounded-xl bg-white/15 border border-white/25 px-2.5 py-1.5 text-xs font-bold text-white cursor-pointer"
            >
              {monthSelectOptions.map((m) => (
                <option key={m} value={m} className="text-slate-900">
                  {formatBillingMonthLabel(m)}
                </option>
              ))}
            </select>
          }
        />

        {/* Container: Desktop flat canvas vs Mobile curved sheet */}
        <div
          className={
            isDesktopLayout
              ? 'space-y-5'
              : 'bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-24 min-h-[calc(100vh-120px)] space-y-4'
          }
        >
          {/* Consolidated 3 Cascading Filters + Duplicate-Safe Generator */}
          <section
            className={`rounded-2xl border p-4 space-y-3 ${
              isDesktopLayout
                ? 'border-slate-200 bg-white'
                : 'border-gray-100 bg-gray-50/80 p-3.5'
            }`}
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="min-w-0">
                <h2 className="text-xs font-bold text-[#0f172a]">
                  Monthly Tenant Bill Generator
                </h2>
                <p className="text-[11px] text-gray-500 mt-0.5 leading-snug">
                  Rent + Water + Maintenance + Motor + Others + Last Month Balance
                </p>
              </div>
              <div className="flex flex-wrap items-center gap-1.5 text-[11px]">
                <span className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1 font-semibold text-slate-700">
                  Due: {cycleSchedule.dueDateLabel}
                </span>
                <span
                  className={`rounded-lg border px-2.5 py-1 font-semibold ${
                    cycleSchedule.isReminderActive
                      ? 'border-emerald-200 bg-emerald-50 text-[#0F763E]'
                      : 'border-slate-200 bg-slate-50 text-slate-600'
                  }`}
                >
                  {cycleSchedule.isReminderActive
                    ? `WhatsApp Reminders Active (since ${cycleSchedule.reminderStartLabel})`
                    : `WhatsApp Reminders start ${cycleSchedule.reminderStartLabel}`}
                </span>
              </div>
            </div>

            {/* 3 Cascading Filter Dropdowns + Generate actions */}
            <div
              className={
                isDesktopLayout
                  ? 'grid grid-cols-1 lg:grid-cols-12 gap-2.5 items-center'
                  : 'space-y-2'
              }
            >
              <select
                aria-label="Filter Invoices by House"
                value={selectedPropertyId}
                onChange={(e) => {
                  onChangeSelectedPropertyId(e.target.value);
                  setFloorFilter('ALL');
                  setUnitFilter('ALL');
                }}
                className={`w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[38px] ${
                  isDesktopLayout ? 'lg:col-span-3' : ''
                }`}
              >
                <option value="ALL">All Houses ({properties.length})</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>

              <div
                className={`grid grid-cols-2 gap-2 ${
                  isDesktopLayout ? 'lg:col-span-4' : ''
                }`}
              >
                <select
                  aria-label="Filter Invoices by Floor"
                  value={floorFilter}
                  onChange={(e) => {
                    setFloorFilter(e.target.value);
                    setUnitFilter('ALL');
                  }}
                  className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[38px]"
                >
                  <option value="ALL">All Floors</option>
                  {availableFloors.map((fl) => (
                    <option key={fl} value={fl}>
                      {fl}
                    </option>
                  ))}
                </select>

                <select
                  aria-label="Filter Invoices by Unit"
                  value={unitFilter}
                  onChange={(e) => setUnitFilter(e.target.value)}
                  className="w-full min-w-0 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[38px]"
                >
                  <option value="ALL">All Units ({floorScopedUnits.length})</option>
                  {floorScopedUnits.map((u) => {
                    const disp = getUnitDisplayName(u, tenants);
                    const orig = getUnitOriginalName(u);
                    return (
                      <option key={u.unit_id} value={u.unit_id}>
                        {disp}
                        {u.status === 'OCCUPIED' && orig && orig !== disp
                          ? ` (${orig} · Occ)`
                          : u.status === 'OCCUPIED'
                            ? ' (Occ)'
                            : ' (Vac)'}
                      </option>
                    );
                  })}
                </select>
              </div>

              {!isReadOnly && (
                <div
                  className={`flex flex-wrap items-center gap-2 ${
                    isDesktopLayout ? 'lg:col-span-5' : ''
                  }`}
                >
                  <button
                    type="button"
                    onClick={() => void handleGenerateSingle()}
                    disabled={occupiedUnits.length === 0 || isGenerating || isSyncingInvoices}
                    className="flex-1 min-w-[130px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-3 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-50 cursor-pointer min-h-[38px] whitespace-nowrap"
                  >
                    <Plus className="w-3.5 h-3.5 shrink-0" />
                    <span className="truncate">
                      {isGenerating
                        ? 'Saving...'
                        : unitFilter !== 'ALL'
                          ? `Generate (${
                              getUnitDisplayName(
                                units.find((u) => u.unit_id === unitFilter),
                                tenants
                              ) || 'Unit'
                            })`
                          : 'Generate Unit Bill'}
                    </span>
                  </button>

                  <button
                    type="button"
                    onClick={() => void handleGenerateAllMissing()}
                    disabled={occupiedUnits.length === 0 || isGenerating || isSyncingInvoices}
                    className="flex-1 min-w-[140px] inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer min-h-[38px] whitespace-nowrap"
                  >
                    <span className="truncate">
                      {isGenerating ? 'Generating...' : 'Generate All Missing'}
                    </span>
                  </button>

                  {onSyncUnpaidInvoices && (
                    <button
                      type="button"
                      disabled={isSyncingInvoices || isGenerating}
                      onClick={async () => {
                        setGenWarning(null);
                        setGenSuccess(null);
                        setIsSyncingInvoices(true);
                        try {
                          const synced = await onSyncUnpaidInvoices(
                            billingMonth,
                            selectedPropertyId
                          );
                          if (typeof synced === 'number') {
                            setGenSuccess(
                              synced > 0
                                ? `Regenerated & synced ${synced} unpaid invoice(s) with latest Water, EB, and Motor amounts.`
                                : `All unpaid invoices for ${formatBillingMonthLabel(
                                    billingMonth
                                  )} are already in sync.`
                            );
                          }
                        } finally {
                          setIsSyncingInvoices(false);
                        }
                      }}
                      title="Recalculate unpaid invoices from latest utility readings and maintenance bills"
                      className="flex-1 sm:flex-none inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#3E8E41] hover:bg-emerald-100 disabled:opacity-50 cursor-pointer min-h-[38px] whitespace-nowrap"
                    >
                      <RefreshCw
                        className={`w-3.5 h-3.5 shrink-0 ${
                          isSyncingInvoices ? 'animate-spin' : ''
                        }`}
                      />
                      <span>
                        {isSyncingInvoices ? 'Syncing...' : 'Regenerate / Sync Invoices'}
                      </span>
                    </button>
                  )}
                </div>
              )}
            </div>

            {genWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 px-3 py-2.5 text-[11px] font-semibold text-amber-900">
                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                <span>{safeUiText(genWarning)}</span>
              </div>
            )}

            {genSuccess && (
              <div className="flex items-start gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2.5 text-[11px] font-semibold text-[#3E8E41]">
                <CheckCircle2 className="w-4 h-4 text-[#489E44] shrink-0 mt-0.5" />
                <span>{safeUiText(genSuccess)}</span>
              </div>
            )}
          </section>

          {/* Payment Status Filter Strip */}
          <div className="flex items-center gap-1.5 overflow-x-auto pb-1">
            {(['ALL', ...ALL_STATUSES] as const).map((st) => (
              <button
                key={st}
                type="button"
                onClick={() => setStatusFilter(st)}
                className={`px-3 py-1.5 text-[11px] font-bold rounded-xl border cursor-pointer whitespace-nowrap shrink-0 transition-colors ${
                  statusFilter === st
                    ? 'bg-[#489E44] text-white border-[#489E44]'
                    : 'bg-gray-50 text-gray-600 border-gray-200 hover:bg-gray-100'
                }`}
              >
                {st}
              </button>
            ))}
          </div>

          {/* View Mode Switcher (Card vs. Table) + Export PDF Action */}
          <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-gray-100 bg-gray-50/80 px-3 py-2">
            <div className="text-xs font-bold text-[#0f172a]">
              {filteredInvoices.length} Invoice{filteredInvoices.length === 1 ? '' : 's'}
            </div>

            <div className="flex items-center gap-2">
              <div
                className="inline-flex rounded-xl bg-gray-200/80 p-0.5"
                role="group"
                aria-label="Invoice display view"
              >
                <button
                  type="button"
                  onClick={() => handleChangeViewMode('card')}
                  aria-pressed={activeDisplayMode === 'card'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    activeDisplayMode === 'card'
                      ? 'bg-white text-[#3E8E41] shadow-2xs'
                      : 'text-gray-600 hover:text-[#0f172a]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Card</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeViewMode('table')}
                  aria-pressed={activeDisplayMode === 'table'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    activeDisplayMode === 'table'
                      ? 'bg-white text-[#3E8E41] shadow-2xs'
                      : 'text-gray-600 hover:text-[#0f172a]'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>Table</span>
                </button>
              </div>

              <button
                type="button"
                disabled={filteredInvoices.length === 0}
                onClick={() => {
                  const selectedHouseName =
                    selectedPropertyId === 'ALL'
                      ? 'All Houses'
                      : properties.find((p) => p.property_id === selectedPropertyId)
                          ?.property_name || selectedPropertyId;
                  const summaryParts = [
                    `Month: ${formatBillingMonthLabel(billingMonth)}`,
                    `House: ${selectedHouseName}`,
                    floorFilter !== 'ALL' ? `Floor: ${floorFilter}` : null,
                    unitFilter !== 'ALL'
                      ? `Unit: ${
                          getUnitDisplayName(
                            units.find((u) => u.unit_id === unitFilter),
                            tenants
                          ) || unitFilter
                        }`
                      : null,
                    statusFilter !== 'ALL' ? `Status: ${statusFilter}` : null,
                  ].filter(Boolean);

                  exportInvoicesSummaryPdf({
                    invoices: filteredInvoices,
                    units,
                    properties,
                    isAllHouses: selectedPropertyId === 'ALL',
                    filterSummary: summaryParts.join('  |  '),
                    fileName: formatInvoiceExportFileName(billingMonth),
                  });
                }}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer min-h-[34px]"
              >
                <FileDown className="w-3.5 h-3.5 text-emerald-300" />
                <span>Export PDF</span>
              </button>
            </div>
          </div>

          {/* Invoice List: Card View or Sortable Tabular View */}
          {filteredInvoices.length === 0 ? (
            <div className="rounded-2xl border border-gray-100 bg-gray-50 p-8 text-center text-xs text-gray-500">
              No invoices found for the selected House, Floor/Unit, Month, and Payment Status.
            </div>
          ) : activeDisplayMode === 'table' ? (
            <div className="rounded-2xl border border-gray-200 bg-white shadow-xs overflow-hidden">
              <div className="max-h-[75vh] overflow-auto">
                <table
                  className={`w-full border-separate border-spacing-0 text-left text-xs ${
                    isDesktopLayout ? 'min-w-[1180px] md:min-w-[1540px]' : 'min-w-[1180px]'
                  }`}
                >
                  <thead>
                    <tr className="bg-[#3E8E41] text-white text-[11px] font-bold">
                      {/* Compact Combined Sticky Column (Mobile View or < md) */}
                      <th
                        className={`sticky top-0 left-0 z-40 bg-[#3E8E41] w-[140px] min-w-[140px] max-w-[140px] py-2.5 px-2.5 whitespace-nowrap border-r border-emerald-700/60 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.12)] text-left ${
                          isDesktopLayout ? 'md:hidden' : ''
                        }`}
                      >
                        <button
                          type="button"
                          onClick={() => handleToggleSort('tenant')}
                          className="inline-flex items-center gap-1 hover:text-emerald-100 cursor-pointer"
                        >
                          <span>Tenant / Unit</span>
                          {sortKey === 'tenant' ? (
                            sortDir === 'asc' ? (
                              <ArrowUp className="w-3 h-3 shrink-0 text-[#FACC15]" />
                            ) : (
                              <ArrowDown className="w-3 h-3 shrink-0 text-[#FACC15]" />
                            )
                          ) : (
                            <ArrowUpDown className="w-3 h-3 shrink-0 text-white/60" />
                          )}
                        </button>
                      </th>

                      {(
                        [
                          { key: 'tenant', label: 'Tenant', align: 'left' },
                          { key: 'unit', label: 'House & Unit', align: 'left' },
                          { key: 'rent', label: 'Rent', align: 'right' },
                          { key: 'water', label: 'Water', align: 'right' },
                          { key: 'cleaning', label: 'Maintenance', align: 'right' },
                          { key: 'motor', label: 'Motor', align: 'right' },
                          { key: 'others', label: 'Others', align: 'right' },
                          { key: 'lastBalance', label: 'Last Month Balance', align: 'right' },
                          { key: 'total', label: 'Total Amount', align: 'right' },
                          { key: 'paidAmount', label: 'Paid Amount', align: 'right' },
                          { key: 'pendingBalance', label: 'Pending Balance', align: 'right' },
                          { key: 'status', label: 'Paid Date / Status', align: 'left' },
                          { key: 'eb', label: 'KEB (BESCOM) Bill', align: 'right' },
                        ] as Array<{ key: InvoiceSortKey; label: string; align: 'left' | 'right' }>
                      ).map((col) => {
                        if (!isDesktopLayout && (col.key === 'tenant' || col.key === 'unit')) {
                          return null;
                        }
                        const isActiveSort = sortKey === col.key;
                        const SortIcon = isActiveSort
                          ? sortDir === 'asc'
                            ? ArrowUp
                            : ArrowDown
                          : ArrowUpDown;
                        const stickyHeaderClasses =
                          col.key === 'tenant'
                            ? 'hidden md:table-cell sticky top-0 left-0 z-40 bg-[#3E8E41] w-[210px] min-w-[210px] max-w-[210px]'
                            : col.key === 'unit'
                              ? 'hidden md:table-cell sticky top-0 left-[210px] z-40 bg-[#3E8E41] w-[220px] min-w-[220px] max-w-[220px] border-r border-emerald-700/60 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.12)]'
                              : 'sticky top-0 z-20 bg-[#3E8E41]';
                        return (
                          <th
                            key={col.key}
                            className={`py-2.5 px-3 whitespace-nowrap ${stickyHeaderClasses} ${
                              col.align === 'right' ? 'text-right' : 'text-left'
                            }`}
                          >
                            <button
                              type="button"
                              onClick={() => handleToggleSort(col.key)}
                              className={`inline-flex items-center gap-1 hover:text-emerald-100 cursor-pointer ${
                                col.align === 'right' ? 'flex-row-reverse' : ''
                              }`}
                            >
                              <span>{col.label}</span>
                              <SortIcon
                                className={`w-3 h-3 shrink-0 ${
                                  isActiveSort ? 'text-[#FACC15]' : 'text-white/60'
                                }`}
                              />
                            </button>
                          </th>
                        );
                      })}
                      <th className="sticky top-0 z-20 py-2.5 px-3 text-right whitespace-nowrap bg-[#3E8E41]">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="[&_td]:border-b [&_td]:border-gray-100">
                    {filteredInvoices.map((inv) => {
                      const b = getInvoiceBreakdown(inv);
                      const inlineDraft = getInlineEbDraft(inv);
                      const savedEbMode = b.ebCollectionMode;
                      const savedEbDate =
                        savedEbMode === 'Paid' && inv.eb_paid_date
                          ? String(inv.eb_paid_date).slice(0, 10)
                          : '';
                      const isEbDirty =
                        inlineDraft.mode !== savedEbMode ||
                        inlineDraft.paidDate !== savedEbDate;

                      return (
                        <tr
                          key={inv.id}
                          className="group hover:bg-slate-50 transition-colors align-middle"
                        >
                          {/* Compact Combined Sticky Cell (Mobile View or < md) */}
                          <td
                            className={`sticky left-0 z-20 bg-white group-hover:bg-slate-50 transition-colors w-[140px] min-w-[140px] max-w-[140px] py-2.5 px-2.5 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] ${
                              isDesktopLayout ? 'md:hidden' : ''
                            }`}
                          >
                            <div className="min-w-0">
                              <div className="font-bold text-[#0f172a] truncate">
                                {inv.tenant_name || inv.unit_name}
                              </div>
                              <div className="text-[10px] text-slate-600 font-medium truncate">
                                {inv.property_name} · {inv.floor} / {inv.unit_name}
                              </div>
                              <div className="text-[10px] text-slate-400 font-mono truncate">
                                {formatBillingMonthLabel(inv.billing_month)}
                              </div>
                            </div>
                          </td>

                          {/* Desktop Separate Sticky Cells (md: and up) */}
                          {isDesktopLayout && (
                            <>
                              <td className="hidden md:table-cell sticky left-0 z-20 bg-white group-hover:bg-slate-50 transition-colors w-[210px] min-w-[210px] max-w-[210px] py-2.5 px-3">
                                <div className="min-w-0">
                                  <div className="font-bold text-[#0f172a] truncate">
                                    {inv.tenant_name || inv.unit_name}
                                  </div>
                                  <div className="text-[10px] text-slate-500 font-mono truncate">
                                    {formatBillingMonthLabel(inv.billing_month)} · {inv.lease_type}
                                  </div>
                                  {inv.whatsapp_phone && (
                                    <div className="text-[10px] text-slate-400 font-mono truncate">
                                      {inv.whatsapp_phone}
                                    </div>
                                  )}
                                </div>
                              </td>
                              <td className="hidden md:table-cell sticky left-[210px] z-20 bg-white group-hover:bg-slate-50 transition-colors w-[220px] min-w-[220px] max-w-[220px] py-2.5 px-3 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">
                                <div className="min-w-0">
                                  <div className="font-semibold text-[#3E8E41] truncate">
                                    {inv.property_name}
                                  </div>
                                  <div className="text-[11px] font-bold text-[#0f172a] truncate">
                                    {inv.unit_name} ({inv.floor})
                                  </div>
                                </div>
                              </td>
                            </>
                          )}
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0f172a]">
                            {formatINR(b.rent)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0f172a]">
                            {formatINR(b.water)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0f172a]">
                            {formatINR(b.cleaning)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0f172a]">
                            {formatINR(b.motor)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#0f172a]">
                            {formatINR(b.others)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-purple-700 font-semibold">
                            {formatINR(b.lastMonthBalance)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-extrabold text-[#3E8E41]">
                            {formatINR(b.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-semibold text-[#0f172a]">
                            {formatINR(b.paidAmount)}
                          </td>
                          <td
                            className={`py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-bold ${
                              b.pendingBalance > 0 ? 'text-rose-700' : 'text-gray-400'
                            }`}
                          >
                            {formatINR(b.pendingBalance)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center gap-1 rounded-lg border px-2 py-0.5 text-[10px] font-bold ${getStatusBadgeClasses(
                                inv.payment_status
                              )}`}
                            >
                              {inv.is_locked ? (
                                <Lock className="w-2.5 h-2.5" />
                              ) : (
                                <Clock className="w-2.5 h-2.5" />
                              )}
                              <span>{inv.payment_status}</span>
                            </span>
                            {b.paymentHistory.length > 0 ? (
                              <div className="mt-1 space-y-0.5">
                                {b.paymentHistory.map((p) => (
                                  <div
                                    key={p.id}
                                    className="text-[10px] font-mono text-gray-600"
                                  >
                                    {formatPaymentHistoryLine(p)}
                                  </div>
                                ))}
                              </div>
                            ) : (
                              <div className="mt-1 text-[10px] font-mono text-gray-500">
                                {b.paidDateLabel
                                  ? `Paid: ${b.paidDateLabel}${b.latestPaymentMode ? ` (${b.latestPaymentMode})` : ''}`
                                  : `Due: ${b.dueDateLabel}`}
                              </div>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                              {formatINR(b.eb)}
                            </div>
                            {!isReadOnly ? (
                              <div className="mt-1 flex flex-col items-end gap-1">
                                <div className="inline-flex rounded-lg border border-gray-200 bg-gray-100 p-0.5">
                                  {(['Unpaid', 'Paid'] as const).map((mode) => (
                                    <button
                                      key={mode}
                                      type="button"
                                      onClick={() => handleChangeInlineEbMode(inv, mode)}
                                      className={`px-2 py-0.5 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                                        inlineDraft.mode === mode
                                          ? mode === 'Paid'
                                            ? 'bg-[#489E44] text-white'
                                            : 'bg-amber-500 text-white'
                                          : 'text-gray-600 hover:text-[#0f172a]'
                                      }`}
                                    >
                                      {mode}
                                    </button>
                                  ))}
                                </div>
                                {inlineDraft.mode === 'Paid' && (
                                  <div className="inline-flex items-center gap-1">
                                    <input
                                      type="date"
                                      aria-label={`KEB Paid Date for ${inv.tenant_name || inv.unit_name}`}
                                      value={inlineDraft.paidDate}
                                      onChange={(e) =>
                                        handleChangeInlineEbDate(inv, e.target.value)
                                      }
                                      className="rounded-md border border-gray-200 bg-white px-1.5 py-0.5 text-[10px] font-mono text-[#0f172a]"
                                    />
                                    <button
                                      type="button"
                                      disabled={savingInlineEbId === inv.id}
                                      onClick={() => void handleSaveInlineEb(inv)}
                                      className="inline-flex items-center gap-1 rounded-md bg-[#0f172a] px-2 py-1 text-[10px] font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                                    >
                                      <Check className="w-2.5 h-2.5" />
                                      <span>
                                        {savingInlineEbId === inv.id ? '...' : 'Save'}
                                      </span>
                                    </button>
                                  </div>
                                )}
                                {inlineDraft.mode === 'Unpaid' && isEbDirty && (
                                  <button
                                    type="button"
                                    disabled={savingInlineEbId === inv.id}
                                    onClick={() => void handleSaveInlineEb(inv)}
                                    className="inline-flex items-center gap-1 rounded-md bg-[#0f172a] px-2 py-0.5 text-[10px] font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                                  >
                                    <Check className="w-2.5 h-2.5" />
                                    <span>
                                      {savingInlineEbId === inv.id ? '...' : 'Save'}
                                    </span>
                                  </button>
                                )}
                              </div>
                            ) : (
                              <>
                                <span
                                  className={`mt-0.5 inline-block rounded border px-1.5 py-0.5 text-[10px] font-bold ${
                                    b.ebCollectionMode === 'Paid'
                                      ? 'border-emerald-200 bg-emerald-50 text-[#3E8E41]'
                                      : 'border-amber-200 bg-amber-50 text-amber-800'
                                  }`}
                                >
                                  {b.ebCollectionMode}
                                </span>
                                {b.ebPaidDateLabel && (
                                  <div className="mt-0.5 text-[10px] font-mono text-gray-500">
                                    {b.ebPaidDateLabel}
                                  </div>
                                )}
                              </>
                            )}
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            <div className="inline-flex items-center justify-end gap-1.5">
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  disabled={inv.is_locked}
                                  onClick={() => openEditStatusModal(inv)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-gray-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer"
                                >
                                  {inv.is_locked ? (
                                    <Lock className="w-3 h-3 text-gray-400" />
                                  ) : (
                                    <Pencil className="w-3 h-3 text-[#489E44]" />
                                  )}
                                  <span>{inv.is_locked ? 'Locked' : 'Update Status'}</span>
                                </button>
                              )}
                              <button
                                type="button"
                                onClick={() => setViewingInvoiceId(inv.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                                title="View Invoice"
                              >
                                <Eye className="w-3 h-3 text-[#489E44]" />
                                <span>View</span>
                              </button>
                              <button
                                type="button"
                                onClick={() => triggerPrint(inv.id)}
                                className="inline-flex items-center gap-1 rounded-lg border border-gray-200 bg-white px-2 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                                title="Print Invoice"
                              >
                                <Printer className="w-3 h-3 text-gray-600" />
                                <span>Print</span>
                              </button>
                              <button
                                type="button"
                                disabled={isGeneratingImage}
                                onClick={() => void handleShareInvoicePng(inv)}
                                className="inline-flex items-center gap-1 rounded-lg bg-[#489E44] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer"
                                title="WhatsApp Invoice"
                              >
                                <Share2 className="w-3 h-3" />
                                <span>WhatsApp Invoice</span>
                              </button>
                              {!isReadOnly && b.pendingBalance > 0 && (
                                <a
                                  href={buildWhatsAppInvoiceShareUrl(inv, effectiveSignature)}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className={`inline-flex items-center gap-1 rounded-lg border px-2.5 py-1.5 text-[11px] font-bold transition-colors ${
                                    cycleSchedule.isReminderActive
                                      ? 'border-emerald-300 bg-emerald-50 text-[#0F763E] hover:bg-emerald-100'
                                      : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                                  }`}
                                  title={`Send WhatsApp Payment Reminder (Due ${b.dueDateLabel})`}
                                >
                                  <MessageCircle className="w-3 h-3" />
                                  <span>Remind</span>
                                </a>
                              )}
                            </div>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const totals = filteredInvoices.reduce(
                        (acc, inv) => {
                          const b = getInvoiceBreakdown(inv);
                          acc.rent += b.rent;
                          acc.water += b.water;
                          acc.cleaning += b.cleaning;
                          acc.motor += b.motor;
                          acc.others += b.others;
                          acc.lastMonthBalance += b.lastMonthBalance;
                          acc.totalAmount += b.totalAmount;
                          acc.paidAmount += b.paidAmount;
                          acc.pendingBalance += b.pendingBalance;
                          acc.eb += b.eb;
                          return acc;
                        },
                        {
                          rent: 0,
                          water: 0,
                          cleaning: 0,
                          motor: 0,
                          others: 0,
                          lastMonthBalance: 0,
                          totalAmount: 0,
                          paidAmount: 0,
                          pendingBalance: 0,
                          eb: 0,
                        }
                      );
                      return (
                        <tr className="bg-emerald-50 font-extrabold text-[#0f172a] [&_td]:border-t-2 [&_td]:border-[#3E8E41]/30">
                          <td
                            className={`sticky left-0 z-20 bg-emerald-50 w-[140px] min-w-[140px] max-w-[140px] py-2.5 px-2.5 whitespace-nowrap border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] truncate ${
                              isDesktopLayout ? 'md:hidden' : ''
                            }`}
                          >
                            TOTAL ({filteredInvoices.length})
                          </td>
                          {isDesktopLayout && (
                            <>
                              <td className="hidden md:table-cell sticky left-0 z-20 bg-emerald-50 w-[210px] min-w-[210px] max-w-[210px] py-2.5 px-3 whitespace-nowrap">
                                TOTAL ({filteredInvoices.length})
                              </td>
                              <td className="hidden md:table-cell sticky left-[210px] z-20 bg-emerald-50 w-[220px] min-w-[220px] max-w-[220px] py-2.5 px-3 whitespace-nowrap border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">
                                {billingMonth ? formatBillingMonthLabel(billingMonth) : 'All Units'}
                              </td>
                            </>
                          )}
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.rent)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.water)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.cleaning)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.motor)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.others)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-purple-700">
                            {formatINR(totals.lastMonthBalance)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-[#3E8E41]">
                            {formatINR(totals.totalAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.paidAmount)}
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-700">
                            {formatINR(totals.pendingBalance)}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap" />
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                            {formatINR(totals.eb)}
                          </td>
                          <td className="py-2.5 px-3" />
                        </tr>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            </div>
          ) : (
            <div className={isDesktopLayout ? 'grid grid-cols-1 md:grid-cols-2 gap-4' : 'space-y-3'}>
              {filteredInvoices.map((inv) => {
                const b = getInvoiceBreakdown(inv);
                const inlineDraft = getInlineEbDraft(inv);
                const savedEbMode = b.ebCollectionMode;
                const savedEbDate =
                  savedEbMode === 'Paid' && inv.eb_paid_date
                    ? String(inv.eb_paid_date).slice(0, 10)
                    : '';
                const isEbDirty =
                  inlineDraft.mode !== savedEbMode ||
                  inlineDraft.paidDate !== savedEbDate;

                return (
                  <article
                    key={inv.id}
                    className="rounded-2xl border border-gray-100 bg-white p-4 shadow-xs space-y-3"
                  >
                    <div className="flex items-start justify-between gap-2">
                      <div className="min-w-0">
                        <div className="text-[11px] font-bold text-[#3E8E41] truncate">
                          {inv.property_name}
                        </div>
                        <div className="font-bold text-sm text-[#0f172a]">
                          {inv.unit_name} ({inv.unit_type} · {inv.floor})
                        </div>
                        <div className="text-xs text-gray-500 truncate">
                          {inv.tenant_name &&
                          inv.tenant_name.trim().toLowerCase() !==
                            inv.unit_name.trim().toLowerCase()
                            ? `${inv.tenant_name} · `
                            : ''}
                          {inv.lease_type} · {formatBillingMonthLabel(inv.billing_month)}
                        </div>
                      </div>

                      <span
                        className={`inline-flex items-center gap-1 rounded-lg border px-2 py-1 text-[10px] font-bold whitespace-nowrap shrink-0 ${getStatusBadgeClasses(
                          inv.payment_status
                        )}`}
                      >
                        {inv.is_locked ? (
                          <Lock className="w-3 h-3" />
                        ) : (
                          <Clock className="w-3 h-3" />
                        )}
                        <span>{inv.payment_status}</span>
                      </span>
                    </div>

                    {b.lastMonthBalance > 0 && (
                      <div className="inline-flex items-center rounded-lg bg-purple-50 px-2.5 py-1 text-[11px] font-bold text-purple-700 font-mono tabular-nums">
                        + Last Month Balance: {formatINR(b.lastMonthBalance)}
                      </div>
                    )}

                    <div className="grid grid-cols-2 gap-2 rounded-xl border border-gray-100 bg-gray-50/80 p-3 text-xs">
                      <div>
                        <div className="text-[10px] text-gray-500">Rent</div>
                        <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                          {formatINR(b.rent)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-gray-500">Maintenance</div>
                        <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                          {formatINR(b.cleaning)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-gray-500">Motor</div>
                        <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                          {formatINR(b.motor)}
                        </div>
                      </div>
                      <div>
                        <div className="text-[10px] text-gray-500">Others</div>
                        <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                          {formatINR(b.others)}
                        </div>
                      </div>
                      <div className="col-span-2">
                        <div className="text-[10px] text-gray-500">
                          Water ({inv.water_net_units.toLocaleString('en-IN')} L)
                        </div>
                        <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                          {formatINR(b.water)}
                        </div>
                      </div>
                      <div className="col-span-2 pt-2 border-t border-gray-200 space-y-2">
                        <div className="flex items-center justify-between gap-2">
                          <div>
                            <div className="text-[10px] text-gray-500">KEB (BESCOM) Bill</div>
                            <div className="font-mono tabular-nums font-semibold text-[#0f172a]">
                              {formatINR(b.eb)}
                            </div>
                          </div>
                          {!isReadOnly ? (
                            <div className="inline-flex rounded-lg border border-gray-200 bg-white p-0.5">
                              {(['Unpaid', 'Paid'] as const).map((mode) => (
                                <button
                                  key={mode}
                                  type="button"
                                  onClick={() => handleChangeInlineEbMode(inv, mode)}
                                  className={`px-2.5 py-1 rounded-md text-[10px] font-bold cursor-pointer transition-colors ${
                                    inlineDraft.mode === mode
                                      ? mode === 'Paid'
                                        ? 'bg-[#489E44] text-white'
                                        : 'bg-amber-500 text-white'
                                      : 'text-gray-600 hover:text-[#0f172a]'
                                  }`}
                                >
                                  {mode}
                                </button>
                              ))}
                            </div>
                          ) : (
                            <div className="text-right">
                              <span
                                className={`inline-flex items-center rounded-lg border px-2 py-1 text-[10px] font-bold ${
                                  b.ebCollectionMode === 'Paid'
                                    ? 'border-emerald-200 bg-emerald-50 text-[#3E8E41]'
                                    : 'border-amber-200 bg-amber-50 text-amber-800'
                                }`}
                              >
                                EB: {b.ebCollectionMode}
                              </span>
                              {b.ebPaidDateLabel && (
                                <div className="mt-0.5 text-[10px] font-mono text-gray-500">
                                  EB Paid: {b.ebPaidDateLabel}
                                </div>
                              )}
                            </div>
                          )}
                        </div>

                        {!isReadOnly && inlineDraft.mode === 'Paid' && (
                          <div className="flex items-center gap-2">
                            <input
                              type="date"
                              aria-label={`KEB Paid Date for ${inv.tenant_name || inv.unit_name}`}
                              value={inlineDraft.paidDate}
                              onChange={(e) =>
                                handleChangeInlineEbDate(inv, e.target.value)
                              }
                              className="flex-1 min-w-0 rounded-lg border border-gray-200 bg-white px-2.5 py-1.5 text-[11px] font-mono text-[#0f172a]"
                            />
                            <button
                              type="button"
                              disabled={savingInlineEbId === inv.id}
                              onClick={() => void handleSaveInlineEb(inv)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0f172a] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer shrink-0"
                            >
                              <Check className="w-3 h-3" />
                              <span>
                                {savingInlineEbId === inv.id ? 'Saving...' : 'Save'}
                              </span>
                            </button>
                          </div>
                        )}
                        {!isReadOnly && inlineDraft.mode === 'Unpaid' && isEbDirty && (
                          <div className="flex justify-end">
                            <button
                              type="button"
                              disabled={savingInlineEbId === inv.id}
                              onClick={() => void handleSaveInlineEb(inv)}
                              className="inline-flex items-center gap-1 rounded-lg bg-[#0f172a] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer"
                            >
                              <Check className="w-3 h-3" />
                              <span>
                                {savingInlineEbId === inv.id ? 'Saving...' : 'Save'}
                              </span>
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    <div className="flex items-center justify-between gap-2 rounded-xl bg-gradient-to-r from-[#3E8E41] to-[#489E44] px-3.5 py-2.5 text-white">
                      <div>
                        <div className="text-[10px] text-emerald-100">
                          Total Amount
                        </div>
                        <div className="text-base font-extrabold font-mono tabular-nums">
                          {formatINR(b.totalAmount)}
                        </div>
                      </div>
                      <div className="text-right font-mono tabular-nums text-[11px]">
                        <div className="text-emerald-100 font-semibold">
                          Paid: {formatINR(b.paidAmount)}
                        </div>
                        <div
                          className={`font-extrabold ${
                            b.pendingBalance > 0 ? 'text-[#FACC15]' : 'text-emerald-100'
                          }`}
                        >
                          Pending: {formatINR(b.pendingBalance)}
                        </div>
                      </div>
                    </div>

                    {b.paymentHistory.length > 0 ? (
                      <div className="rounded-xl border border-gray-100 bg-gray-50 px-3 py-2 space-y-1 text-[11px]">
                        <div className="font-bold text-slate-700">Payment History</div>
                        {b.paymentHistory.map((p) => (
                          <div
                            key={p.id}
                            className="flex items-center justify-between gap-2 font-mono text-slate-600"
                          >
                            <span>
                              {formatShortPaymentDate(p.paid_date)} ({p.payment_mode})
                            </span>
                            <span className="font-bold text-[#0f172a]">
                              {formatINR(p.amount_paid)}
                            </span>
                          </div>
                        ))}
                      </div>
                    ) : b.pendingBalance > 0 ? (
                      <div className="text-[11px] font-medium text-slate-500 px-1">
                        Due: {b.dueDateLabel}
                      </div>
                    ) : null}

                    <div className="grid grid-cols-2 gap-2.5">
                      {!isReadOnly && (
                        <button
                          type="button"
                          disabled={inv.is_locked}
                          onClick={() => openEditStatusModal(inv)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer min-h-[38px] whitespace-nowrap"
                        >
                          {inv.is_locked ? (
                            <Lock className="w-3.5 h-3.5 text-gray-400 shrink-0" />
                          ) : (
                            <Pencil className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                          )}
                          <span>{inv.is_locked ? 'Locked' : 'Update Status'}</span>
                        </button>
                      )}

                      <button
                        type="button"
                        onClick={() => setViewingInvoiceId(inv.id)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[38px] whitespace-nowrap"
                      >
                        <Eye className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                        <span>View</span>
                      </button>

                      <button
                        type="button"
                        onClick={() => triggerPrint(inv.id)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[38px] whitespace-nowrap"
                      >
                        <Printer className="w-3.5 h-3.5 text-gray-600 shrink-0" />
                        <span>Print</span>
                      </button>

                      <button
                        type="button"
                        disabled={isGeneratingImage}
                        onClick={() => void handleShareInvoicePng(inv)}
                        className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-2.5 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer min-h-[38px] whitespace-nowrap"
                      >
                        <Share2 className="w-3.5 h-3.5 shrink-0" />
                        <span>WhatsApp Invoice</span>
                      </button>

                      {!isReadOnly && b.pendingBalance > 0 && (
                        <a
                          href={buildWhatsAppInvoiceShareUrl(inv, effectiveSignature)}
                          target="_blank"
                          rel="noopener noreferrer"
                          className={`col-span-2 inline-flex items-center justify-center gap-1.5 rounded-xl border px-2.5 py-2 text-xs font-bold min-h-[38px] whitespace-nowrap transition-colors ${
                            cycleSchedule.isReminderActive
                              ? 'border-emerald-300 bg-emerald-50 text-[#0F763E] hover:bg-emerald-100'
                              : 'border-slate-200 bg-white text-slate-600 hover:bg-slate-50'
                          }`}
                        >
                          <MessageCircle className="w-3.5 h-3.5 shrink-0" />
                          <span>
                            {cycleSchedule.isReminderActive
                              ? `Send Payment Reminder (Due ${b.dueDateLabel})`
                              : `Payment Reminder (Active from ${cycleSchedule.reminderStartLabel})`}
                          </span>
                        </a>
                      )}
                    </div>
                  </article>
                );
              })}
            </div>
          )}
        </div>
      </div>

      {/* Edit / Update Status & EB Collection Mode Modal */}
      {editingInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-3 print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <div className="text-xs font-mono text-[#3E8E41] font-semibold">
                  {editingInvoice.id} · {formatBillingMonthLabel(editingInvoice.billing_month)}
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5">
                  Update Status — {editingInvoice.tenant_name}
                </h3>
                <p className="text-xs text-gray-500">
                  {editingInvoice.property_name} ·{' '}
                  {editingInvoice.unit_name &&
                  editingInvoice.unit_name.trim().toLowerCase() !==
                    editingInvoice.tenant_name.trim().toLowerCase()
                    ? `${editingInvoice.unit_name} (${editingInvoice.floor})`
                    : `${editingInvoice.unit_type} (${editingInvoice.floor})`}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setEditingInvoiceId(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close status update modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveStatusUpdate} className="space-y-4">
              {/* Read-Only Invoice Image Breakdown Summary */}
              {editingBreakdown && (
                <div className="rounded-xl border border-gray-200 bg-gray-50/90 p-3 space-y-2">
                  <div className="flex items-center justify-between gap-2">
                    <span className="text-xs font-bold text-[#0f172a]">
                      Invoice Breakdown (Read-Only)
                    </span>
                    <span className="inline-flex items-center gap-1 rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[10px] font-semibold text-gray-500">
                      <Lock className="w-2.5 h-2.5" />
                      <span>Locked</span>
                    </span>
                  </div>

                  {(() => {
                    const waterRefText =
                      editingInvoice.water_reference &&
                      editingInvoice.water_reference.trim() !== ''
                        ? editingInvoice.water_reference.trim()
                        : buildDefaultWaterReference({
                            waterRr1: editingUnit?.water_rr_number,
                            waterRr2: editingUnit?.water_rr_number2,
                            prev1: editingInvoice.water_prev_1,
                            curr1: editingInvoice.water_curr_1,
                            prev2: editingInvoice.water_prev_2,
                            curr2: editingInvoice.water_curr_2,
                          });
                    const unitEbText = editingUnit
                      ? formatUnitEbDisplay(
                          editingUnit.eb_rr_number,
                          editingUnit.eb_account_number
                        )
                      : 'N/A';
                    const kebAccIdText =
                      unitEbText !== 'N/A'
                        ? unitEbText
                        : (editingInvoice.keb_account_id || '').trim();

                    return (
                      <div className="rounded-lg border border-gray-200 bg-white divide-y divide-gray-100 text-xs">
                        <div className="flex items-center justify-between px-2.5 py-1.5">
                          <span className="text-gray-600">Rent</span>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                            {formatINR(editingBreakdown.rent)}
                          </span>
                        </div>
                        <div className="flex items-start justify-between gap-2 px-2.5 py-1.5">
                          <div className="min-w-0">
                            <div className="text-gray-600">Water Bill</div>
                            {waterRefText && (
                              <div className="text-[10px] font-mono text-gray-400 break-all">
                                {waterRefText}
                              </div>
                            )}
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a] shrink-0">
                            {formatINR(editingBreakdown.water)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-2.5 py-1.5">
                          <span className="text-gray-600">Maintenance (Cleaning)</span>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                            {formatINR(editingBreakdown.cleaning)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-2.5 py-1.5">
                          <span className="text-gray-600">Motor Bill</span>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                            {formatINR(editingBreakdown.motor)}
                          </span>
                        </div>
                        <div className="flex items-center justify-between px-2.5 py-1.5">
                          <span className="text-gray-600">Others</span>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                            {formatINR(editingBreakdown.others)}
                          </span>
                        </div>
                        {editingBreakdown.lastMonthBalance > 0 && (
                          <div className="flex items-center justify-between px-2.5 py-1.5 bg-purple-50/70">
                            <span className="text-purple-800 font-semibold">
                              Last Month Balance
                            </span>
                            <span className="font-mono tabular-nums font-bold text-purple-800">
                              {formatINR(editingBreakdown.lastMonthBalance)}
                            </span>
                          </div>
                        )}
                        <div className="flex items-center justify-between px-2.5 py-2 bg-emerald-50/70 font-bold">
                          <span className="text-[#0f172a]">Total Amount</span>
                          <span className="font-mono tabular-nums text-[#3E8E41]">
                            {formatINR(editingBreakdown.totalAmount)}
                          </span>
                        </div>
                        <div className="flex items-start justify-between gap-2 px-2.5 py-1.5">
                          <div className="min-w-0">
                            <div className="text-gray-600">KEB (BESCOM) Bill</div>
                            <div className="text-[10px] font-mono text-gray-400">
                              Acc ID: {kebAccIdText || 'N/A'}
                            </div>
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-[#0f172a] shrink-0">
                            {formatINR(editingBreakdown.eb)}
                          </span>
                        </div>
                      </div>
                    );
                  })()}
                </div>
              )}

              {/* KEB (BESCOM) Status (Independent of Invoice Total) & Paid Date */}
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
                <div className="text-xs font-bold text-[#0f172a]">
                  KEB (BESCOM) Status (Unit EB: {formatINR(editingInvoice.eb_amount)})
                </div>
                <div className="grid grid-cols-2 gap-1.5 p-1 rounded-lg bg-gray-200/80">
                  {(['Unpaid', 'Paid'] as const).map((mode) => (
                    <button
                      key={mode}
                      type="button"
                      onClick={() => {
                        setEditEbCollectionMode(mode);
                        if (mode === 'Unpaid') {
                          setEditEbPaidDate('');
                        } else {
                          setEditEbPaidDate((prev) =>
                            prev.trim() ? prev : new Date().toISOString().slice(0, 10)
                          );
                        }
                      }}
                      className={`py-2 px-2 rounded-md text-xs font-bold cursor-pointer transition-colors ${
                        editEbCollectionMode === mode
                          ? mode === 'Paid'
                            ? 'bg-white text-[#3E8E41] shadow-xs'
                            : 'bg-white text-amber-700 shadow-xs'
                          : 'text-gray-600 hover:text-[#0f172a]'
                      }`}
                    >
                      {mode}
                    </button>
                  ))}
                </div>

                {editEbCollectionMode === 'Paid' && (
                  <div className="pt-1">
                    <label
                      htmlFor="eb-paid-date-input"
                      className="block text-[11px] font-semibold text-gray-700 mb-1"
                    >
                      KEB Paid Date
                    </label>
                    <input
                      id="eb-paid-date-input"
                      type="date"
                      value={editEbPaidDate}
                      onChange={(e) => setEditEbPaidDate(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-mono text-[#0f172a] min-h-[40px]"
                    />
                  </div>
                )}
              </div>

              {/* Existing Chronological Payment History (Append-Only) */}
              {editingBreakdown && editingBreakdown.paymentHistory.length > 0 && (
                <div className="rounded-xl border border-emerald-200 bg-emerald-50/50 p-3 space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-[#0f172a]">
                    <span>Recorded Payment History</span>
                    <span className="font-mono text-[#3E8E41]">
                      Paid: {formatINR(editExistingPaid)}
                    </span>
                  </div>
                  <div className="divide-y divide-emerald-100 rounded-lg border border-emerald-200/80 bg-white text-[11px]">
                    {editingBreakdown.paymentHistory.map((p) => (
                      <div
                        key={p.id}
                        className="flex items-center justify-between gap-2 px-2.5 py-1.5"
                      >
                        <div className="min-w-0">
                          <div className="font-semibold text-[#0f172a]">
                            {formatShortPaymentDate(p.paid_date)} · {p.payment_mode}
                          </div>
                          {p.notes && (
                            <div className="text-[10px] text-gray-500 truncate">
                              {p.notes}
                            </div>
                          )}
                        </div>
                        <span className="font-mono font-bold text-[#3E8E41] shrink-0">
                          {formatINR(p.amount_paid)}
                        </span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              {/* 4 Exact Payment Statuses */}
              <div>
                <label className="block text-xs font-bold text-[#0f172a] mb-2">
                  Invoice Payment Status
                </label>
                <div className="grid grid-cols-2 gap-2">
                  {ALL_STATUSES.map((st) => {
                    const isClosedOption = isInvoiceLockedStatus(st);
                    const disableUnpaid = st === 'Unpaid' && editExistingPaid > 0;
                    return (
                      <button
                        key={st}
                        type="button"
                        disabled={disableUnpaid}
                        onClick={() => {
                          setEditStatus(st);
                          if (st === 'Unpaid') {
                            setEditInstallmentAmount('0');
                          } else if (st === 'Paid & Closed') {
                            setEditInstallmentAmount(String(editRemainingBeforeNew));
                          } else if (
                            Number(editInstallmentAmount) === editRemainingBeforeNew &&
                            editingInvoice.payment_status !== 'Paid & Closed'
                          ) {
                            setEditInstallmentAmount('');
                          }
                        }}
                        className={`text-left px-3 py-2.5 rounded-xl border text-xs font-bold transition-colors cursor-pointer disabled:opacity-40 disabled:cursor-not-allowed ${
                          editStatus === st
                            ? 'border-[#489E44] bg-emerald-50 text-[#3E8E41]'
                            : 'border-gray-200 bg-white text-gray-600 hover:bg-gray-50'
                        }`}
                      >
                        <div className="flex items-center justify-between gap-1.5">
                          <span>{st}</span>
                          {isClosedOption && (
                            <Lock className="w-3.5 h-3.5 shrink-0 text-gray-500" />
                          )}
                        </div>
                      </button>
                    );
                  })}
                </div>
              </div>

              {(editStatus === 'Partially Paid' ||
                editStatus === 'Partially Paid & Closed') && (
                <div>
                  <div className="flex items-center justify-between gap-2 mb-1">
                    <label className="block text-xs font-semibold text-gray-700">
                      {editExistingPaid > 0
                        ? 'New Installment Amount (INR) *'
                        : 'Amount Paid by Tenant (INR) *'}
                    </label>
                    <span className="text-[11px] font-mono text-gray-500">
                      Max {formatINR(editRemainingBeforeNew)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={editRemainingBeforeNew}
                    placeholder={`Enter installment up to ${editRemainingBeforeNew}`}
                    value={editInstallmentAmount}
                    onChange={(e) => setEditInstallmentAmount(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[44px]"
                  />
                </div>
              )}

              {editStatus !== 'Unpaid' && (
                <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                  <div>
                    <label
                      htmlFor="invoice-payment-mode-select"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Payment Mode *
                    </label>
                    <select
                      id="invoice-payment-mode-select"
                      required
                      value={editPaymentMode}
                      onChange={(e) =>
                        setEditPaymentMode(normalizePaymentMode(e.target.value))
                      }
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-[#0f172a] min-h-[42px]"
                    >
                      {PAYMENT_MODE_OPTIONS.map((mode) => (
                        <option key={mode} value={mode}>
                          {mode}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label
                      htmlFor="invoice-paid-date-input"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Paid Date *
                    </label>
                    <input
                      id="invoice-paid-date-input"
                      type="date"
                      required
                      value={editPaidDate}
                      onChange={(e) => setEditPaidDate(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                    />
                  </div>

                  <div className="sm:col-span-2">
                    <label
                      htmlFor="invoice-payment-notes-input"
                      className="block text-xs font-semibold text-gray-700 mb-1"
                    >
                      Payment Notes (Optional)
                    </label>
                    <input
                      id="invoice-payment-notes-input"
                      type="text"
                      placeholder="e.g., UTR / GPay ref / part payment note"
                      value={editPaymentNotes}
                      onChange={(e) => setEditPaymentNotes(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3.5 py-2 text-xs text-[#0f172a] min-h-[40px]"
                    />
                  </div>
                </div>
              )}

              {/* Live Totals Summary */}
              {(() => {
                const previewNewInstallment =
                  editStatus === 'Unpaid'
                    ? 0
                    : editStatus === 'Paid & Closed'
                      ? editRemainingBeforeNew
                      : Math.max(0, Math.round(Number(editInstallmentAmount) || 0));
                const previewCumulativePaid =
                  editStatus === 'Unpaid'
                    ? 0
                    : editStatus === 'Paid & Closed'
                      ? editPreviewTotalPayable
                      : Math.min(
                          editPreviewTotalPayable,
                          editExistingPaid + previewNewInstallment
                        );
                const previewBalance =
                  editStatus === 'Paid & Closed'
                    ? 0
                    : Math.max(0, editPreviewTotalPayable - previewCumulativePaid);

                return (
                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 space-y-1.5 text-xs">
                    <div className="flex justify-between">
                      <span className="text-gray-600">Total Payable to Owner</span>
                      <span className="font-mono tabular-nums font-bold text-[#0f172a]">
                        {formatINR(editPreviewTotalPayable)}
                      </span>
                    </div>
                    {editExistingPaid > 0 && (
                      <div className="flex justify-between">
                        <span className="text-gray-600">Previously Paid</span>
                        <span className="font-mono tabular-nums font-semibold text-slate-700">
                          {formatINR(editExistingPaid)}
                        </span>
                      </div>
                    )}
                    {editStatus !== 'Unpaid' && (
                      <div className="flex justify-between">
                        <span className="text-gray-600">
                          This Payment ({editPaymentMode})
                        </span>
                        <span className="font-mono tabular-nums font-semibold text-[#3E8E41]">
                          + {formatINR(previewNewInstallment)}
                        </span>
                      </div>
                    )}
                    <div className="flex justify-between">
                      <span className="text-gray-600">Total Cumulative Paid</span>
                      <span className="font-mono tabular-nums font-bold text-[#3E8E41]">
                        {formatINR(previewCumulativePaid)}
                      </span>
                    </div>
                    <div className="flex justify-between pt-1.5 border-t border-gray-200 font-bold text-sm">
                      <span className="text-[#0f172a]">Remaining Balance Due</span>
                      <span className="font-mono tabular-nums text-[#3E8E41]">
                        {formatINR(previewBalance)}
                      </span>
                    </div>
                  </div>
                );
              })()}

              {isInvoiceLockedStatus(editStatus) && (
                <div className="flex items-start gap-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                  <Lock className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                  <div>
                    <strong>Permanent Lock Warning:</strong> Setting status to{' '}
                    <strong>{editStatus}</strong> permanently locks this invoice from future
                    edits, status changes, and auto-recalculations.
                    {editStatus === 'Partially Paid & Closed' && (
                      <span>
                        {' '}
                        The remaining balance will carry forward into the tenant&apos;s next
                        month&apos;s invoice (or Move-Out Settlement).
                      </span>
                    )}
                  </div>
                </div>
              )}

              {editError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {safeUiText(editError)}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSavingStatus}
                  onClick={() => setEditingInvoiceId(null)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer min-h-[40px] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingStatus}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#489E44] px-4 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] cursor-pointer min-h-[40px] disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingStatus ? 'Saving...' : 'Save Status'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Itemized Invoice View Modal */}
      {activeModalInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-3 print:hidden"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div className="min-w-0">
                <div className="text-xs font-mono text-gray-500">
                  {activeModalInvoice.id} ·{' '}
                  {formatBillingMonthLabel(activeModalInvoice.billing_month)} ·{' '}
                  <span className="font-bold text-[#3E8E41]">
                    {activeModalInvoice.payment_status}
                  </span>
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5 break-words">
                  {activeModalInvoice.property_name} · {activeModalInvoice.unit_name} (
                  {activeModalInvoice.floor})
                  {activeModalInvoice.tenant_name &&
                  activeModalInvoice.tenant_name.trim().toLowerCase() !==
                    activeModalInvoice.unit_name.trim().toLowerCase()
                    ? ` — ${activeModalInvoice.tenant_name}`
                    : ''}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setViewingInvoiceId(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer shrink-0"
                aria-label="Close invoice modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Itemized Ledger Breakdown */}
            <div className="space-y-3 text-xs">
              <div className="rounded-xl border border-gray-200 divide-y divide-gray-100 overflow-hidden">
                <div className="flex justify-between px-3.5 py-2.5 bg-white">
                  <span className="text-gray-600">
                    {activeModalInvoice.lease_type === 'Rental'
                      ? 'Monthly Rent'
                      : 'Lease Agreement (₹0 Rent)'}
                  </span>
                  <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                    {formatINR(activeModalInvoice.rent_amount)}
                  </span>
                </div>

                <div className="flex justify-between px-3.5 py-2.5 bg-white">
                  <div>
                    <div className="text-gray-700 font-medium">
                      Monthly Cleaning Fee (Fixed Tenant Maint)
                    </div>
                    <div className="text-[11px] text-gray-500">
                      Agreed fixed monthly cleaning charge
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                    {formatINR(activeModalInvoice.tenant_cleaning_fee)}
                  </span>
                </div>

                <div className="flex justify-between px-3.5 py-2.5 bg-white gap-3">
                  <div>
                    <div className="text-gray-700 font-medium">
                      Building Maintenance Share
                    </div>
                    <div className="text-[11px] text-gray-500 font-mono">
                      {activeModalInvoice.building_maintenance_total > 0 &&
                      activeModalInvoice.building_unit_count > 0
                        ? `${formatINR(activeModalInvoice.building_maintenance_total)} ÷ ${activeModalInvoice.building_unit_count} occupied unit${activeModalInvoice.building_unit_count === 1 ? '' : 's'}`
                        : 'Shared building motor EB & cleaning'}
                    </div>
                    {activeModalInvoice.building_maintenance_items.length > 0 && (
                      <div className="text-[10px] text-gray-400 mt-0.5">
                        {activeModalInvoice.building_maintenance_items
                          .map((item) => `${item.name} (${formatINR(item.amount)})`)
                          .join(' · ')}
                      </div>
                    )}
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#0f172a] shrink-0">
                    {formatINR(activeModalInvoice.building_maintenance_share)}
                  </span>
                </div>

                <div className="flex justify-between px-3.5 py-2.5 bg-white">
                  <div>
                    <div className="text-gray-700 font-medium">Water Sub-Meter</div>
                    <div className="text-[11px] text-gray-500 font-mono">
                      M1: {activeModalInvoice.water_prev_1} →{' '}
                      {activeModalInvoice.water_curr_1}
                      {activeModalInvoice.water_curr_2 > 0 ||
                      activeModalInvoice.water_prev_2 > 0
                        ? ` | M2: ${activeModalInvoice.water_prev_2} → ${activeModalInvoice.water_curr_2}`
                        : ''}{' '}
                      ({activeModalInvoice.water_net_units.toLocaleString('en-IN')} L × ₹
                      {activeModalInvoice.water_rate}/L)
                    </div>
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                    {formatINR(activeModalInvoice.water_amount)}
                  </span>
                </div>

                <div className="flex justify-between px-3.5 py-2.5 bg-white gap-2">
                  <div>
                    <div className="text-gray-700 font-medium">
                      Unit Electricity (EB)
                    </div>
                    {(() => {
                      const activeBreakdown = getInvoiceBreakdown(activeModalInvoice);
                      return (
                        <div className="text-[11px] text-gray-500">
                          {activeBreakdown.ebCollectionMode}
                          {activeBreakdown.ebPaidDateLabel
                            ? ` · Paid: ${activeBreakdown.ebPaidDateLabel}`
                            : ''}
                        </div>
                      );
                    })()}
                  </div>
                  <span className="font-mono tabular-nums font-semibold text-[#0f172a]">
                    {formatINR(activeModalInvoice.eb_amount)}
                  </span>
                </div>

                {activeModalInvoice.carried_forward_balance > 0 && (
                  <div className="flex justify-between px-3.5 py-2.5 bg-purple-50/70">
                    <div>
                      <div className="text-purple-900 font-semibold">
                        Previous Arrears / Carried Forward Balance
                      </div>
                      <div className="text-[11px] text-purple-700">
                        From prior Partially Paid &amp; Closed invoice
                      </div>
                    </div>
                    <span className="font-mono tabular-nums font-bold text-purple-900">
                      {formatINR(activeModalInvoice.carried_forward_balance)}
                    </span>
                  </div>
                )}

                <div className="flex justify-between px-3.5 py-2.5 bg-gray-50 font-semibold">
                  <span className="text-gray-600">Total Bill Value</span>
                  <span className="font-mono tabular-nums text-[#0f172a]">
                    {formatINR(activeModalInvoice.total_bill_value)}
                  </span>
                </div>

                <div className="flex justify-between px-3.5 py-3 bg-[#3E8E41] text-white font-bold text-sm">
                  <span>Total Payable to Owner</span>
                  <span className="font-mono tabular-nums">
                    {formatINR(activeModalInvoice.total_payable_to_owner)}
                  </span>
                </div>

                {(() => {
                  const activeModalBreakdown = getInvoiceBreakdown(activeModalInvoice);
                  return (
                    <>
                      {activeModalBreakdown.paymentHistory.map((p) => (
                        <div
                          key={p.id}
                          className="flex justify-between px-3.5 py-2 bg-emerald-50/60 text-slate-700"
                        >
                          <div>
                            <div className="font-semibold text-[#0f172a]">
                              Paid ({formatShortPaymentDate(p.paid_date)} · {p.payment_mode})
                            </div>
                            {p.notes && (
                              <div className="text-[10px] text-gray-500">{p.notes}</div>
                            )}
                          </div>
                          <span className="font-mono tabular-nums font-semibold text-[#3E8E41]">
                            {formatINR(p.amount_paid)}
                          </span>
                        </div>
                      ))}

                      {(activeModalBreakdown.paidAmount > 0 ||
                        activeModalBreakdown.pendingBalance > 0) && (
                        <>
                          {activeModalBreakdown.paidAmount > 0 && (
                            <div className="flex justify-between px-3.5 py-2 bg-emerald-50 text-[#3E8E41] font-semibold">
                              <span>Total Paid</span>
                              <span className="font-mono tabular-nums">
                                {formatINR(activeModalBreakdown.paidAmount)}
                              </span>
                            </div>
                          )}
                          <div className="flex justify-between px-3.5 py-2.5 bg-white font-bold text-rose-700">
                            <span>
                              Remaining Balance Due
                              {activeModalBreakdown.pendingBalance > 0
                                ? ` (Due ${activeModalBreakdown.dueDateLabel})`
                                : ''}
                            </span>
                            <span className="font-mono tabular-nums">
                              {formatINR(activeModalBreakdown.pendingBalance)}
                            </span>
                          </div>
                        </>
                      )}
                    </>
                  );
                })()}
              </div>

              {/* Single Unified PNG WhatsApp Share, Download & Print Actions */}
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 space-y-2">
                <button
                  type="button"
                  disabled={isGeneratingImage}
                  onClick={() => void handleShareInvoicePng(activeModalInvoice)}
                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-3 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer min-h-[42px]"
                >
                  <Share2 className="w-4 h-4" />
                  <span>
                    {isGeneratingImage ? 'Generating PNG...' : 'WhatsApp Invoice'}
                  </span>
                </button>

                {!isReadOnly && getInvoiceBreakdown(activeModalInvoice).pendingBalance > 0 && (
                  <a
                    href={buildWhatsAppInvoiceShareUrl(
                      activeModalInvoice,
                      effectiveSignature
                    )}
                    target="_blank"
                    rel="noopener noreferrer"
                    className={`w-full inline-flex items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-bold min-h-[40px] transition-colors ${
                      cycleSchedule.isReminderActive
                        ? 'border-emerald-300 bg-emerald-50 text-[#0F763E] hover:bg-emerald-100'
                        : 'border-slate-200 bg-white text-slate-700 hover:bg-slate-50'
                    }`}
                  >
                    <MessageCircle className="w-4 h-4" />
                    <span>WhatsApp Payment Reminder</span>
                  </a>
                )}

                <div className="grid grid-cols-2 gap-2">
                  <button
                    type="button"
                    disabled={isGeneratingImage}
                    onClick={() => void handleDownloadInvoicePng(activeModalInvoice)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 disabled:opacity-60 cursor-pointer min-h-[40px]"
                  >
                    <Download className="w-3.5 h-3.5 text-[#489E44]" />
                    <span>Download PNG</span>
                  </button>

                  <button
                    type="button"
                    onClick={() => triggerPrint(activeModalInvoice.id)}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[40px]"
                  >
                    <Printer className="w-3.5 h-3.5" />
                    <span>Print Invoice</span>
                  </button>
                </div>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Non-Editable PNG Invoice Preview, Download & Share Modal */}
      {sharingInvoice && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-2 sm:p-4 print:hidden"
          role="dialog"
          aria-modal="true"
          aria-labelledby="png-invoice-modal-title"
        >
          <div className="w-[95vw] max-w-lg max-h-[92vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div className="min-w-0">
                <div className="text-xs font-mono font-semibold text-[#3E8E41]">
                  {sharingInvoice.id} · Non-Editable PNG Statement
                </div>
                <h3
                  id="png-invoice-modal-title"
                  className="text-base font-bold text-[#0f172a] mt-0.5 truncate"
                >
                  {sharingInvoice.tenant_name} — {formatBillingMonthLabel(sharingInvoice.billing_month)}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setSharingInvoiceId(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer shrink-0"
                aria-label="Close invoice image preview"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="overflow-x-auto rounded-xl border border-gray-200 bg-gray-50 p-2 sm:p-3 flex justify-center">
              <div
                ref={invoiceCaptureRef}
                style={{
                  width: '416px',
                  maxWidth: '100%',
                  overflow: 'visible',
                  backgroundColor: '#FFFFFF',
                  color: '#000000',
                  display: 'inline-block',
                  padding: '8px',
                  boxSizing: 'border-box',
                }}
              >
                <InvoiceImageTemplate
                  invoice={sharingInvoice}
                  ebAccountFallback={sharingUnit?.eb_rr_number || ''}
                  ebAccountNumberFallback={sharingUnit?.eb_account_number || ''}
                  waterRr1Fallback={sharingUnit?.water_rr_number || ''}
                  waterRr2Fallback={sharingUnit?.water_rr_number2 || ''}
                />
              </div>
            </div>

            {shareFeedback && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#3E8E41]">
                <CheckCircle2 className="w-4 h-4 text-[#489E44] shrink-0" />
                <span>{safeUiText(shareFeedback)}</span>
              </div>
            )}

            <div className="grid grid-cols-1 sm:grid-cols-2 gap-2.5">
              <button
                type="button"
                disabled={isGeneratingImage}
                onClick={() => void handleShareInvoicePng()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#489E44] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer min-h-[44px]"
              >
                <Share2 className="w-4 h-4" />
                <span>
                  {isGeneratingImage ? 'Generating...' : 'WhatsApp Invoice'}
                </span>
              </button>

              <button
                type="button"
                disabled={isGeneratingImage}
                onClick={() => void handleDownloadInvoicePng()}
                className="w-full inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs font-bold text-[#0f172a] hover:bg-gray-50 disabled:opacity-60 cursor-pointer min-h-[44px]"
              >
                <Download className="w-4 h-4 text-[#489E44]" />
                <span>Download PNG</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Print-Friendly @media print Invoice Layout */}
      {printableInvoice && (
        <div className="hidden print:block p-8 bg-white text-[#0f172a]">
          <div className="flex items-start justify-between border-b-2 border-[#0f172a] pb-4">
            <div>
              <h1 className="text-2xl font-bold">{settings.merchant_name}</h1>
              <p className="text-sm text-slate-600">
                {printableInvoice.property_name} — Monthly Rent &amp; Utility Statement
              </p>
            </div>
            <div className="text-right text-sm font-mono">
              <div className="font-bold">{printableInvoice.id}</div>
              <div>{formatBillingMonthLabel(printableInvoice.billing_month)}</div>
              <div>Due Date: {getInvoiceBreakdown(printableInvoice).dueDateLabel}</div>
              <div>Status: {printableInvoice.payment_status}</div>
            </div>
          </div>

          <div className="grid grid-cols-2 gap-6 my-6 text-sm">
            <div>
              <div className="text-xs uppercase text-slate-500 font-bold">Billed To</div>
              <div className="font-bold text-base mt-1">{printableInvoice.tenant_name}</div>
              <div>{printableInvoice.whatsapp_phone}</div>
              <div>Lease Type: {printableInvoice.lease_type}</div>
            </div>
            <div className="text-right">
              <div className="text-xs uppercase text-slate-500 font-bold">
                House &amp; Unit
              </div>
              <div className="font-bold text-base mt-1">
                {printableInvoice.property_name} — {printableInvoice.unit_name}
              </div>
              <div>
                {printableInvoice.unit_type} · {printableInvoice.floor}
              </div>
            </div>
          </div>

          <table className="w-full border-collapse border border-slate-300 text-sm">
            <thead>
              <tr className="bg-slate-100">
                <th className="border border-slate-300 py-2 px-3 text-left">Description</th>
                <th className="border border-slate-300 py-2 px-3 text-left">Details</th>
                <th className="border border-slate-300 py-2 px-3 text-right">Amount (INR)</th>
              </tr>
            </thead>
            <tbody>
              <tr>
                <td className="border border-slate-300 py-2 px-3 font-medium">
                  Monthly Rent
                </td>
                <td className="border border-slate-300 py-2 px-3">
                  {printableInvoice.lease_type} Agreement
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.rent_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 py-2 px-3 font-medium">
                  Monthly Cleaning Fee (Fixed)
                </td>
                <td className="border border-slate-300 py-2 px-3">
                  Agreed tenant fixed monthly cleaning fee
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.tenant_cleaning_fee)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 py-2 px-3 font-medium">
                  Building Maintenance Share
                </td>
                <td className="border border-slate-300 py-2 px-3 text-xs">
                  <div>
                    {printableInvoice.building_maintenance_total > 0 &&
                    printableInvoice.building_unit_count > 0
                      ? `Equal share: ${formatINR(printableInvoice.building_maintenance_total)} ÷ ${printableInvoice.building_unit_count} occupied unit${printableInvoice.building_unit_count === 1 ? '' : 's'}`
                      : 'Shared building expenses'}
                  </div>
                  {printableInvoice.building_maintenance_items.length > 0 && (
                    <div className="text-[11px] text-slate-600 mt-0.5">
                      {printableInvoice.building_maintenance_items
                        .map((item) => `${item.name}: ${formatINR(item.amount)}`)
                        .join(' | ')}
                    </div>
                  )}
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.building_maintenance_share)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 py-2 px-3 font-medium">
                  Water Sub-Meter
                </td>
                <td className="border border-slate-300 py-2 px-3 font-mono text-xs">
                  M1: {printableInvoice.water_prev_1}→{printableInvoice.water_curr_1}
                  {printableInvoice.water_curr_2 > 0 || printableInvoice.water_prev_2 > 0
                    ? ` | M2: ${printableInvoice.water_prev_2}→${printableInvoice.water_curr_2}`
                    : ''}{' '}
                  ({printableInvoice.water_net_units.toLocaleString('en-IN')} L × ₹{printableInvoice.water_rate}/L)
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.water_amount)}
                </td>
              </tr>
              <tr>
                <td className="border border-slate-300 py-2 px-3 font-medium">
                  Unit Electricity (EB)
                </td>
                <td className="border border-slate-300 py-2 px-3">
                  {(() => {
                    const printBreakdown = getInvoiceBreakdown(printableInvoice);
                    return `${printBreakdown.ebCollectionMode}${
                      printBreakdown.ebPaidDateLabel
                        ? ` (${printBreakdown.ebPaidDateLabel})`
                        : ''
                    }`;
                  })()}
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.eb_amount)}
                </td>
              </tr>
              {printableInvoice.carried_forward_balance > 0 && (
                <tr>
                  <td className="border border-slate-300 py-2 px-3 font-medium">
                    Previous Arrears / Carried Forward Balance
                  </td>
                  <td className="border border-slate-300 py-2 px-3">
                    Carried forward from prior Partially Paid &amp; Closed invoice
                  </td>
                  <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                    {formatINR(printableInvoice.carried_forward_balance)}
                  </td>
                </tr>
              )}
            </tbody>
            <tfoot>
              <tr className="bg-slate-50 font-semibold">
                <td colSpan={2} className="border border-slate-300 py-2 px-3 text-right">
                  Total Bill Value
                </td>
                <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                  {formatINR(printableInvoice.total_bill_value)}
                </td>
              </tr>
              <tr className="bg-slate-100 font-bold text-base">
                <td colSpan={2} className="border border-slate-300 py-2.5 px-3 text-right">
                  Total Payable to Owner
                </td>
                <td className="border border-slate-300 py-2.5 px-3 text-right font-mono">
                  {formatINR(printableInvoice.total_payable_to_owner)}
                </td>
              </tr>
              {(() => {
                const printBreakdown = getInvoiceBreakdown(printableInvoice);
                return (
                  <>
                    {printBreakdown.paymentHistory.map((p) => (
                      <tr key={p.id}>
                        <td colSpan={2} className="border border-slate-300 py-2 px-3 text-right">
                          Paid ({formatShortPaymentDate(p.paid_date)} · {p.payment_mode})
                        </td>
                        <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                          {formatINR(p.amount_paid)}
                        </td>
                      </tr>
                    ))}
                    {printBreakdown.paidAmount > 0 && (
                      <>
                        <tr className="font-semibold">
                          <td colSpan={2} className="border border-slate-300 py-2 px-3 text-right">
                            Total Paid
                          </td>
                          <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                            {formatINR(printBreakdown.paidAmount)}
                          </td>
                        </tr>
                        <tr className="font-bold">
                          <td colSpan={2} className="border border-slate-300 py-2 px-3 text-right">
                            Balance Due
                          </td>
                          <td className="border border-slate-300 py-2 px-3 text-right font-mono">
                            {formatINR(printBreakdown.pendingBalance)}
                          </td>
                        </tr>
                      </>
                    )}
                  </>
                );
              })()}
            </tfoot>
          </table>

          <div className="mt-6 text-xs text-slate-600 flex justify-between items-center">
            <div>Owner Contact: {settings.owner_whatsapp_phone || settings.merchant_name}</div>
            <div>
              Generated:{' '}
              {new Date(printableInvoice.generated_at).toLocaleDateString('en-IN')}
            </div>
          </div>
        </div>
      )}

      {/* Floating PNG Share / Generation Confirmation Toast */}
      {genSuccess && (
        <div
          role="status"
          className="fixed bottom-20 lg:bottom-6 right-4 left-4 sm:left-auto sm:max-w-sm z-50 flex items-center justify-between gap-2.5 rounded-xl border border-emerald-300 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-[#3E8E41] shadow-lg print:hidden"
        >
          <div className="flex items-center gap-2 min-w-0">
            <CheckCircle2 className="w-4 h-4 text-[#489E44] shrink-0" />
            <span className="break-words">{safeUiText(genSuccess)}</span>
          </div>
          <button
            type="button"
            onClick={() => setGenSuccess(null)}
            className="p-0.5 rounded text-emerald-700 hover:bg-emerald-100 cursor-pointer shrink-0"
            aria-label="Dismiss notification"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}
    </div>
  );
};
