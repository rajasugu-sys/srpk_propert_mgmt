import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  AlertTriangle,
  Camera,
  Check,
  Download,
  Droplets,
  ExternalLink,
  FileSpreadsheet,
  Gauge,
  Images,
  Loader2,
  Printer,
  Upload,
  X,
  Zap,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  EbCollectionMode,
  HouseMaintenanceBill,
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityReading,
} from '../types/estate';
import {
  computeWaterConsumptionAndCost,
  DEFAULT_WATER_RATE,
  formatBillingMonthLabel,
  formatFullMonthOnlyYearHeading,
  formatINR,
  formatUnitEbDisplay,
  getFloorOrder,
  getRecentBillingMonthOptions,
  getUnitDisplayName,
  getUnitOriginalName,
  normalizeWaterRate,
} from '../utils/billingEngine';
import {
  buildWaterReadingFileName,
  exportWaterReadingSheetPdf,
  renderWaterReadingSheetPngBlob,
  WaterReadingExportPayload,
  WaterReadingRegisterGroup,
} from '../utils/waterReadingExport';
import {
  buildEbBillFileName,
  EbBillExportPayload,
  EbBillRegisterRow,
  exportEbBillSheetPdf,
  formatEbBannerTitle,
  formatEbRrAccText,
  renderEbBillSheetPngBlob,
} from '../utils/ebBillExport';
import {
  compressImageForUpload,
  uploadMeterReadingScreenshot,
} from '../lib/supabase';
import {
  analyzeBulkMeterPhotoWithGemini,
  BulkMeterUnitCandidate,
  BulkPhotoMeterKind,
  EbOcrResult,
  extractBillOrMeterWithGemini,
  isGeminiOcrConfigured,
  WaterMeterOcrResult,
} from '../services/ocrService';
import { formatErrorMessage, safeUiText } from '../utils/errorFormat';
import { MobileShellHeader } from './MobileShellHeader';

interface UtilityMeterCaptureProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  utilityReadings: UtilityReading[];
  houseMaintenanceBills?: HouseMaintenanceBill[];
  billingMonth: string;
  selectedPropertyId: string;
  onBack: () => void;
  onChangeBillingMonth: (month: string) => void;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  initialUnitId?: string | null;
  onSaveUtilityReading?: (
    reading: UtilityReading,
    isNew: boolean,
    options?: { silent?: boolean }
  ) => Promise<boolean> | boolean | void;
  onSaveUtilityReadingsBatch?: (
    readings: UtilityReading[]
  ) => Promise<boolean> | boolean | void;
  isReadOnly?: boolean;
}

interface UnitMeterDraft {
  ebBillAmount: string;
  ebBillDate: string;
  ebDueDate: string;
  ebStatus: EbCollectionMode;
  ebPaidDate: string;
  ebScreenshotUrl: string;
  prevReading1: string;
  currReading1: string;
  prevReading2: string;
  currReading2: string;
  waterRate: string;
  waterRateCustom?: boolean;
  waterScreenshotUrl: string;
  isDirty: boolean;
  ebOcrNote: string | null;
  waterOcrNote: string | null;
  errorMsg: string | null;
}

type BulkAssignTarget =
  | ''
  | `water1:${string}`
  | `water2:${string}`
  | `eb:${string}`;

interface BulkReviewItem {
  localId: string;
  fileName: string;
  thumbnailUrl: string;
  uploadedUrl: string;
  status: 'processing' | 'saved' | 'needs_review' | 'error';
  errorMsg?: string;
  photoKind: BulkPhotoMeterKind;
  assignTarget: BulkAssignTarget;
  detectedSerialOrRr: string;
  detectedAccountId: string;
  handwrittenFloorHint: string;
  lowConfidence: boolean;
  confidenceReason: string;
  ocrSkipped: boolean;
  waterReadingInput: string;
  ebBillAmountInput: string;
  ebBillDateInput: string;
  ebDueDateInput: string;
  dirtyInModal: boolean;
}

function parseBulkAssignTarget(target: BulkAssignTarget): {
  kind: 'water1' | 'water2' | 'eb';
  unitId: string;
} | null {
  if (!target) return null;
  const idx = target.indexOf(':');
  if (idx <= 0) return null;
  const kind = target.slice(0, idx);
  const unitId = target.slice(idx + 1);
  if (!unitId) return null;
  if (kind === 'water1' || kind === 'water2' || kind === 'eb') {
    return { kind, unitId };
  }
  return null;
}

function buildInitialDraftForUnit(
  unit: Unit,
  billingMonth: string,
  utilityReadings: UtilityReading[],
  tenants: TenantRecord[] = []
): UnitMeterDraft {
  const existing = utilityReadings.find(
    (r) => r.unit_id === unit.unit_id && r.billing_month === billingMonth
  );
  const activeTenant =
    (unit.current_tenant_id
      ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active)
      : undefined) ||
    tenants.find((t) => t.unit_id === unit.unit_id && t.is_active) ||
    null;

  if (existing) {
    const isRateCustom = Boolean(
      existing.water_rate_custom ?? activeTenant?.water_rate_custom
    );
    const resolvedRate = normalizeWaterRate(
      existing.water_rate ?? activeTenant?.water_charge,
      isRateCustom,
      DEFAULT_WATER_RATE
    );
    return {
      ebBillAmount: String(existing.eb_bill_amount),
      ebBillDate: existing.eb_bill_date || '',
      ebDueDate: existing.eb_due_date || '',
      ebStatus: existing.eb_status === 'Paid' ? 'Paid' : 'Unpaid',
      ebPaidDate: existing.eb_paid_date || '',
      ebScreenshotUrl: existing.eb_screenshot_url || '',
      prevReading1: String(existing.prev_reading_1),
      currReading1: String(existing.curr_reading_1),
      prevReading2: String(existing.prev_reading_2),
      currReading2: String(existing.curr_reading_2),
      waterRate: String(resolvedRate),
      waterRateCustom: isRateCustom,
      waterScreenshotUrl: existing.water_screenshot_url || '',
      isDirty: false,
      ebOcrNote: null,
      waterOcrNote: null,
      errorMsg: null,
    };
  }

  const priorReadings = utilityReadings
    .filter((r) => r.unit_id === unit.unit_id && r.billing_month < billingMonth)
    .sort((a, b) => b.billing_month.localeCompare(a.billing_month));

  const isVacant = !activeTenant && unit.status === 'VACANT';
  const prev1 = isVacant
    ? 0
    : priorReadings[0]?.curr_reading_1 ?? unit.last_water_reading_1 ?? 0;
  const prev2 = isVacant
    ? 0
    : priorReadings[0]?.curr_reading_2 ?? unit.last_water_reading_2 ?? 0;
  const isDefaultRateCustom = Boolean(
    activeTenant?.water_rate_custom ?? priorReadings[0]?.water_rate_custom
  );
  const defaultRate = normalizeWaterRate(
    activeTenant?.water_charge ?? priorReadings[0]?.water_rate,
    isDefaultRateCustom,
    DEFAULT_WATER_RATE
  );

  return {
    ebBillAmount: '0',
    ebBillDate: '',
    ebDueDate: '',
    ebStatus: 'Unpaid',
    ebPaidDate: '',
    ebScreenshotUrl: '',
    prevReading1: String(prev1),
    currReading1: String(prev1),
    prevReading2: String(prev2),
    currReading2: String(prev2),
    waterRate: String(defaultRate),
    waterRateCustom: isDefaultRateCustom,
    waterScreenshotUrl: '',
    isDirty: false,
    ebOcrNote: null,
    waterOcrNote: null,
    errorMsg: null,
  };
}

export const UtilityMeterCapture: React.FC<UtilityMeterCaptureProps> = ({
  properties,
  units,
  tenants,
  utilityReadings,
  houseMaintenanceBills = [],
  billingMonth,
  selectedPropertyId,
  onBack,
  onChangeBillingMonth,
  onChangeSelectedPropertyId,
  initialUnitId,
  onSaveUtilityReading,
  onSaveUtilityReadingsBatch,
  isReadOnly = false,
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [floorFilter, setFloorFilter] = useState<string>('ALL');
  const [drafts, setDrafts] = useState<Record<string, UnitMeterDraft>>({});
  const [localPreviews, setLocalPreviews] = useState<
    Record<string, { eb?: string; water?: string }>
  >({});
  const [ocrBusyKey, setOcrBusyKey] = useState<string | null>(null);
  const [isSavingReadings, setIsSavingReadings] = useState(false);
  const [globalError, setGlobalError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);
  const [highlightedUnitId, setHighlightedUnitId] = useState<string | null>(
    initialUnitId || null
  );
  const [unitAutoSaveState, setUnitAutoSaveState] = useState<
    Record<string, 'idle' | 'saving' | 'saved' | 'error'>
  >({});
  const [showExportModal, setShowExportModal] = useState(false);
  const [isExportingPng, setIsExportingPng] = useState(false);
  const [generalMeterDrafts, setGeneralMeterDrafts] = useState<
    Record<string, { opening: string; closing: string }>
  >({});
  const [showEbExportModal, setShowEbExportModal] = useState(false);
  const [isExportingEbPng, setIsExportingEbPng] = useState(false);
  const [ebCommonOverrides, setEbCommonOverrides] = useState<
    Record<string, { accId?: string; amount?: string }>
  >({});

  // Bulk Upload & Review Drawer State
  const [bulkItems, setBulkItems] = useState<BulkReviewItem[]>([]);
  const [showBulkReviewModal, setShowBulkReviewModal] = useState(false);
  const [isBulkProcessing, setIsBulkProcessing] = useState(false);
  const [isBulkSavingModal, setIsBulkSavingModal] = useState(false);
  const [bulkProgress, setBulkProgress] = useState({ done: 0, total: 0 });

  const unitCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastMonthRef = useRef<string>(billingMonth);
  const draftsRef = useRef(drafts);
  draftsRef.current = drafts;
  const debounceTimersRef = useRef<Record<string, number>>({});
  const bulkThumbUrlsRef = useRef<string[]>([]);

  useEffect(() => {
    return () => {
      Object.values(debounceTimersRef.current).forEach((timerId) => {
        window.clearTimeout(timerId);
      });
      debounceTimersRef.current = {};
      bulkThumbUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      bulkThumbUrlsRef.current = [];
    };
  }, []);

  useEffect(() => {
    if (initialUnitId) {
      const target = units.find((u) => u.unit_id === initialUnitId);
      if (target) {
        onChangeSelectedPropertyId(target.property_id);
        setFloorFilter('ALL');
        setHighlightedUnitId(target.unit_id);
        window.setTimeout(() => {
          unitCardRefs.current[target.unit_id]?.scrollIntoView({
            behavior: 'smooth',
            block: 'center',
          });
        }, 120);
      }
    }
  }, [initialUnitId, units]);

  // Seed / refresh clean drafts when billingMonth, units, tenants, or utilityReadings change
  useEffect(() => {
    const monthChanged = lastMonthRef.current !== billingMonth;
    lastMonthRef.current = billingMonth;

    if (monthChanged) {
      Object.values(debounceTimersRef.current).forEach((timerId) => {
        window.clearTimeout(timerId);
      });
      debounceTimersRef.current = {};
      setUnitAutoSaveState({});
    }

    setDrafts((prevDrafts) => {
      const next: Record<string, UnitMeterDraft> = {};
      units.forEach((unit) => {
        const currentDraft = prevDrafts[unit.unit_id];
        if (!monthChanged && currentDraft && currentDraft.isDirty) {
          next[unit.unit_id] = currentDraft;
        } else {
          next[unit.unit_id] = buildInitialDraftForUnit(
            unit,
            billingMonth,
            utilityReadings,
            tenants
          );
        }
      });
      return next;
    });

    if (monthChanged) {
      setGlobalError(null);
      setSavedToast(null);
      setShowBulkReviewModal(false);
      setBulkItems([]);
      setBulkProgress({ done: 0, total: 0 });
      bulkThumbUrlsRef.current.forEach((url) => URL.revokeObjectURL(url));
      bulkThumbUrlsRef.current = [];
    }
  }, [units, utilityReadings, tenants, billingMonth]);

  const propertyUnits = useMemo(() => {
    const base =
      selectedPropertyId === 'ALL'
        ? units
        : units.filter((u) => u.property_id === selectedPropertyId);
    const propOrder = new Map(properties.map((p, idx) => [p.property_id, idx]));
    return [...base].sort((a, b) => {
      if (a.property_id !== b.property_id) {
        const idxA = propOrder.get(a.property_id) ?? 999;
        const idxB = propOrder.get(b.property_id) ?? 999;
        if (idxA !== idxB) return idxA - idxB;
        return a.property_id.localeCompare(b.property_id);
      }
      const rankDiff = getFloorOrder(a.floor) - getFloorOrder(b.floor);
      if (rankDiff !== 0) return rankDiff;
      return a.unit_name.localeCompare(b.unit_name);
    });
  }, [units, properties, selectedPropertyId]);

  const availableFloors = useMemo(() => {
    const set = new Set<string>();
    propertyUnits.forEach((u) => set.add(u.floor));
    return Array.from(set).sort((a, b) => getFloorOrder(a) - getFloorOrder(b));
  }, [propertyUnits]);

  const filteredUnits = useMemo(
    () =>
      floorFilter === 'ALL'
        ? propertyUnits
        : propertyUnits.filter((u) => u.floor === floorFilter),
    [propertyUnits, floorFilter]
  );

  const monthOptions = useMemo(() => {
    const extra = [
      billingMonth,
      ...utilityReadings.map((r) => r.billing_month),
    ];
    return getRecentBillingMonthOptions(extra, 6);
  }, [billingMonth, utilityReadings]);

  const resolveActiveTenantForUnit = useCallback(
    (unit: Unit): TenantRecord | null =>
      (unit.current_tenant_id
        ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active)
        : undefined) ||
      tenants.find((t) => t.unit_id === unit.unit_id && t.is_active) ||
      null,
    [tenants]
  );

  const readingMapForMonth = useMemo(() => {
    const map = new Map<string, UtilityReading>();
    utilityReadings.forEach((r) => {
      if (r.billing_month === billingMonth) {
        map.set(r.unit_id, r);
      }
    });
    return map;
  }, [utilityReadings, billingMonth]);

  const flushAutoSave = useCallback(
    async (unitId: string) => {
      if (isReadOnly) return;
      const pendingTimer = debounceTimersRef.current[unitId];
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        delete debounceTimersRef.current[unitId];
      }

      const unit = units.find((u) => u.unit_id === unitId);
      if (!unit) return;
      const draft = draftsRef.current[unitId];
      if (!draft || !draft.isDirty) return;

      const existing = readingMapForMonth.get(unit.unit_id) || null;
      const activeTenant = resolveActiveTenantForUnit(unit);
      const hasMeter2 = Boolean(unit.water_rr_number2);

      const isRateCustom = Boolean(
        draft.waterRateCustom ??
          existing?.water_rate_custom ??
          activeTenant?.water_rate_custom
      );
      const rawRateSource =
        draft.waterRate.trim() !== ''
          ? draft.waterRate
          : activeTenant?.water_charge ??
            existing?.water_rate ??
            DEFAULT_WATER_RATE;

      const prev1Num = Number(draft.prevReading1) || 0;
      const curr1Num = Number(draft.currReading1) || 0;
      const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
      const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

      if (curr1Num < prev1Num) {
        setDrafts((prev) => ({
          ...prev,
          [unitId]: {
            ...(prev[unitId] || draft),
            errorMsg: `Water Meter #1 closing (${curr1Num}) cannot be less than opening (${prev1Num}).`,
          },
        }));
        setUnitAutoSaveState((prev) => ({ ...prev, [unitId]: 'error' }));
        return;
      }
      if (hasMeter2 && curr2Num < prev2Num) {
        setDrafts((prev) => ({
          ...prev,
          [unitId]: {
            ...(prev[unitId] || draft),
            errorMsg: `Water Meter #2 closing (${curr2Num}) cannot be less than opening (${prev2Num}).`,
          },
        }));
        setUnitAutoSaveState((prev) => ({ ...prev, [unitId]: 'error' }));
        return;
      }

      const waterCalc = computeWaterConsumptionAndCost({
        prev1: prev1Num,
        curr1: curr1Num,
        prev2: prev2Num,
        curr2: curr2Num,
        hasMeter2,
        waterRate: rawRateSource,
        waterRateCustom: isRateCustom,
      });
      const waterRate = waterCalc.waterRate;
      const netConsumption = waterCalc.netLiters;
      const waterBillAmount = waterCalc.waterCost;

      const snapshot = {
        ebBillAmount: draft.ebBillAmount,
        ebBillDate: draft.ebBillDate,
        ebDueDate: draft.ebDueDate,
        ebStatus: draft.ebStatus,
        ebPaidDate: draft.ebPaidDate,
        prevReading1: draft.prevReading1,
        currReading1: draft.currReading1,
        prevReading2: draft.prevReading2,
        currReading2: draft.currReading2,
        waterRate: draft.waterRate,
        ebScreenshotUrl: draft.ebScreenshotUrl,
        waterScreenshotUrl: draft.waterScreenshotUrl,
      };

      const rec: UtilityReading = {
        id:
          existing?.id ||
          `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
        property_id: unit.property_id,
        unit_id: unit.unit_id,
        tenant_id: activeTenant?.id ?? null,
        billing_month: billingMonth,
        eb_bill_amount: Math.max(0, Number(draft.ebBillAmount) || 0),
        eb_bill_date: draft.ebBillDate.trim() || null,
        eb_due_date: draft.ebDueDate.trim() || null,
        eb_status: draft.ebStatus,
        eb_paid_date: draft.ebStatus === 'Paid' ? draft.ebPaidDate || new Date().toISOString().slice(0, 10) : null,
        eb_screenshot_url:
          draft.ebScreenshotUrl || existing?.eb_screenshot_url || '',
        eb_paid_to_owner: false,
        prev_reading_1: prev1Num,
        curr_reading_1: curr1Num,
        prev_reading_2: prev2Num,
        curr_reading_2: curr2Num,
        net_consumption: netConsumption,
        water_rate: waterRate,
        water_rate_custom: isRateCustom,
        water_bill_amount: waterBillAmount,
        water_screenshot_url:
          draft.waterScreenshotUrl || existing?.water_screenshot_url || '',
        captured_at: new Date().toISOString(),
      };

      setUnitAutoSaveState((prev) => ({ ...prev, [unitId]: 'saving' }));
      let ok = true;
      if (onSaveUtilityReading) {
        const res = await onSaveUtilityReading(rec, !existing, { silent: true });
        ok = res !== false;
      } else if (onSaveUtilityReadingsBatch) {
        const res = await onSaveUtilityReadingsBatch([rec]);
        ok = res !== false;
      }

      if (!ok) {
        setUnitAutoSaveState((prev) => ({ ...prev, [unitId]: 'error' }));
        return;
      }

      setDrafts((prev) => {
        const latest = prev[unitId];
        if (!latest) return prev;
        const stillMatchesSnapshot =
          latest.ebBillAmount === snapshot.ebBillAmount &&
          latest.ebBillDate === snapshot.ebBillDate &&
          latest.ebDueDate === snapshot.ebDueDate &&
          latest.ebStatus === snapshot.ebStatus &&
          latest.ebPaidDate === snapshot.ebPaidDate &&
          latest.prevReading1 === snapshot.prevReading1 &&
          latest.currReading1 === snapshot.currReading1 &&
          latest.prevReading2 === snapshot.prevReading2 &&
          latest.currReading2 === snapshot.currReading2 &&
          latest.waterRate === snapshot.waterRate &&
          latest.ebScreenshotUrl === snapshot.ebScreenshotUrl &&
          latest.waterScreenshotUrl === snapshot.waterScreenshotUrl;
        return {
          ...prev,
          [unitId]: {
            ...latest,
            isDirty: stillMatchesSnapshot ? false : true,
            errorMsg: null,
          },
        };
      });
      setUnitAutoSaveState((prev) => ({ ...prev, [unitId]: 'saved' }));
    },
    [
      isReadOnly,
      units,
      readingMapForMonth,
      resolveActiveTenantForUnit,
      billingMonth,
      onSaveUtilityReading,
      onSaveUtilityReadingsBatch,
    ]
  );

  const scheduleAutoSave = useCallback(
    (unitId: string) => {
      if (isReadOnly) return;
      const existingTimer = debounceTimersRef.current[unitId];
      if (existingTimer) {
        window.clearTimeout(existingTimer);
      }
      debounceTimersRef.current[unitId] = window.setTimeout(() => {
        void flushAutoSave(unitId);
      }, 1200);
    },
    [isReadOnly, flushAutoSave]
  );

  const updateDraft = (
    unit: Unit,
    patch: Partial<UnitMeterDraft>,
    markDirty = true
  ) => {
    setDrafts((prev) => {
      const base =
        prev[unit.unit_id] ||
        buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
      return {
        ...prev,
        [unit.unit_id]: {
          ...base,
          ...patch,
          isDirty: markDirty ? true : base.isDirty,
          errorMsg: patch.errorMsg !== undefined ? patch.errorMsg : null,
        },
      };
    });
    if (markDirty) {
      setUnitAutoSaveState((prev) =>
        prev[unit.unit_id] === 'saving'
          ? prev
          : { ...prev, [unit.unit_id]: 'idle' }
      );
      scheduleAutoSave(unit.unit_id);
    }
    setGlobalError(null);
  };

  const handleEbScreenshotUpload = async (
    e: React.ChangeEvent<HTMLInputElement>,
    unit: Unit
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const localUrl = URL.createObjectURL(file);
    setLocalPreviews((prev) => {
      if (prev[unit.unit_id]?.eb) {
        URL.revokeObjectURL(prev[unit.unit_id]!.eb!);
      }
      return {
        ...prev,
        [unit.unit_id]: { ...prev[unit.unit_id], eb: localUrl },
      };
    });
    const key = `${unit.unit_id}:eb`;
    setOcrBusyKey(key);
    updateDraft(unit, { errorMsg: null, ebOcrNote: null }, false);

    try {
      const shouldRunOcr = isGeminiOcrConfigured();
      const [uploadRes, ocrRes] = await Promise.all([
        uploadMeterReadingScreenshot(file, `unit-eb/${billingMonth}/${unit.unit_id}`)
          .then((url) => ({ ok: true as const, url }))
          .catch((err) => ({ ok: false as const, err })),
        shouldRunOcr
          ? (extractBillOrMeterWithGemini(file, 'eb_bill') as Promise<EbOcrResult>)
              .then((res) => ({ ok: true as const, res }))
              .catch(() => ({ ok: false as const }))
          : Promise.resolve({ ok: false as const }),
      ]);

      const patch: Partial<UnitMeterDraft> = {};
      let uploadErrorMsg: string | null = null;

      if (uploadRes.ok) {
        patch.ebScreenshotUrl = uploadRes.url;
        patch.ebOcrNote = '✓ Photo Uploaded';
      } else {
        uploadErrorMsg = formatErrorMessage(
          uploadRes.err,
          'Failed uploading EB photo to "meter-readings" bucket.'
        );
      }

      if (ocrRes.ok) {
        const res = ocrRes.res;
        const notes: string[] = [];
        if (typeof res.bill_amount === 'number' && !Number.isNaN(res.bill_amount)) {
          patch.ebBillAmount = String(res.bill_amount);
          notes.push(`OCR: ${formatINR(res.bill_amount)}`);
        }
        if (res.bill_date && res.bill_date.trim()) {
          patch.ebBillDate = res.bill_date.trim();
          notes.push(`Bill: ${res.bill_date.trim()}`);
        }
        if (res.due_date && res.due_date.trim()) {
          patch.ebDueDate = res.due_date.trim();
          notes.push(`Due: ${res.due_date.trim()}`);
        }
        if (res.rr_number) {
          notes.push(`RR: ${res.rr_number}`);
        }
        if (notes.length > 0) {
          patch.ebOcrNote = `✓ Photo Uploaded · ${notes.join(' · ')}`;
        }
      }

      if (uploadErrorMsg) {
        patch.errorMsg = uploadErrorMsg;
        setGlobalError(uploadErrorMsg);
      }

      updateDraft(
        unit,
        patch,
        Boolean(
          patch.ebBillAmount ||
            patch.ebBillDate ||
            patch.ebDueDate ||
            patch.ebScreenshotUrl
        )
      );
    } finally {
      setOcrBusyKey(null);
      e.target.value = '';
    }
  };

  const handleWaterMeterPhoto = async (
    e: React.ChangeEvent<HTMLInputElement>,
    unit: Unit,
    meterIndex: 1 | 2
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    const localUrl = URL.createObjectURL(file);
    setLocalPreviews((prev) => {
      if (prev[unit.unit_id]?.water) {
        URL.revokeObjectURL(prev[unit.unit_id]!.water!);
      }
      return {
        ...prev,
        [unit.unit_id]: { ...prev[unit.unit_id], water: localUrl },
      };
    });
    const key = `${unit.unit_id}:w${meterIndex}`;
    setOcrBusyKey(key);
    updateDraft(unit, { errorMsg: null, waterOcrNote: null }, false);

    try {
      const shouldRunOcr = isGeminiOcrConfigured();
      const [uploadRes, ocrRes] = await Promise.all([
        uploadMeterReadingScreenshot(
          file,
          `water-meter/${billingMonth}/${unit.unit_id}-m${meterIndex}`
        )
          .then((url) => ({ ok: true as const, url }))
          .catch((err) => ({ ok: false as const, err })),
        shouldRunOcr
          ? (
              extractBillOrMeterWithGemini(
                file,
                'water_meter'
              ) as Promise<WaterMeterOcrResult>
            )
              .then((res) => ({ ok: true as const, res }))
              .catch(() => ({ ok: false as const }))
          : Promise.resolve({ ok: false as const }),
      ]);

      const patch: Partial<UnitMeterDraft> = {};
      let uploadErrorMsg: string | null = null;

      if (uploadRes.ok) {
        patch.waterScreenshotUrl = uploadRes.url;
        patch.waterOcrNote = '✓ Photo Uploaded';
      } else {
        uploadErrorMsg = formatErrorMessage(
          uploadRes.err,
          'Failed uploading water meter photo to "meter-readings" bucket.'
        );
      }

      if (ocrRes.ok) {
        const res = ocrRes.res;
        if (typeof res.meter_reading === 'number' && !Number.isNaN(res.meter_reading)) {
          if (meterIndex === 1) {
            patch.currReading1 = String(res.meter_reading);
          } else {
            patch.currReading2 = String(res.meter_reading);
          }
          patch.waterOcrNote = `✓ Photo Uploaded · Meter #${meterIndex}: ${res.meter_reading}`;
        }
      }

      if (uploadErrorMsg) {
        patch.errorMsg = uploadErrorMsg;
        setGlobalError(uploadErrorMsg);
      }

      updateDraft(
        unit,
        patch,
        Boolean(patch.currReading1 || patch.currReading2 || patch.waterScreenshotUrl)
      );
    } finally {
      setOcrBusyKey(null);
      e.target.value = '';
    }
  };

  const buildRecordsFromBulkReviewItems = useCallback(
    (
      itemsToApply: BulkReviewItem[],
      options?: { allowLowConfidenceOverride?: boolean }
    ): {
      records: UtilityReading[];
      appliedIds: Set<string>;
      validationWarnings: Record<string, string>;
    } => {
      const grouped = new Map<string, BulkReviewItem[]>();
      const validationWarnings: Record<string, string> = {};

      itemsToApply.forEach((item) => {
        if (!item.uploadedUrl || item.status === 'error') return;
        const parsed = parseBulkAssignTarget(item.assignTarget);
        if (!parsed) return;
        const arr = grouped.get(parsed.unitId) || [];
        arr.push(item);
        grouped.set(parsed.unitId, arr);
      });

      const records: UtilityReading[] = [];
      const appliedIds = new Set<string>();

      grouped.forEach((unitItems, unitId) => {
        const unit = units.find((u) => u.unit_id === unitId);
        if (!unit) return;

        const existing = readingMapForMonth.get(unitId) || null;
        const draft =
          draftsRef.current[unitId] ||
          buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
        const activeTenant = resolveActiveTenantForUnit(unit);
        const hasMeter2 = Boolean(unit.water_rr_number2);

        const isRateCustom = Boolean(
          draft.waterRateCustom ??
            existing?.water_rate_custom ??
            activeTenant?.water_rate_custom
        );
        const rawRateSource =
          draft.waterRate.trim() !== ''
            ? draft.waterRate
            : activeTenant?.water_charge ??
              existing?.water_rate ??
              DEFAULT_WATER_RATE;

        let ebBill = Math.max(0, Number(draft.ebBillAmount) || existing?.eb_bill_amount || 0);
        let ebBillDate = draft.ebBillDate.trim() || existing?.eb_bill_date || '';
        let ebDueDate = draft.ebDueDate.trim() || existing?.eb_due_date || '';
        let ebUrl = draft.ebScreenshotUrl || existing?.eb_screenshot_url || '';

        let prev1 = Number(draft.prevReading1) || existing?.prev_reading_1 || 0;
        let curr1 = Number(draft.currReading1) || existing?.curr_reading_1 || 0;
        let prev2 = hasMeter2
          ? Number(draft.prevReading2) || existing?.prev_reading_2 || 0
          : 0;
        let curr2 = hasMeter2
          ? Number(draft.currReading2) || existing?.curr_reading_2 || 0
          : 0;
        let waterUrl = draft.waterScreenshotUrl || existing?.water_screenshot_url || '';

        let unitHasAppliedItem = false;

        unitItems.forEach((item) => {
          const parsed = parseBulkAssignTarget(item.assignTarget);
          if (!parsed) return;

          if (parsed.kind === 'eb') {
            ebUrl = item.uploadedUrl;
            const canApplyEbNumeric =
              !item.lowConfidence || Boolean(options?.allowLowConfidenceOverride);
            if (canApplyEbNumeric) {
              const billStr = item.ebBillAmountInput.trim();
              if (billStr !== '') {
                const billVal = Number(billStr);
                if (Number.isFinite(billVal) && billVal >= 0) {
                  ebBill = billVal;
                }
              }
              if (item.ebBillDateInput.trim()) {
                ebBillDate = item.ebBillDateInput.trim();
              }
              if (item.ebDueDateInput.trim()) {
                ebDueDate = item.ebDueDateInput.trim();
              }
            }
            appliedIds.add(item.localId);
            unitHasAppliedItem = true;
          } else {
            waterUrl = item.uploadedUrl;
            const readingStr = item.waterReadingInput.trim();
            const canApplyNumeric =
              readingStr !== '' &&
              (!item.lowConfidence || Boolean(options?.allowLowConfidenceOverride));
            if (canApplyNumeric) {
              const val = Number(readingStr);
              if (Number.isFinite(val) && val >= 0) {
                if (parsed.kind === 'water1') {
                  if (val < prev1) {
                    validationWarnings[item.localId] =
                      `Reading (${val}) is lower than opening (${prev1}) — photo saved, please verify digits.`;
                  } else {
                    curr1 = val;
                  }
                } else if (parsed.kind === 'water2') {
                  if (val < prev2) {
                    validationWarnings[item.localId] =
                      `Reading (${val}) is lower than opening #2 (${prev2}) — photo saved, please verify digits.`;
                  } else {
                    curr2 = val;
                  }
                }
              }
            }
            appliedIds.add(item.localId);
            unitHasAppliedItem = true;
          }
        });

        if (!unitHasAppliedItem) return;

        const bulkWaterCalc = computeWaterConsumptionAndCost({
          prev1,
          curr1,
          prev2,
          curr2,
          hasMeter2,
          waterRate: rawRateSource,
          waterRateCustom: isRateCustom,
        });

        records.push({
          id:
            existing?.id ||
            `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
          property_id: unit.property_id,
          unit_id: unit.unit_id,
          tenant_id: activeTenant?.id ?? null,
          billing_month: billingMonth,
          eb_bill_amount: ebBill,
          eb_bill_date: ebBillDate || null,
          eb_due_date: ebDueDate || null,
          eb_status: draft.ebStatus,
          eb_paid_date:
            draft.ebStatus === 'Paid'
              ? draft.ebPaidDate || new Date().toISOString().slice(0, 10)
              : null,
          eb_screenshot_url: ebUrl,
          eb_paid_to_owner: false,
          prev_reading_1: prev1,
          curr_reading_1: curr1,
          prev_reading_2: prev2,
          curr_reading_2: curr2,
          net_consumption: bulkWaterCalc.netLiters,
          water_rate: bulkWaterCalc.waterRate,
          water_rate_custom: isRateCustom,
          water_bill_amount: bulkWaterCalc.waterCost,
          water_screenshot_url: waterUrl,
          captured_at: new Date().toISOString(),
        });
      });

      return { records, appliedIds, validationWarnings };
    },
    [
      units,
      readingMapForMonth,
      billingMonth,
      utilityReadings,
      tenants,
      resolveActiveTenantForUnit,
    ]
  );

  const persistRecordsAndSyncDrafts = useCallback(
    async (recordsToSave: UtilityReading[]): Promise<boolean> => {
      if (recordsToSave.length === 0) return true;
      let ok = true;
      if (onSaveUtilityReadingsBatch) {
        const res = await onSaveUtilityReadingsBatch(recordsToSave);
        ok = res !== false;
      } else if (onSaveUtilityReading) {
        for (const rec of recordsToSave) {
          const res = await onSaveUtilityReading(
            rec,
            !readingMapForMonth.has(rec.unit_id),
            { silent: true }
          );
          if (res === false) {
            ok = false;
            break;
          }
        }
      }

      if (!ok) return false;

      setDrafts((prev) => {
        const next = { ...prev };
        recordsToSave.forEach((rec) => {
          const unit = units.find((u) => u.unit_id === rec.unit_id);
          const cur =
            next[rec.unit_id] ||
            (unit
              ? buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants)
              : undefined);
          if (!cur) return;
          next[rec.unit_id] = {
            ...cur,
            ebBillAmount: String(rec.eb_bill_amount),
            ebBillDate: rec.eb_bill_date || cur.ebBillDate,
            ebDueDate: rec.eb_due_date || cur.ebDueDate,
            ebStatus: rec.eb_status === 'Paid' ? 'Paid' : cur.ebStatus,
            ebPaidDate: rec.eb_paid_date || cur.ebPaidDate,
            ebScreenshotUrl: rec.eb_screenshot_url || cur.ebScreenshotUrl,
            prevReading1: String(rec.prev_reading_1),
            currReading1: String(rec.curr_reading_1),
            prevReading2: String(rec.prev_reading_2),
            currReading2: String(rec.curr_reading_2),
            waterRate: String(rec.water_rate),
            waterScreenshotUrl: rec.water_screenshot_url || cur.waterScreenshotUrl,
            isDirty: false,
            errorMsg: null,
          };
        });
        return next;
      });

      setUnitAutoSaveState((prev) => {
        const next = { ...prev };
        recordsToSave.forEach((rec) => {
          next[rec.unit_id] = 'saved';
        });
        return next;
      });

      return true;
    },
    [
      onSaveUtilityReadingsBatch,
      onSaveUtilityReading,
      readingMapForMonth,
      units,
      billingMonth,
      utilityReadings,
      tenants,
    ]
  );

  const handleBulkPhotoUpload = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const fileList = e.target.files;
    if (!fileList || fileList.length === 0 || isReadOnly || isBulkProcessing) {
      return;
    }
    const files: File[] = Array.from(fileList);
    e.target.value = '';

    setGlobalError(null);
    setSavedToast(null);

    // Revoke previous batch object URLs cleanly
    bulkThumbUrlsRef.current.forEach((u) => URL.revokeObjectURL(u));
    bulkThumbUrlsRef.current = [];

    const initialItems: BulkReviewItem[] = files.map((file, idx) => {
      const thumb = URL.createObjectURL(file);
      bulkThumbUrlsRef.current.push(thumb);
      return {
        localId: `bulk-${Date.now()}-${idx}`,
        fileName: file.name,
        thumbnailUrl: thumb,
        uploadedUrl: '',
        status: 'processing',
        photoKind: 'unknown',
        assignTarget: '',
        detectedSerialOrRr: '',
        detectedAccountId: '',
        handwrittenFloorHint: '',
        lowConfidence: false,
        confidenceReason: 'Uploading & analyzing...',
        ocrSkipped: false,
        waterReadingInput: '',
        ebBillAmountInput: '',
        ebBillDateInput: '',
        ebDueDateInput: '',
        dirtyInModal: false,
      };
    });

    setBulkItems(initialItems);
    setBulkProgress({ done: 0, total: files.length });
    setIsBulkProcessing(true);
    setShowBulkReviewModal(true);

    const candidateUnits: BulkMeterUnitCandidate[] = propertyUnits.map((u) => {
      const prop = properties.find((p) => p.property_id === u.property_id);
      const activeT = resolveActiveTenantForUnit(u);
      return {
        id: u.unit_id,
        unit_name: getUnitDisplayName(
          u,
          tenants,
          getUnitOriginalName(u) || u.unit_name
        ),
        property_name: prop?.property_name,
        floor: u.floor,
        tenant_name: activeT?.full_name || '',
        eb_rr_number: u.eb_rr_number || '',
        eb_account_number: u.eb_account_number || '',
        water_rr_number_1: u.water_rr_number || '',
        water_rr_number_2: u.water_rr_number2 || '',
      };
    });

    const ocrConfigured = isGeminiOcrConfigured();
    const processedResults: BulkReviewItem[] = [...initialItems];
    let doneCount = 0;

    const processSingleIndex = async (idx: number) => {
      const file = files[idx];
      const baseItem = initialItems[idx];

      let compressed = file;
      try {
        compressed = await compressImageForUpload(file);
      } catch {
        compressed = file;
      }

      const [uploadRes, visionRes] = await Promise.all([
        uploadMeterReadingScreenshot(
          compressed,
          `bulk/${billingMonth}/${selectedPropertyId === 'ALL' ? 'all-houses' : selectedPropertyId}`
        )
          .then((url) => ({ ok: true as const, url }))
          .catch((err) => ({ ok: false as const, err })),
        ocrConfigured
          ? analyzeBulkMeterPhotoWithGemini(compressed, candidateUnits)
              .then((res) => ({ ok: true as const, res }))
              .catch((err) => ({ ok: false as const, err }))
          : Promise.resolve({ ok: false as const, skipped: true as const }),
      ]);

      let nextItem: BulkReviewItem = { ...baseItem };

      if (!uploadRes.ok) {
        nextItem = {
          ...nextItem,
          status: 'error',
          errorMsg: formatErrorMessage(
            uploadRes.err,
            'Failed uploading image to "meter-readings" bucket.'
          ),
        };
      } else {
        nextItem.uploadedUrl = uploadRes.url;
      }

      if (visionRes.ok) {
        const vr = visionRes.res;
        let assignTarget: BulkAssignTarget = '';
        if (vr.matched_unit_id) {
          if (vr.photo_kind === 'eb_bill') {
            assignTarget = `eb:${vr.matched_unit_id}`;
          } else if (vr.photo_kind === 'water_meter') {
            assignTarget = `${
              vr.matched_water_meter_slot === 2 ? 'water2' : 'water1'
            }:${vr.matched_unit_id}`;
          }
        }

        nextItem = {
          ...nextItem,
          photoKind: vr.photo_kind,
          assignTarget,
          detectedSerialOrRr: vr.detected_serial_or_rr,
          detectedAccountId: vr.detected_account_id,
          handwrittenFloorHint: vr.handwritten_floor_hint,
          lowConfidence: vr.low_confidence,
          confidenceReason: vr.confidence_reason,
          ocrSkipped: false,
          waterReadingInput:
            vr.water_odometer_reading !== null
              ? String(vr.water_odometer_reading)
              : '',
          ebBillAmountInput:
            vr.eb_bill_amount !== null ? String(vr.eb_bill_amount) : '',
          ebBillDateInput: vr.eb_bill_date || '',
          ebDueDateInput: vr.eb_due_date || '',
        };
      } else {
        nextItem = {
          ...nextItem,
          ocrSkipped: true,
          lowConfidence: true,
          confidenceReason: ocrConfigured
            ? 'OCR could not auto-read this photo — select unit & type digits manually.'
            : 'Manual assignment (Gemini OCR key not configured).',
        };
      }

      if (nextItem.status !== 'error') {
        nextItem.status =
          nextItem.assignTarget && !nextItem.lowConfidence
            ? 'needs_review'
            : 'needs_review';
      }

      processedResults[idx] = nextItem;
      doneCount += 1;
      setBulkProgress({ done: doneCount, total: files.length });
      setBulkItems((prev) =>
        prev.map((p) => (p.localId === nextItem.localId ? nextItem : p))
      );
    };

    // Process up to 3 photos concurrently for fast throughput without rate-limit spikes
    const concurrency = 3;
    let cursor = 0;
    const workers = Array.from(
      { length: Math.min(concurrency, files.length) },
      async () => {
        while (cursor < files.length) {
          const myIdx = cursor++;
          await processSingleIndex(myIdx);
        }
      }
    );
    await Promise.all(workers);

    // Auto-save all matched items immediately to Supabase utility_readings
    const { records, appliedIds, validationWarnings } =
      buildRecordsFromBulkReviewItems(processedResults, {
        allowLowConfidenceOverride: false,
      });

    let batchSaveOk = true;
    if (records.length > 0) {
      batchSaveOk = await persistRecordsAndSyncDrafts(records);
      if (!batchSaveOk) {
        setGlobalError(
          'Uploaded photos, but failed auto-saving matched readings to Supabase. Click Save All Reviewed Changes to retry.'
        );
      }
    }

    setBulkItems((prev) =>
      prev.map((item) => {
        if (item.status === 'error') return item;
        const warning = validationWarnings[item.localId];
        if (batchSaveOk && appliedIds.has(item.localId)) {
          return {
            ...item,
            status: item.lowConfidence || warning ? 'needs_review' : 'saved',
            confidenceReason: warning || item.confidenceReason,
            dirtyInModal: false,
          };
        }
        return { ...item, status: 'needs_review' };
      })
    );

    if (records.length > 0 && batchSaveOk) {
      setSavedToast(
        `Bulk uploaded ${files.length} photo(s) and auto-saved ${records.length} unit reading(s) to Supabase.`
      );
      window.setTimeout(() => setSavedToast(null), 5000);
    }

    setIsBulkProcessing(false);
  };

  const updateBulkItemField = (
    localId: string,
    patch: Partial<BulkReviewItem>
  ) => {
    setBulkItems((prev) =>
      prev.map((item) =>
        item.localId === localId
          ? {
              ...item,
              ...patch,
              dirtyInModal: true,
              status: item.status === 'error' ? 'error' : 'needs_review',
            }
          : item
      )
    );
  };

  const handleApplySingleBulkItem = async (item: BulkReviewItem) => {
    if (isReadOnly || isBulkSavingModal || !item.uploadedUrl || !item.assignTarget) {
      return;
    }
    setIsBulkSavingModal(true);
    try {
      const { records, validationWarnings } = buildRecordsFromBulkReviewItems(
        [item],
        { allowLowConfidenceOverride: true }
      );
      if (records.length === 0) return;
      const ok = await persistRecordsAndSyncDrafts(records);
      if (!ok) {
        setGlobalError('Failed saving photo assignment to Supabase. Please retry.');
        return;
      }
      const warning = validationWarnings[item.localId];
      setBulkItems((prev) =>
        prev.map((cur) =>
          cur.localId === item.localId
            ? {
                ...cur,
                status: warning ? 'needs_review' : 'saved',
                lowConfidence: Boolean(warning),
                confidenceReason: warning || cur.confidenceReason,
                dirtyInModal: false,
              }
            : cur
        )
      );
      setSavedToast(`Saved ${item.fileName} to unit readings.`);
      window.setTimeout(() => setSavedToast(null), 4000);
    } finally {
      setIsBulkSavingModal(false);
    }
  };

  const handleSaveAllBulkReviewItems = async () => {
    if (isReadOnly || isBulkSavingModal) return;
    const candidates = bulkItems.filter(
      (i) => i.uploadedUrl && i.assignTarget && i.status !== 'error'
    );
    if (candidates.length === 0) {
      setShowBulkReviewModal(false);
      return;
    }
    setIsBulkSavingModal(true);
    try {
      const { records, appliedIds, validationWarnings } =
        buildRecordsFromBulkReviewItems(candidates, {
          allowLowConfidenceOverride: true,
        });
      if (records.length === 0) {
        setShowBulkReviewModal(false);
        return;
      }
      const ok = await persistRecordsAndSyncDrafts(records);
      if (!ok) {
        setGlobalError(
          'Failed saving reviewed meter readings to Supabase. Please check and retry.'
        );
        return;
      }
      setBulkItems((prev) =>
        prev.map((cur) => {
          if (!appliedIds.has(cur.localId)) return cur;
          const warning = validationWarnings[cur.localId];
          return {
            ...cur,
            status: warning ? 'needs_review' : 'saved',
            lowConfidence: Boolean(warning),
            confidenceReason: warning || cur.confidenceReason,
            dirtyInModal: false,
          };
        })
      );
      setSavedToast(
        `Saved ${records.length} unit reading(s) from Bulk Photo Review.`
      );
      window.setTimeout(() => setSavedToast(null), 5000);
      setShowBulkReviewModal(false);
    } finally {
      setIsBulkSavingModal(false);
    }
  };

  const dirtyUnits = useMemo(
    () =>
      filteredUnits.filter((u) => drafts[u.unit_id]?.isDirty),
    [filteredUnits, drafts]
  );

  const pendingUnits = useMemo(
    () =>
      filteredUnits.filter((u) => !readingMapForMonth.has(u.unit_id)),
    [filteredUnits, readingMapForMonth]
  );

  const unitsToSave = useMemo(() => {
    if (dirtyUnits.length > 0) return dirtyUnits;
    if (pendingUnits.length > 0) return pendingUnits;
    return filteredUnits;
  }, [dirtyUnits, pendingUnits, filteredUnits]);

  const handleSaveAll = async () => {
    if (isReadOnly || unitsToSave.length === 0 || isSavingReadings) return;
    setGlobalError(null);
    setSavedToast(null);

    const invalidUnits: Array<{ unit: Unit; message: string }> = [];
    const recordsToSave: UtilityReading[] = [];

    for (const unit of unitsToSave) {
      const pendingTimer = debounceTimersRef.current[unit.unit_id];
      if (pendingTimer) {
        window.clearTimeout(pendingTimer);
        delete debounceTimersRef.current[unit.unit_id];
      }

      const draft =
        drafts[unit.unit_id] ||
        buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
      const existing = readingMapForMonth.get(unit.unit_id) || null;
      const activeTenant = resolveActiveTenantForUnit(unit);

      const hasMeter2 = Boolean(unit.water_rr_number2);
      const isRateCustom = Boolean(
        draft.waterRateCustom ??
          existing?.water_rate_custom ??
          activeTenant?.water_rate_custom
      );
      const rawRateSource =
        draft.waterRate.trim() !== ''
          ? draft.waterRate
          : activeTenant?.water_charge ??
            existing?.water_rate ??
            DEFAULT_WATER_RATE;

      const prev1Num = Number(draft.prevReading1) || 0;
      const curr1Num = Number(draft.currReading1) || 0;
      const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
      const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

      if (curr1Num < prev1Num) {
        invalidUnits.push({
          unit,
          message: `Water Meter #1 closing (${curr1Num}) cannot be less than opening (${prev1Num}).`,
        });
        continue;
      }
      if (hasMeter2 && curr2Num < prev2Num) {
        invalidUnits.push({
          unit,
          message: `Water Meter #2 closing (${curr2Num}) cannot be less than opening (${prev2Num}).`,
        });
        continue;
      }

      const waterCalc = computeWaterConsumptionAndCost({
        prev1: prev1Num,
        curr1: curr1Num,
        prev2: prev2Num,
        curr2: curr2Num,
        hasMeter2,
        waterRate: rawRateSource,
        waterRateCustom: isRateCustom,
      });

      recordsToSave.push({
        id:
          existing?.id ||
          `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
        property_id: unit.property_id,
        unit_id: unit.unit_id,
        tenant_id: activeTenant?.id ?? null,
        billing_month: billingMonth,
        eb_bill_amount: Math.max(0, Number(draft.ebBillAmount) || 0),
        eb_bill_date: draft.ebBillDate.trim() || null,
        eb_due_date: draft.ebDueDate.trim() || null,
        eb_status: draft.ebStatus,
        eb_paid_date:
          draft.ebStatus === 'Paid'
            ? draft.ebPaidDate || new Date().toISOString().slice(0, 10)
            : null,
        eb_screenshot_url: draft.ebScreenshotUrl || existing?.eb_screenshot_url || '',
        eb_paid_to_owner: false,
        prev_reading_1: prev1Num,
        curr_reading_1: curr1Num,
        prev_reading_2: prev2Num,
        curr_reading_2: curr2Num,
        net_consumption: waterCalc.netLiters,
        water_rate: waterCalc.waterRate,
        water_rate_custom: isRateCustom,
        water_bill_amount: waterCalc.waterCost,
        water_screenshot_url:
          draft.waterScreenshotUrl || existing?.water_screenshot_url || '',
        captured_at: new Date().toISOString(),
      });
    }

    if (invalidUnits.length > 0) {
      setDrafts((prev) => {
        const next = { ...prev };
        invalidUnits.forEach(({ unit, message }) => {
          const cur =
            next[unit.unit_id] ||
            buildInitialDraftForUnit(unit, billingMonth, utilityReadings);
          next[unit.unit_id] = { ...cur, errorMsg: message };
        });
        return next;
      });
      setGlobalError(
        `Please fix reading errors in ${invalidUnits
          .map((i) => getUnitDisplayName(i.unit, tenants))
          .join(', ')} before saving.`
      );
      unitCardRefs.current[invalidUnits[0].unit.unit_id]?.scrollIntoView({
        behavior: 'smooth',
        block: 'center',
      });
      return;
    }

    setIsSavingReadings(true);
    try {
      let ok = true;
      if (onSaveUtilityReadingsBatch) {
        const res = await onSaveUtilityReadingsBatch(recordsToSave);
        ok = res !== false;
      } else if (onSaveUtilityReading) {
        for (const rec of recordsToSave) {
          const res = await onSaveUtilityReading(
            rec,
            !readingMapForMonth.has(rec.unit_id)
          );
          if (res === false) {
            ok = false;
            break;
          }
        }
      }

      if (!ok) {
        setGlobalError(
          'Failed saving utility readings to Supabase. Your edits are preserved — check the error alert and retry.'
        );
        return;
      }

      setDrafts((prev) => {
        const next = { ...prev };
        recordsToSave.forEach((rec) => {
          if (next[rec.unit_id]) {
            next[rec.unit_id] = {
              ...next[rec.unit_id],
              isDirty: false,
              errorMsg: null,
            };
          }
        });
        return next;
      });

      const nextStatus: Record<string, 'saved'> = {};
      recordsToSave.forEach((rec) => {
        nextStatus[rec.unit_id] = 'saved';
      });
      setUnitAutoSaveState((prev) => ({ ...prev, ...nextStatus }));

      const totalEb = recordsToSave.reduce((sum, r) => sum + r.eb_bill_amount, 0);
      const totalWater = recordsToSave.reduce(
        (sum, r) => sum + r.water_bill_amount,
        0
      );

      setSavedToast(
        `Saved ${recordsToSave.length} unit${
          recordsToSave.length === 1 ? '' : 's'
        } for ${formatBillingMonthLabel(billingMonth)} (EB: ${formatINR(
          totalEb
        )}, Water: ${formatINR(totalWater)}).`
      );
      window.setTimeout(() => setSavedToast(null), 5000);
    } finally {
      setIsSavingReadings(false);
    }
  };

  const monthReadings = useMemo(
    () =>
      utilityReadings.filter((r) => {
        if (r.billing_month !== billingMonth) return false;
        if (selectedPropertyId !== 'ALL' && r.property_id !== selectedPropertyId) {
          return false;
        }
        return true;
      }),
    [utilityReadings, billingMonth, selectedPropertyId]
  );

  const handleSaveSingleUnit = async (unit: Unit) => {
    if (isReadOnly || isSavingReadings) return;
    const pendingTimer = debounceTimersRef.current[unit.unit_id];
    if (pendingTimer) {
      window.clearTimeout(pendingTimer);
      delete debounceTimersRef.current[unit.unit_id];
    }
    setGlobalError(null);
    setSavedToast(null);
    const draft =
      drafts[unit.unit_id] ||
      buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
    const existing = readingMapForMonth.get(unit.unit_id) || null;
    const activeTenant = resolveActiveTenantForUnit(unit);

    const hasMeter2 = Boolean(unit.water_rr_number2);
    const isRateCustom = Boolean(
      draft.waterRateCustom ??
        existing?.water_rate_custom ??
        activeTenant?.water_rate_custom
    );
    const rawRateSource =
      draft.waterRate.trim() !== ''
        ? draft.waterRate
        : activeTenant?.water_charge ??
          existing?.water_rate ??
          DEFAULT_WATER_RATE;
    const prev1Num = Number(draft.prevReading1) || 0;
    const curr1Num = Number(draft.currReading1) || 0;
    const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
    const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

    if (curr1Num < prev1Num) {
      updateDraft(
        unit,
        {
          errorMsg: `Water Meter #1 closing (${curr1Num}) cannot be less than opening (${prev1Num}).`,
        },
        false
      );
      return;
    }
    if (hasMeter2 && curr2Num < prev2Num) {
      updateDraft(
        unit,
        {
          errorMsg: `Water Meter #2 current (${curr2Num}) cannot be less than previous (${prev2Num}).`,
        },
        false
      );
      return;
    }

    const waterCalc = computeWaterConsumptionAndCost({
      prev1: prev1Num,
      curr1: curr1Num,
      prev2: prev2Num,
      curr2: curr2Num,
      hasMeter2,
      waterRate: rawRateSource,
      waterRateCustom: isRateCustom,
    });

    const rec: UtilityReading = {
      id:
        existing?.id ||
        `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
      property_id: unit.property_id,
      unit_id: unit.unit_id,
      tenant_id: activeTenant?.id ?? null,
      billing_month: billingMonth,
      eb_bill_amount: Math.max(0, Number(draft.ebBillAmount) || 0),
      eb_bill_date: draft.ebBillDate.trim() || null,
      eb_due_date: draft.ebDueDate.trim() || null,
      eb_status: draft.ebStatus,
      eb_paid_date:
        draft.ebStatus === 'Paid'
          ? draft.ebPaidDate || new Date().toISOString().slice(0, 10)
          : null,
      eb_screenshot_url: draft.ebScreenshotUrl || existing?.eb_screenshot_url || '',
      eb_paid_to_owner: false,
      prev_reading_1: prev1Num,
      curr_reading_1: curr1Num,
      prev_reading_2: prev2Num,
      curr_reading_2: curr2Num,
      net_consumption: waterCalc.netLiters,
      water_rate: waterCalc.waterRate,
      water_rate_custom: isRateCustom,
      water_bill_amount: waterCalc.waterCost,
      water_screenshot_url:
        draft.waterScreenshotUrl || existing?.water_screenshot_url || '',
      captured_at: new Date().toISOString(),
    };

    setIsSavingReadings(true);
    try {
      let ok = true;
      if (onSaveUtilityReading) {
        const res = await onSaveUtilityReading(rec, !existing);
        ok = res !== false;
      } else if (onSaveUtilityReadingsBatch) {
        const res = await onSaveUtilityReadingsBatch([rec]);
        ok = res !== false;
      }

      const displayUnitName = getUnitDisplayName(unit, tenants);
      if (!ok) {
        setGlobalError(
          `Failed saving ${displayUnitName} readings to Supabase. Your edits are preserved — check the error alert and retry.`
        );
        return;
      }

      updateDraft(unit, { isDirty: false, errorMsg: null }, false);
      setDrafts((prev) => ({
        ...prev,
        [unit.unit_id]: {
          ...(prev[unit.unit_id] || draft),
          isDirty: false,
          errorMsg: null,
        },
      }));
      setUnitAutoSaveState((prev) => ({ ...prev, [unit.unit_id]: 'saved' }));
      setSavedToast(
        `Saved ${displayUnitName} for ${formatBillingMonthLabel(billingMonth)} (EB: ${formatINR(
          rec.eb_bill_amount
        )}, Water: ${formatINR(rec.water_bill_amount)}).`
      );
      window.setTimeout(() => setSavedToast(null), 5000);
    } finally {
      setIsSavingReadings(false);
    }
  };

  const selectedHouseObj = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? null
        : properties.find((p) => p.property_id === selectedPropertyId) || null,
    [properties, selectedPropertyId]
  );

  const exportGeneralMeterConfigs = useMemo(() => {
    const targetHouses =
      selectedPropertyId === 'ALL'
        ? properties
        : selectedHouseObj
          ? [selectedHouseObj]
          : [];
    const items: Array<{ key: string; propertyId: string; label: string; rr: string }> = [];
    targetHouses.forEach((h) => {
      if (h.water_rr_number && h.water_rr_number.trim()) {
        items.push({
          key: `${h.property_id}:gen1`,
          propertyId: h.property_id,
          label: `${h.property_name} — General Water Meter`,
          rr: h.water_rr_number.trim(),
        });
      }
      if (h.water_rr_number2 && h.water_rr_number2.trim()) {
        items.push({
          key: `${h.property_id}:gen2`,
          propertyId: h.property_id,
          label: `${h.property_name} — General Water Meter #2`,
          rr: h.water_rr_number2.trim(),
        });
      }
    });
    return items;
  }, [properties, selectedPropertyId, selectedHouseObj]);

  const waterExportPayload = useMemo<WaterReadingExportPayload>(() => {
    let totalLiters = 0;
    let totalAmount = 0;
    const groups: WaterReadingRegisterGroup[] = [];

    const appendUnitGroup = (unit: Unit) => {
      const prop = properties.find((p) => p.property_id === unit.property_id);
      const draft =
        drafts[unit.unit_id] ||
        buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
      const existing = readingMapForMonth.get(unit.unit_id) || null;
      const activeTenant = resolveActiveTenantForUnit(unit);
      const isRateCustom = Boolean(
        draft.waterRateCustom ??
          existing?.water_rate_custom ??
          activeTenant?.water_rate_custom
      );
      const rawRateSource =
        draft.waterRate.trim() !== ''
          ? draft.waterRate
          : activeTenant?.water_charge ??
            existing?.water_rate ??
            DEFAULT_WATER_RATE;

      const p1 = Number(draft.prevReading1) || 0;
      const c1 = Number(draft.currReading1) || 0;
      const hasM2 = Boolean(unit.water_rr_number2);
      const p2 = hasM2 ? Number(draft.prevReading2) || 0 : 0;
      const c2 = hasM2 ? Number(draft.currReading2) || 0 : 0;
      const waterCalc = computeWaterConsumptionAndCost({
        prev1: p1,
        curr1: c1,
        prev2: p2,
        curr2: c2,
        hasMeter2: hasM2,
        waterRate: rawRateSource,
        waterRateCustom: isRateCustom,
      });
      const rate = waterCalc.waterRate;
      const l1 = waterCalc.liters1;
      const amt1 = Math.round(l1 * rate);
      const l2 = waterCalc.liters2;
      const amt2 = hasM2 ? Math.round(l2 * rate) : 0;

      totalLiters += waterCalc.netLiters;
      totalAmount += waterCalc.waterCost;

      const tenantOrVacant = getUnitDisplayName(
        unit,
        tenants,
        `${getUnitOriginalName(unit) || unit.unit_name} (Vacant)`
      );
      const unitDetails = [
        selectedPropertyId === 'ALL' ? prop?.property_name : null,
        unit.floor,
        getUnitOriginalName(unit) &&
        getUnitOriginalName(unit).toLowerCase() !== tenantOrVacant.toLowerCase()
          ? getUnitOriginalName(unit)
          : unit.unit_type,
      ]
        .filter(Boolean)
        .join(' · ');

      const meters: WaterReadingRegisterGroup['meters'] = [
        {
          meterSlNo: unit.water_rr_number || 'N/A',
          opening: p1,
          closing: c1,
          totalLiters: l1,
          amount: amt1,
        },
      ];
      if (hasM2) {
        meters.push({
          meterSlNo: unit.water_rr_number2 || 'N/A',
          opening: p2,
          closing: c2,
          totalLiters: l2,
          amount: amt2,
        });
      }

      groups.push({
        unitHeader: `${tenantOrVacant} (${unitDetails})`,
        meters,
      });
    };

    const appendGeneralMeterGroup = (gm: {
      key: string;
      propertyId: string;
      label: string;
      rr: string;
    }) => {
      const gmDraft = generalMeterDrafts[gm.key];
      const hasValues =
        gmDraft &&
        gmDraft.opening.trim() !== '' &&
        gmDraft.closing.trim() !== '';
      const openVal = hasValues ? Number(gmDraft.opening) : null;
      const closeVal = hasValues ? Number(gmDraft.closing) : null;
      const gmLiters =
        openVal !== null &&
        closeVal !== null &&
        Number.isFinite(openVal) &&
        Number.isFinite(closeVal)
          ? Math.max(0, closeVal - openVal)
          : null;
      const gmAmt = gmLiters !== null ? Math.round(gmLiters * 0.25) : null;
      if (gmLiters !== null) totalLiters += gmLiters;
      if (gmAmt !== null) totalAmount += gmAmt;

      groups.push({
        unitHeader: gm.label,
        isGeneral: true,
        meters: [
          {
            meterSlNo: gm.rr,
            opening: openVal,
            closing: closeVal,
            totalLiters: gmLiters,
            amount: gmAmt,
          },
        ],
      });
    };

    const sortUnitsAsc = (list: Unit[]) =>
      [...list].sort((a, b) => {
        const floorDiff = getFloorOrder(a.floor) - getFloorOrder(b.floor);
        if (floorDiff !== 0) return floorDiff;
        return a.unit_name.localeCompare(b.unit_name);
      });

    if (selectedPropertyId === 'ALL') {
      const propIds = new Set<string>([
        ...properties.map((p) => p.property_id),
        ...filteredUnits.map((u) => u.property_id),
      ]);
      propIds.forEach((propId) => {
        const houseUnits = sortUnitsAsc(
          filteredUnits.filter((u) => u.property_id === propId)
        );
        const houseGeneral = exportGeneralMeterConfigs.filter(
          (gm) => gm.propertyId === propId
        );
        if (houseUnits.length === 0 && houseGeneral.length === 0) return;

        const propObj = properties.find((p) => p.property_id === propId);
        groups.push({
          unitHeader: propObj?.property_name || propId,
          isHouseHeader: true,
          meters: [],
        });

        houseUnits.forEach(appendUnitGroup);
        houseGeneral.forEach(appendGeneralMeterGroup);
      });
    } else {
      sortUnitsAsc(filteredUnits).forEach(appendUnitGroup);
      exportGeneralMeterConfigs.forEach(appendGeneralMeterGroup);
    }

    return {
      billingMonth,
      houseTitle: selectedHouseObj?.property_name || 'All Houses',
      groups,
      totalLiters,
      totalAmount,
    };
  }, [
    filteredUnits,
    properties,
    drafts,
    billingMonth,
    utilityReadings,
    tenants,
    readingMapForMonth,
    resolveActiveTenantForUnit,
    selectedPropertyId,
    selectedHouseObj,
    exportGeneralMeterConfigs,
    generalMeterDrafts,
  ]);

  const handleDownloadWaterReadingPng = async () => {
    if (isExportingPng) return;
    setIsExportingPng(true);
    try {
      const blob = await renderWaterReadingSheetPngBlob(waterExportPayload);
      if (!blob) {
        setGlobalError('Could not generate Water Reading PNG. Please retry.');
        return;
      }
      const fileName = buildWaterReadingFileName(
        billingMonth,
        waterExportPayload.houseTitle,
        'png'
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setSavedToast(`Downloaded ${fileName}`);
    } finally {
      setIsExportingPng(false);
    }
  };

  const handleDownloadWaterReadingPdf = () => {
    exportWaterReadingSheetPdf(waterExportPayload);
    const fileName = buildWaterReadingFileName(
      billingMonth,
      waterExportPayload.houseTitle,
      'pdf'
    );
    setSavedToast(`Downloaded ${fileName}`);
  };

  const ebExportHouses = useMemo(() => {
    const targetHouses =
      selectedPropertyId === 'ALL'
        ? properties.filter((p) =>
            filteredUnits.some((u) => u.property_id === p.property_id)
          )
        : selectedHouseObj
          ? [selectedHouseObj]
          : [];
    return targetHouses;
  }, [properties, filteredUnits, selectedPropertyId, selectedHouseObj]);

  const ebExportPayload = useMemo<EbBillExportPayload>(() => {
    const rows: EbBillRegisterRow[] = [];

    const sortUnitsAsc = (list: Unit[]) =>
      [...list].sort((a, b) => {
        const floorDiff = getFloorOrder(a.floor) - getFloorOrder(b.floor);
        if (floorDiff !== 0) return floorDiff;
        return a.unit_name.localeCompare(b.unit_name);
      });

    const appendHouseBlock = (prop: PropertyHouse, showHouseHeader: boolean) => {
      const houseUnits = sortUnitsAsc(
        filteredUnits.filter((u) => u.property_id === prop.property_id)
      );
      if (houseUnits.length === 0) return;

      if (showHouseHeader) {
        rows.push({
          kind: 'househeader',
          leftText: prop.property_name,
        });
      }

      houseUnits.forEach((unit) => {
        const draft =
          drafts[unit.unit_id] ||
          buildInitialDraftForUnit(unit, billingMonth, utilityReadings, tenants);
        const tenantOrUnitName = getUnitDisplayName(
          unit,
          tenants,
          getUnitOriginalName(unit) || unit.unit_name
        );
        const leftLabel = [tenantOrUnitName, unit.floor, unit.unit_type]
          .filter(Boolean)
          .join(' ')
          .trim();
        const middleLabel = formatEbRrAccText(
          unit.eb_rr_number,
          unit.eb_account_number
        );
        const rightAmt = Math.max(0, Math.round(Number(draft.ebBillAmount) || 0));

        rows.push({
          kind: 'unit',
          leftText: leftLabel,
          middleText: middleLabel,
          rightAmount: rightAmt,
        });
      });

      const maintBill = houseMaintenanceBills.find(
        (m) =>
          m.property_id === prop.property_id && m.billing_month === billingMonth
      );
      const override = ebCommonOverrides[prop.property_id];
      const commonAcc =
        override?.accId !== undefined
          ? override.accId
          : prop.common_eb_account_number || '';
      const commonAmount =
        override?.amount !== undefined
          ? Math.max(0, Math.round(Number(override.amount) || 0))
          : Math.max(0, Math.round(maintBill?.common_eb_amount ?? 0));

      rows.push({
        kind: 'motor',
        leftText: `Motor KEB ${prop.property_name}`,
        middleText: formatEbRrAccText(prop.common_eb_rr_number, commonAcc),
        rightAmount: commonAmount,
      });
    };

    if (selectedPropertyId === 'ALL') {
      ebExportHouses.forEach((prop) => appendHouseBlock(prop, true));
    } else if (selectedHouseObj) {
      appendHouseBlock(selectedHouseObj, false);
    }

    return {
      billingMonth,
      houseTitle: selectedHouseObj?.property_name || 'All Houses',
      rows,
    };
  }, [
    selectedPropertyId,
    selectedHouseObj,
    ebExportHouses,
    filteredUnits,
    drafts,
    billingMonth,
    utilityReadings,
    tenants,
    houseMaintenanceBills,
    ebCommonOverrides,
  ]);

  const handleDownloadEbBillPng = async () => {
    if (isExportingEbPng) return;
    setIsExportingEbPng(true);
    try {
      const blob = await renderEbBillSheetPngBlob(ebExportPayload);
      if (!blob) {
        setGlobalError('Could not generate KEB (BESCOM) Bill PNG. Please retry.');
        return;
      }
      const fileName = buildEbBillFileName(
        billingMonth,
        ebExportPayload.houseTitle,
        'png'
      );
      const url = URL.createObjectURL(blob);
      const anchor = document.createElement('a');
      anchor.href = url;
      anchor.download = fileName;
      document.body.appendChild(anchor);
      anchor.click();
      document.body.removeChild(anchor);
      window.setTimeout(() => URL.revokeObjectURL(url), 1500);
      setSavedToast(`Downloaded ${fileName}`);
    } finally {
      setIsExportingEbPng(false);
    }
  };

  const handleDownloadEbBillPdf = () => {
    exportEbBillSheetPdf(ebExportPayload);
    const fileName = buildEbBillFileName(
      billingMonth,
      ebExportPayload.houseTitle,
      'pdf'
    );
    setSavedToast(`Downloaded ${fileName}`);
  };

  const anyUnitAutoSaving = useMemo(
    () => Object.values(unitAutoSaveState).some((st) => st === 'saving'),
    [unitAutoSaveState]
  );
  const anyUnitAutoSaved = useMemo(
    () => Object.values(unitAutoSaveState).some((st) => st === 'saved'),
    [unitAutoSaveState]
  );

  const ctaLabel =
    dirtyUnits.length > 0
      ? `Save All Readings (${dirtyUnits.length} modified)`
      : pendingUnits.length > 0
        ? `Save All Readings (${pendingUnits.length} pending)`
        : `Save All Readings (${filteredUnits.length} units)`;

  return (
    <>
    <div className="min-h-full print:hidden">
      <MobileShellHeader
        title="Utility Meters"
        subtitle="House-level EB & water sub-meters with Gemini OCR"
        onBack={onBack}
        rightSlot={
          <select
            aria-label="Billing Month"
            value={billingMonth}
            onChange={(e) => onChangeBillingMonth(e.target.value)}
            className="rounded-xl bg-white/20 border border-white/30 px-2.5 py-1.5 text-xs font-bold text-white"
          >
            {monthOptions.map((m) => (
              <option key={m} value={m} className="text-[#0f172a]">
                {formatBillingMonthLabel(m)}
              </option>
            ))}
          </select>
        }
      />

      {/* Main Content Container */}
      <div
        className={
          isDesktopLayout
            ? 'space-y-5'
            : 'bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-36 min-h-[calc(100vh-120px)] space-y-4'
        }
      >
        {/* House & Floor Filter Bar (No Target Unit dropdown) */}
        <div className="grid grid-cols-2 gap-2.5">
          <div>
            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
              House / Property
            </label>
            <select
              aria-label="House / Property"
              value={selectedPropertyId}
              onChange={(e) => {
                onChangeSelectedPropertyId(e.target.value);
                setFloorFilter('ALL');
              }}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[42px]"
            >
              <option value="ALL">All Houses ({properties.length})</option>
              {properties.map((p) => (
                <option key={p.property_id} value={p.property_id}>
                  {p.property_name}
                </option>
              ))}
            </select>
          </div>

          <div>
            <label className="block text-[11px] font-semibold text-gray-600 mb-1">
              Floor
            </label>
            <select
              aria-label="Floor"
              value={floorFilter}
              onChange={(e) => setFloorFilter(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[42px]"
            >
              <option value="ALL">All Floors ({propertyUnits.length})</option>
              {availableFloors.map((fl) => (
                <option key={fl} value={fl}>
                  {fl}
                </option>
              ))}
            </select>
          </div>
        </div>

        {isReadOnly && (
          <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
            View-only mode: Utility meter readings cannot be modified with Viewer access.
          </div>
        )}

        {/* Bulk Upload Meter Photos Action Bar (Water & BESCOM) */}
        {!isReadOnly && (
          <div className="rounded-2xl border border-emerald-200 bg-gradient-to-r from-emerald-50/90 via-white to-amber-50/70 px-3.5 py-2.5 flex flex-wrap items-center justify-between gap-2.5 shadow-2xs">
            <div className="min-w-0">
              <div className="flex items-center gap-1.5 text-xs font-extrabold text-[#0f172a]">
                <Images className="w-4 h-4 text-[#489E44] shrink-0" />
                <span>Bulk Upload Meter Photos (Water &amp; BESCOM)</span>
              </div>
              <p className="text-[11px] text-slate-600 mt-0.5 leading-snug">
                Select multiple Water Meter &amp; BESCOM Bill photos — auto-matched by Serial / RR No., compressed &amp; saved to Supabase.
              </p>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              {bulkItems.length > 0 && !showBulkReviewModal && (
                <button
                  type="button"
                  onClick={() => setShowBulkReviewModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-300 bg-white px-3 py-2 text-xs font-bold text-[#3E8E41] hover:bg-emerald-50 cursor-pointer min-h-[38px]"
                >
                  <span>Review Photos ({bulkItems.length})</span>
                </button>
              )}
              <label
                className={`inline-flex items-center gap-2 rounded-xl bg-[#489E44] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] shadow-xs cursor-pointer min-h-[38px] ${
                  isBulkProcessing ? 'opacity-65 pointer-events-none' : ''
                }`}
              >
                {isBulkProcessing ? (
                  <Loader2 className="w-4 h-4 animate-spin shrink-0" />
                ) : (
                  <Upload className="w-4 h-4 shrink-0" />
                )}
                <span>
                  {isBulkProcessing
                    ? `Processing (${bulkProgress.done}/${bulkProgress.total})...`
                    : 'Bulk Upload Meter Photos'}
                </span>
                <input
                  type="file"
                  multiple
                  accept="image/*"
                  className="hidden"
                  onChange={(e) => void handleBulkPhotoUpload(e)}
                  disabled={isBulkProcessing || Boolean(ocrBusyKey)}
                />
              </label>
            </div>
          </div>
        )}

        {/* Status Summary Strip + Export Water Reading */}
        <div className="flex flex-wrap items-center justify-between gap-2 px-1 text-[11px] text-gray-500">
          <div className="flex items-center gap-2.5 flex-wrap">
            <span>
              Showing <strong className="text-[#0f172a]">{filteredUnits.length}</strong>{' '}
              unit{filteredUnits.length === 1 ? '' : 's'}
            </span>
            <span className="font-semibold">
              <span className="text-[#3E8E41]">
                {filteredUnits.length - pendingUnits.length} saved
              </span>
              {pendingUnits.length > 0 && (
                <span className="text-amber-600"> · {pendingUnits.length} pending</span>
              )}
            </span>
            {anyUnitAutoSaving ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                <Loader2 className="w-2.5 h-2.5 animate-spin" />
                <span>Saving...</span>
              </span>
            ) : anyUnitAutoSaved && dirtyUnits.length === 0 ? (
              <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-[#3E8E41]">
                <Check className="w-2.5 h-2.5" />
                <span>Saved ✓</span>
              </span>
            ) : null}
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={filteredUnits.length === 0}
              onClick={() => setShowExportModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-slate-300 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-slate-50 disabled:opacity-50 cursor-pointer shadow-2xs"
            >
              <FileSpreadsheet className="w-3.5 h-3.5 text-[#3E8E41]" />
              <span>Export Water Reading</span>
            </button>
            <button
              type="button"
              disabled={filteredUnits.length === 0}
              onClick={() => setShowEbExportModal(true)}
              className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-amber-50 px-3 py-1.5 text-[11px] font-bold text-amber-950 hover:bg-amber-100 disabled:opacity-50 cursor-pointer shadow-2xs"
            >
              <Zap className="w-3.5 h-3.5 text-amber-600" />
              <span>Export EB Bill</span>
            </button>
          </div>
        </div>

        {globalError && (
          <div
            role="alert"
            className="flex items-start justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700"
          >
            <div className="flex items-start gap-2 min-w-0">
              <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
              <span className="break-words">{safeUiText(globalError)}</span>
            </div>
            <button
              type="button"
              onClick={() => setGlobalError(null)}
              className="p-0.5 rounded text-rose-500 hover:bg-rose-100 cursor-pointer shrink-0"
              aria-label="Dismiss error"
            >
              <X className="w-3.5 h-3.5" />
            </button>
          </div>
        )}

        {savedToast && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
            <Check className="w-4 h-4 text-[#489E44] shrink-0" />
            <span>{safeUiText(savedToast)}</span>
          </div>
        )}

        {/* Desktop Tabular Monthly Reading View vs. Mobile Cards */}
        {filteredUnits.length === 0 ? (
          <div className="rounded-2xl border border-gray-100 bg-gray-50 p-6 text-center text-xs text-gray-500">
            No units match the selected House / Floor filter.
          </div>
        ) : isDesktopLayout ? (
          <section className="rounded-xl border border-slate-400 bg-white overflow-hidden shadow-xs">
            <div className="bg-[#FFFF00] border-b border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
              <div className="text-sm font-extrabold tracking-tight text-[#0f172a]">
                {formatFullMonthOnlyYearHeading(billingMonth)} Water &amp; EB Reading
              </div>
              <div className="flex items-center gap-2.5">
                <span className="text-[11px] font-bold text-slate-800">
                  {filteredUnits.length} unit{filteredUnits.length === 1 ? '' : 's'}
                </span>
                <button
                  type="button"
                  onClick={() => setShowExportModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-slate-100 cursor-pointer"
                >
                  <FileSpreadsheet className="w-3.5 h-3.5 text-[#3E8E41]" />
                  <span>Export Water Reading</span>
                </button>
                <button
                  type="button"
                  onClick={() => setShowEbExportModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-800 bg-white px-3 py-1.5 text-[11px] font-bold text-[#0f172a] hover:bg-amber-50 cursor-pointer"
                >
                  <Zap className="w-3.5 h-3.5 text-amber-600" />
                  <span>Export EB Bill</span>
                </button>
                {!isReadOnly && (
                  <button
                    type="button"
                    disabled={isSavingReadings}
                    onClick={() => void handleSaveAll()}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f172a] px-3.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                  >
                    <Check className="w-3.5 h-3.5 text-emerald-300" />
                    <span>{isSavingReadings ? 'Saving...' : ctaLabel}</span>
                  </button>
                )}
              </div>
            </div>

            <div className="max-h-[75vh] overflow-auto">
              <table className="w-full min-w-[920px] border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-400 text-[11px] font-extrabold text-slate-900 uppercase tracking-wide">
                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-3 text-left border-r border-slate-300 w-[36%]">
                      Meter &amp; Floor Details
                    </th>
                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-3 text-right border-r border-slate-300 w-[16%]">
                      Opening / Bill Date
                    </th>
                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-3 text-right border-r border-slate-300 w-[16%]">
                      Closing / Due Date
                    </th>
                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-3 text-right border-r border-slate-300 w-[14%]">
                      Net Liters / Status
                    </th>
                    <th className="sticky top-0 z-20 bg-slate-100 py-2.5 px-3 text-right w-[18%]">
                      Bill Amount (₹)
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {filteredUnits.map((rowUnit) => {
                    const rowProp = properties.find(
                      (p) => p.property_id === rowUnit.property_id
                    );
                    const rowTenant = rowUnit.current_tenant_id
                      ? tenants.find(
                          (t) =>
                            t.id === rowUnit.current_tenant_id && t.is_active
                        ) || null
                      : null;
                    const rowExisting =
                      readingMapForMonth.get(rowUnit.unit_id) || null;
                    const rowDraft =
                      drafts[rowUnit.unit_id] ||
                      buildInitialDraftForUnit(
                        rowUnit,
                        billingMonth,
                        utilityReadings,
                        tenants
                      );

                    const rowHasMeter2 = Boolean(rowUnit.water_rr_number2);
                    const rowIsRateCustom = Boolean(
                      rowDraft.waterRateCustom ??
                        rowExisting?.water_rate_custom ??
                        rowTenant?.water_rate_custom
                    );
                    const rowRawRate =
                      rowDraft.waterRate.trim() !== ''
                        ? rowDraft.waterRate
                        : rowTenant?.water_charge ??
                          rowExisting?.water_rate ??
                          DEFAULT_WATER_RATE;

                    const rowEbAmount = Math.max(
                      0,
                      Number(rowDraft.ebBillAmount) || 0
                    );

                    const p1 = Number(rowDraft.prevReading1) || 0;
                    const c1 = Number(rowDraft.currReading1) || 0;
                    const p2 = rowHasMeter2 ? Number(rowDraft.prevReading2) || 0 : 0;
                    const c2 = rowHasMeter2 ? Number(rowDraft.currReading2) || 0 : 0;
                    const rowWaterCalc = computeWaterConsumptionAndCost({
                      prev1: p1,
                      curr1: c1,
                      prev2: p2,
                      curr2: c2,
                      hasMeter2: rowHasMeter2,
                      waterRate: rowRawRate,
                      waterRateCustom: rowIsRateCustom,
                    });
                    const liters1 = rowWaterCalc.liters1;
                    const liters2 = rowWaterCalc.liters2;

                    const isEbBusy = ocrBusyKey === `${rowUnit.unit_id}:eb`;
                    const isW1Busy = ocrBusyKey === `${rowUnit.unit_id}:w1`;
                    const isW2Busy = ocrBusyKey === `${rowUnit.unit_id}:w2`;

                    const ebImgUrl =
                      localPreviews[rowUnit.unit_id]?.eb ||
                      rowDraft.ebScreenshotUrl ||
                      rowExisting?.eb_screenshot_url ||
                      '';
                    const waterImgUrl =
                      localPreviews[rowUnit.unit_id]?.water ||
                      rowDraft.waterScreenshotUrl ||
                      rowExisting?.water_screenshot_url ||
                      '';

                    const rowSelected = rowUnit.unit_id === highlightedUnitId;
                    const rowDisplayTitle = getUnitDisplayName(
                      rowUnit,
                      tenants,
                      'Empty House'
                    );

                    return (
                      <React.Fragment key={rowUnit.unit_id}>
                        {(() => {
                          const effectiveRate = rowWaterCalc.waterRate;
                          const rowAutoState =
                            unitAutoSaveState[rowUnit.unit_id] || 'idle';
                          const effectiveCost1 = Math.round(
                            liters1 * effectiveRate
                          );
                          const effectiveCost2 = Math.round(
                            liters2 * effectiveRate
                          );
                          const effectiveStatusLabel =
                            rowAutoState === 'saving'
                              ? 'Saving...'
                              : rowAutoState === 'saved' && !rowDraft.isDirty
                                ? 'Saved ✓'
                                : rowDraft.isDirty
                                  ? 'Modified'
                                  : rowExisting
                                    ? 'Saved ✓'
                                    : 'Pending';

                          return (
                            <>
                        {/* Yellow Sub-Header Row per Unit */}
                        <tr
                          onClick={() => setHighlightedUnitId(rowUnit.unit_id)}
                          className={`cursor-pointer border-t border-b border-slate-400 transition-colors ${
                            rowSelected
                              ? 'bg-[#FACC15]'
                              : 'bg-[#FEF08A] hover:bg-[#FDE047]'
                          }`}
                        >
                          <td colSpan={5} className="px-3 py-2">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div className="flex items-center gap-2 min-w-0">
                                <span className="text-xs font-extrabold text-[#0f172a] truncate">
                                  {rowDisplayTitle}
                                </span>
                                <span className="text-[11px] font-semibold text-slate-700">
                                  ({rowProp?.property_name || rowUnit.property_id}
                                  {getUnitOriginalName(rowUnit)
                                    ? ` · ${getUnitOriginalName(rowUnit)}`
                                    : ''}
                                  {' · '}
                                  {rowUnit.floor} {rowUnit.unit_type})
                                </span>
                                <span className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-800">
                                  EB: {formatINR(rowEbAmount)}
                                  {rowDraft.ebDueDate
                                    ? ` · Due ${rowDraft.ebDueDate}`
                                    : ''}
                                </span>
                                <span className="rounded bg-white/85 px-1.5 py-0.5 text-[10px] font-mono font-bold text-[#3E8E41]">
                                  Water: {formatINR(rowWaterCalc.waterCost)} (
                                  {rowWaterCalc.netLiters.toLocaleString('en-IN')} L)
                                </span>
                              </div>
                              <div className="flex items-center gap-2 shrink-0">
                                <span
                                  className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                    rowAutoState === 'saving'
                                      ? 'bg-amber-600 text-white'
                                      : rowDraft.isDirty
                                        ? 'bg-amber-700 text-white'
                                        : rowAutoState === 'saved' || rowExisting
                                          ? 'bg-[#3E8E41] text-white'
                                          : 'bg-slate-700 text-white'
                                  }`}
                                >
                                  {effectiveStatusLabel}
                                </span>
                                {!isReadOnly && (
                                  <button
                                    type="button"
                                    disabled={isSavingReadings}
                                    onClick={(e) => {
                                      e.stopPropagation();
                                      setHighlightedUnitId(rowUnit.unit_id);
                                      void handleSaveSingleUnit(rowUnit);
                                    }}
                                    className="rounded border border-slate-700 bg-white px-2.5 py-0.5 text-[10px] font-bold text-[#0f172a] hover:bg-emerald-50 cursor-pointer disabled:opacity-50"
                                  >
                                    Save
                                  </button>
                                )}
                              </div>
                            </div>
                          </td>
                        </tr>

                        {/* Prominent Electricity (BESCOM / EB) Data Row */}
                        <tr
                          onClick={() => setHighlightedUnitId(rowUnit.unit_id)}
                          className="bg-amber-50/40 border-b border-slate-200 hover:bg-amber-50/70"
                        >
                          <td className="py-2 px-3 border-r border-slate-200 text-slate-900">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-1.5 font-bold text-slate-900">
                                  <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                                  <span>
                                    Electricity ({rowProp?.utility_provider || 'BESCOM'})
                                  </span>
                                </div>
                                <div className="text-[10px] font-mono text-slate-700 mt-0.5 font-semibold">
                                  {formatUnitEbDisplay(
                                    rowUnit.eb_rr_number,
                                    rowUnit.eb_account_number
                                  )}
                                </div>
                                {rowDraft.ebOcrNote && (
                                  <div className="text-[10px] font-semibold text-[#3E8E41] mt-0.5">
                                    {safeUiText(rowDraft.ebOcrNote)}
                                  </div>
                                )}
                              </div>

                              <div
                                className="flex items-center gap-1.5 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!isReadOnly && (
                                  <label className="inline-flex items-center gap-1 rounded-lg bg-[#0f172a] px-2 py-1 text-[10px] font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                                    {isEbBusy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Camera className="w-3 h-3 text-emerald-300" />
                                    )}
                                    <span>
                                      {isEbBusy ? 'Scanning...' : 'Upload EB Photo'}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) =>
                                        void handleEbScreenshotUpload(e, rowUnit)
                                      }
                                      disabled={Boolean(ocrBusyKey)}
                                    />
                                  </label>
                                )}
                                {ebImgUrl && (
                                  <div className="inline-flex items-center gap-1.5">
                                    <a
                                      href={ebImgUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 pl-1 pr-2 py-0.5 text-[10px] font-bold text-[#3E8E41] hover:bg-emerald-100"
                                      title="View EB Bill Photo"
                                    >
                                      <img
                                        src={ebImgUrl}
                                        alt={`${rowDisplayTitle} EB`}
                                        className="w-6 h-6 rounded object-cover border border-emerald-300 bg-white shrink-0"
                                      />
                                      <span>View Photo</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                            <div className="inline-flex flex-col items-end">
                              <span className="text-[9px] font-bold uppercase text-slate-500 mb-0.5">
                                Bill Date
                              </span>
                              <input
                                type="date"
                                aria-label={`${rowDisplayTitle} BESCOM Bill Date`}
                                disabled={isReadOnly}
                                value={rowDraft.ebBillDate}
                                onClick={(e) => e.stopPropagation()}
                                onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                onChange={(e) =>
                                  updateDraft(rowUnit, {
                                    ebBillDate: e.target.value,
                                  })
                                }
                                className="w-[132px] rounded-md border border-slate-200 bg-white px-1.5 py-1 text-[11px] font-mono text-slate-800 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                              />
                            </div>
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                            <div className="inline-flex flex-col items-end">
                              <span className="text-[9px] font-bold uppercase text-slate-500 mb-0.5">
                                Due Date
                              </span>
                              <input
                                type="date"
                                aria-label={`${rowDisplayTitle} BESCOM Due Date`}
                                disabled={isReadOnly}
                                value={rowDraft.ebDueDate}
                                onClick={(e) => e.stopPropagation()}
                                onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                onChange={(e) =>
                                  updateDraft(rowUnit, {
                                    ebDueDate: e.target.value,
                                  })
                                }
                                className="w-[132px] rounded-md border border-slate-300 bg-white px-1.5 py-1 text-[11px] font-mono font-bold text-slate-900 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                              />
                            </div>
                          </td>
                          <td
                            className="py-1.5 px-2 border-r border-slate-200 text-right"
                            onClick={(e) => e.stopPropagation()}
                          >
                            {!rowTenant ? (
                              <select
                                aria-label={`${rowDisplayTitle} Vacant EB Status`}
                                disabled={isReadOnly}
                                value={rowDraft.ebStatus}
                                onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                onChange={(e) => {
                                  const nextStatus = e.target.value as EbCollectionMode;
                                  updateDraft(rowUnit, {
                                    ebStatus: nextStatus,
                                    ebPaidDate:
                                      nextStatus === 'Paid'
                                        ? rowDraft.ebPaidDate ||
                                          new Date().toISOString().slice(0, 10)
                                        : '',
                                  });
                                }}
                                className={`rounded-md border px-2 py-1 text-[11px] font-bold cursor-pointer ${
                                  rowDraft.ebStatus === 'Paid'
                                    ? 'border-emerald-300 bg-emerald-50 text-[#3E8E41]'
                                    : 'border-amber-300 bg-amber-50 text-amber-800'
                                }`}
                              >
                                <option value="Unpaid">Unpaid</option>
                                <option value="Paid">Paid</option>
                              </select>
                            ) : (
                              <span className="text-[10px] font-semibold text-slate-500">
                                Tenant Bill
                              </span>
                            )}
                          </td>
                          <td className="py-1.5 px-2 text-right">
                            <div className="inline-flex flex-col items-end">
                              <span className="text-[9px] font-bold uppercase text-slate-500 mb-0.5">
                                EB Bill (₹)
                              </span>
                              <div className="inline-flex items-center justify-end gap-1">
                                <span className="text-[11px] font-mono font-bold text-slate-500">
                                  ₹
                                </span>
                                <input
                                  type="number"
                                  min={0}
                                  inputMode="numeric"
                                  aria-label={`${rowDisplayTitle} Unit EB Bill Amount`}
                                  disabled={isReadOnly}
                                  value={rowDraft.ebBillAmount}
                                  onClick={(e) => e.stopPropagation()}
                                  onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                  onChange={(e) =>
                                    updateDraft(rowUnit, {
                                      ebBillAmount: e.target.value,
                                    })
                                  }
                                  className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-extrabold tabular-nums text-[#0f172a] focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                                />
                              </div>
                            </div>
                          </td>
                        </tr>

                        {/* White Data Row: Water Meter #1 */}
                        <tr
                          onClick={() => setHighlightedUnitId(rowUnit.unit_id)}
                          className="bg-white border-b border-slate-300 hover:bg-slate-50/70"
                        >
                          <td className="py-2 px-3 border-r border-slate-200 text-slate-900">
                            <div className="flex flex-wrap items-center justify-between gap-2">
                              <div>
                                <div className="flex items-center gap-1.5 font-medium text-slate-900">
                                  <Droplets className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                                  <span>
                                    Water Meter #1 ·{' '}
                                    <span className="font-mono font-bold">
                                      {rowUnit.water_rr_number || 'N/A'}
                                    </span>
                                  </span>
                                </div>
                                <div
                                  className="mt-1 flex flex-wrap items-center gap-1.5 text-[10px] font-mono text-slate-600"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  <span>
                                    {rowUnit.floor} {rowUnit.unit_type} · Rate: ₹
                                  </span>
                                  <input
                                    type="number"
                                    step="0.01"
                                    min={0}
                                    aria-label={`${rowDisplayTitle} Water Rate per Liter`}
                                    disabled={isReadOnly}
                                    value={rowDraft.waterRate}
                                    onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                    onChange={(e) => {
                                      const val = e.target.value;
                                      const parsed = Number(val);
                                      updateDraft(rowUnit, {
                                        waterRate: val,
                                        waterRateCustom:
                                          val.trim() !== '' &&
                                          Number.isFinite(parsed) &&
                                          Math.abs(parsed - DEFAULT_WATER_RATE) >= 0.0001,
                                      });
                                    }}
                                    className="w-20 rounded border border-slate-300 bg-white px-2 py-0.5 text-right font-mono text-[11px] font-bold text-[#0f172a] focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                                  />
                                  <span>/L</span>
                                </div>
                              </div>

                              <div
                                className="flex items-center gap-1.5 shrink-0"
                                onClick={(e) => e.stopPropagation()}
                              >
                                {!isReadOnly && (
                                  <label className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap">
                                    {isW1Busy ? (
                                      <Loader2 className="w-3 h-3 animate-spin" />
                                    ) : (
                                      <Camera className="w-3 h-3 text-[#489E44]" />
                                    )}
                                    <span>
                                      {isW1Busy ? 'Uploading...' : 'Upload Water Photo'}
                                    </span>
                                    <input
                                      type="file"
                                      accept="image/*"
                                      className="hidden"
                                      onChange={(e) =>
                                        void handleWaterMeterPhoto(e, rowUnit, 1)
                                      }
                                      disabled={Boolean(ocrBusyKey)}
                                    />
                                  </label>
                                )}
                                {waterImgUrl && (
                                  <div className="inline-flex items-center gap-1.5">
                                    <a
                                      href={waterImgUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 pl-1 pr-2 py-0.5 text-[10px] font-bold text-[#3E8E41] hover:bg-emerald-100"
                                      title="View Water Meter Photo"
                                    >
                                      <img
                                        src={waterImgUrl}
                                        alt={`${rowDisplayTitle} Water`}
                                        className="w-6 h-6 rounded object-cover border border-emerald-300 bg-white shrink-0"
                                      />
                                      <span>View Photo</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  </div>
                                )}
                              </div>
                            </div>
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              aria-label={`${rowDisplayTitle} Meter 1 Opening`}
                              disabled={isReadOnly}
                              value={rowDraft.prevReading1}
                              onClick={(e) => e.stopPropagation()}
                              onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                              onChange={(e) =>
                                updateDraft(rowUnit, {
                                  prevReading1: e.target.value,
                                })
                              }
                              className="w-24 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-800 focus:border-[#489E44] focus:bg-white focus:outline-none disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              aria-label={`${rowDisplayTitle} Meter 1 Closing`}
                              disabled={isReadOnly}
                              value={rowDraft.currReading1}
                              onClick={(e) => e.stopPropagation()}
                              onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                              onChange={(e) =>
                                updateDraft(rowUnit, {
                                  currReading1: e.target.value,
                                })
                              }
                              className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                            />
                          </td>
                          <td className="py-2 px-3 border-r border-slate-200 text-right font-mono font-bold tabular-nums text-slate-900">
                            {liters1.toLocaleString('en-IN')} L
                          </td>
                          <td className="py-2 px-3 text-right font-mono font-extrabold tabular-nums text-[#3E8E41]">
                            {formatINR(effectiveCost1)}
                          </td>
                        </tr>

                        {/* Optional Water Meter #2 Data Row */}
                        {rowHasMeter2 && (
                          <tr
                            onClick={() => setHighlightedUnitId(rowUnit.unit_id)}
                            className="bg-white border-b border-slate-300 hover:bg-slate-50/70"
                          >
                            <td className="py-2 px-3 border-r border-slate-200 text-slate-900">
                              <div className="flex flex-wrap items-center justify-between gap-2">
                                <div className="flex items-center gap-1.5 font-medium text-slate-900">
                                  <Droplets className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                                  <span>
                                    Water Meter #2 ·{' '}
                                    <span className="font-mono font-bold">
                                      {rowUnit.water_rr_number2}
                                    </span>
                                  </span>
                                </div>
                                <div
                                  className="flex items-center gap-1.5 shrink-0"
                                  onClick={(e) => e.stopPropagation()}
                                >
                                  {!isReadOnly && (
                                    <label className="inline-flex items-center gap-1 rounded-lg border border-slate-300 bg-white px-2 py-1 text-[10px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap">
                                      {isW2Busy ? (
                                        <Loader2 className="w-3 h-3 animate-spin" />
                                      ) : (
                                        <Camera className="w-3 h-3 text-[#489E44]" />
                                      )}
                                      <span>
                                        {isW2Busy ? 'Scanning...' : 'Photo #2 OCR'}
                                      </span>
                                      <input
                                        type="file"
                                        accept="image/*"
                                        className="hidden"
                                        onChange={(e) =>
                                          void handleWaterMeterPhoto(e, rowUnit, 2)
                                        }
                                        disabled={Boolean(ocrBusyKey)}
                                      />
                                    </label>
                                  )}
                                  {waterImgUrl && (
                                    <a
                                      href={waterImgUrl}
                                      target="_blank"
                                      rel="noopener noreferrer"
                                      className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 pl-1 pr-2 py-0.5 text-[10px] font-bold text-[#3E8E41] hover:bg-emerald-100"
                                      title="View Water Meter Photo"
                                    >
                                      <img
                                        src={waterImgUrl}
                                        alt={`${rowDisplayTitle} Water #2`}
                                        className="w-6 h-6 rounded object-cover border border-emerald-300 bg-white shrink-0"
                                      />
                                      <span>View Photo</span>
                                      <ExternalLink className="w-2.5 h-2.5" />
                                    </a>
                                  )}
                                </div>
                              </div>
                            </td>
                            <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                aria-label={`${rowDisplayTitle} Meter 2 Opening`}
                                disabled={isReadOnly}
                                value={rowDraft.prevReading2}
                                onClick={(e) => e.stopPropagation()}
                                onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                onChange={(e) =>
                                  updateDraft(rowUnit, {
                                    prevReading2: e.target.value,
                                  })
                                }
                                className="w-24 rounded-md border border-slate-200 bg-slate-50 px-2 py-1 text-right font-mono text-xs tabular-nums text-slate-800 focus:border-[#489E44] focus:bg-white focus:outline-none disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-1.5 px-2 border-r border-slate-200 text-right">
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                aria-label={`${rowDisplayTitle} Meter 2 Closing`}
                                disabled={isReadOnly}
                                value={rowDraft.currReading2}
                                onClick={(e) => e.stopPropagation()}
                                onBlur={() => void flushAutoSave(rowUnit.unit_id)}
                                onChange={(e) =>
                                  updateDraft(rowUnit, {
                                    currReading2: e.target.value,
                                  })
                                }
                                className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                              />
                            </td>
                            <td className="py-2 px-3 border-r border-slate-200 text-right font-mono font-bold tabular-nums text-slate-900">
                              {liters2.toLocaleString('en-IN')} L
                            </td>
                            <td className="py-2 px-3 text-right font-mono font-extrabold tabular-nums text-[#3E8E41]">
                              {formatINR(effectiveCost2)}
                            </td>
                          </tr>
                        )}

                        {/* Inline Photo / Validation Feedback Row */}
                        {(rowDraft.ebOcrNote ||
                          rowDraft.waterOcrNote ||
                          rowDraft.errorMsg) && (
                          <tr className="bg-slate-50 border-b border-slate-300">
                            <td colSpan={5} className="px-3 py-1.5 space-y-0.5">
                              {rowDraft.ebOcrNote && (
                                <div className="text-[11px] font-semibold text-[#3E8E41]">
                                  {safeUiText(rowDraft.ebOcrNote)}
                                </div>
                              )}
                              {rowDraft.waterOcrNote && (
                                <div className="text-[11px] font-semibold text-[#3E8E41]">
                                  {safeUiText(rowDraft.waterOcrNote)}
                                </div>
                              )}
                              {rowDraft.errorMsg && (
                                <div className="text-[11px] font-semibold text-rose-700">
                                  {safeUiText(rowDraft.errorMsg)}
                                </div>
                              )}
                            </td>
                          </tr>
                        )}
                            </>
                          );
                        })()}
                      </React.Fragment>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </section>
        ) : (
          <div className="space-y-3.5">
            {filteredUnits.map((unit) => {
              const prop = properties.find(
                (p) => p.property_id === unit.property_id
              );
              const activeTenant = unit.current_tenant_id
                ? tenants.find(
                    (t) => t.id === unit.current_tenant_id && t.is_active
                  ) || null
                : null;
              const existing = readingMapForMonth.get(unit.unit_id) || null;
              const draft =
                drafts[unit.unit_id] ||
                buildInitialDraftForUnit(
                  unit,
                  billingMonth,
                  utilityReadings,
                  tenants
                );

              const hasMeter2 = Boolean(unit.water_rr_number2);
              const isMobileRateCustom = Boolean(
                draft.waterRateCustom ??
                  existing?.water_rate_custom ??
                  activeTenant?.water_rate_custom
              );
              const rawMobileRate =
                draft.waterRate.trim() !== ''
                  ? draft.waterRate
                  : activeTenant?.water_charge ??
                    existing?.water_rate ??
                    DEFAULT_WATER_RATE;

              const prev1Num = Number(draft.prevReading1) || 0;
              const curr1Num = Number(draft.currReading1) || 0;
              const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
              const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

              const mobileWaterCalc = computeWaterConsumptionAndCost({
                prev1: prev1Num,
                curr1: curr1Num,
                prev2: prev2Num,
                curr2: curr2Num,
                hasMeter2,
                waterRate: rawMobileRate,
                waterRateCustom: isMobileRateCustom,
              });
              const waterRate = mobileWaterCalc.waterRate;
              const netConsumption = mobileWaterCalc.netLiters;
              const waterBillAmount = mobileWaterCalc.waterCost;

              const isEbBusy = ocrBusyKey === `${unit.unit_id}:eb`;
              const isW1Busy = ocrBusyKey === `${unit.unit_id}:w1`;
              const isW2Busy = ocrBusyKey === `${unit.unit_id}:w2`;
              const isHighlighted = highlightedUnitId === unit.unit_id;
              const autoState = unitAutoSaveState[unit.unit_id] || 'idle';

              const statusLabel =
                autoState === 'saving'
                  ? 'Saving...'
                  : autoState === 'saved' && !draft.isDirty
                    ? 'Saved ✓'
                    : draft.isDirty
                      ? 'Modified'
                      : existing
                        ? 'Saved ✓'
                        : 'Pending';
              const statusClasses =
                autoState === 'saving'
                  ? 'bg-amber-50 text-amber-700 border-amber-200'
                  : draft.isDirty
                    ? 'bg-amber-50 text-amber-700 border-amber-200'
                    : autoState === 'saved' || existing
                      ? 'bg-emerald-50 text-[#3E8E41] border-emerald-200'
                      : 'bg-gray-100 text-gray-600 border-gray-200';

              return (
                <div
                  key={unit.unit_id}
                  ref={(el) => {
                    unitCardRefs.current[unit.unit_id] = el;
                  }}
                  className={`rounded-2xl border bg-white p-3.5 shadow-2xs space-y-3 transition-colors ${
                    draft.errorMsg
                      ? 'border-rose-300'
                      : isHighlighted
                        ? 'border-[#489E44] ring-2 ring-[#489E44]/15'
                        : 'border-gray-200'
                  }`}
                >
                  {/* Card Header: Unit name/type on left, Tenant + status badge on right */}
                  <div className="flex items-start justify-between gap-2 pb-2.5 border-b border-gray-100">
                    <div className="min-w-0">
                      <div className="text-sm font-bold text-[#0f172a] truncate">
                        {unit.unit_name}{' '}
                        <span className="text-xs font-semibold text-gray-500">
                          ({unit.unit_type})
                        </span>
                      </div>
                      <div className="text-[11px] text-gray-500 truncate">
                        {selectedPropertyId === 'ALL' && prop
                          ? `${prop.property_name} · `
                          : ''}
                        {unit.floor}
                      </div>
                    </div>

                    <div className="flex flex-col items-end gap-1 shrink-0 max-w-[52%]">
                      <span className="text-xs font-bold text-[#0f172a] truncate max-w-full">
                        {activeTenant ? activeTenant.full_name : 'Unit Vacant'}
                      </span>
                      <span
                        className={`inline-flex items-center gap-1 rounded-full border px-2 py-0.5 text-[10px] font-bold ${statusClasses}`}
                      >
                        {existing && !draft.isDirty && (
                          <Check className="w-2.5 h-2.5" />
                        )}
                        <span>{statusLabel}</span>
                      </span>
                    </div>
                  </div>

                  {/* Unit EB Section */}
                  <div className="rounded-xl border border-gray-100 bg-gray-50/80 p-3 space-y-2.5">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5 min-w-0">
                        <Zap className="w-3.5 h-3.5 text-amber-500 shrink-0" />
                        <span className="text-[11px] font-bold text-[#0f172a] truncate">
                          {prop?.utility_provider || 'BESCOM'} ·{' '}
                          <span className="font-mono">
                            {formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)}
                          </span>
                        </span>
                      </div>

                      {!isReadOnly && (
                        <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer shrink-0 min-h-[34px]">
                          {isEbBusy ? (
                            <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          ) : (
                            <Camera className="w-3.5 h-3.5 text-[#489E44]" />
                          )}
                          <span>{isEbBusy ? 'Scanning...' : 'EB Bill OCR'}</span>
                          <input
                            type="file"
                            accept="image/*"
                            className="hidden"
                            onChange={(e) => void handleEbScreenshotUpload(e, unit)}
                            disabled={Boolean(ocrBusyKey)}
                          />
                        </label>
                      )}
                    </div>

                    <div className="grid grid-cols-2 gap-2">
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                          Bill Date
                        </label>
                        <input
                          type="date"
                          disabled={isReadOnly}
                          value={draft.ebBillDate}
                          onBlur={() => void flushAutoSave(unit.unit_id)}
                          onChange={(e) =>
                            updateDraft(unit, { ebBillDate: e.target.value })
                          }
                          className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-mono text-gray-800 min-h-[40px] disabled:bg-gray-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                          Due Date
                        </label>
                        <input
                          type="date"
                          disabled={isReadOnly}
                          value={draft.ebDueDate}
                          onBlur={() => void flushAutoSave(unit.unit_id)}
                          onChange={(e) =>
                            updateDraft(unit, { ebDueDate: e.target.value })
                          }
                          className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-xs font-mono font-bold text-[#0f172a] min-h-[40px] disabled:bg-gray-100 disabled:text-gray-600"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-[11px] font-semibold text-gray-600">
                          Unit EB Bill Amount (INR)
                        </label>
                        <div className="flex items-center gap-2">
                          {!activeTenant && (
                            <select
                              aria-label="Vacant EB Status"
                              disabled={isReadOnly}
                              value={draft.ebStatus}
                              onBlur={() => void flushAutoSave(unit.unit_id)}
                              onChange={(e) => {
                                const nextStatus = e.target.value as EbCollectionMode;
                                updateDraft(unit, {
                                  ebStatus: nextStatus,
                                  ebPaidDate:
                                    nextStatus === 'Paid'
                                      ? draft.ebPaidDate ||
                                        new Date().toISOString().slice(0, 10)
                                      : '',
                                });
                              }}
                              className={`rounded-lg border px-2 py-0.5 text-[10px] font-bold ${
                                draft.ebStatus === 'Paid'
                                  ? 'border-emerald-300 bg-emerald-50 text-[#3E8E41]'
                                  : 'border-amber-300 bg-amber-50 text-amber-800'
                              }`}
                            >
                              <option value="Unpaid">Unpaid</option>
                              <option value="Paid">Paid</option>
                            </select>
                          )}
                          {(draft.ebScreenshotUrl || existing?.eb_screenshot_url) && (
                            <a
                              href={draft.ebScreenshotUrl || existing?.eb_screenshot_url}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-emerald-50/80 pl-1 pr-2 py-0.5 text-[10px] font-bold text-[#3E8E41] hover:bg-emerald-100"
                            >
                              <img
                                src={draft.ebScreenshotUrl || existing?.eb_screenshot_url}
                                alt="EB Bill"
                                className="w-5 h-5 rounded object-cover border border-emerald-300 bg-white shrink-0"
                              />
                              <span>View Photo</span>
                              <ExternalLink className="w-2.5 h-2.5" />
                            </a>
                          )}
                        </div>
                      </div>
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        disabled={isReadOnly}
                        value={draft.ebBillAmount}
                        onBlur={() => void flushAutoSave(unit.unit_id)}
                        onChange={(e) =>
                          updateDraft(unit, { ebBillAmount: e.target.value })
                        }
                        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[42px] disabled:bg-gray-100 disabled:text-gray-600"
                      />
                    </div>

                    {draft.ebOcrNote && (
                      <div className="text-[11px] font-semibold text-[#3E8E41]">
                        {safeUiText(draft.ebOcrNote)}
                      </div>
                    )}
                  </div>

                  {/* Water Sub-Meters Section */}
                  <div className="rounded-xl border border-gray-100 bg-gray-50/80 p-3 space-y-3">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex items-center gap-1.5">
                        <Droplets className="w-3.5 h-3.5 text-[#489E44] shrink-0" />
                        <span className="text-[11px] font-bold text-[#0f172a]">
                          Water Sub-Meters
                        </span>
                      </div>
                      <div className="inline-flex items-center gap-1 text-[11px] font-mono font-semibold text-gray-600">
                        <span>Rate: ₹</span>
                        <input
                          type="number"
                          step="0.01"
                          min={0}
                          aria-label="Water Rate per Liter"
                          disabled={isReadOnly}
                          value={draft.waterRate}
                          onBlur={() => void flushAutoSave(unit.unit_id)}
                          onChange={(e) => {
                            const val = e.target.value;
                            const parsed = Number(val);
                            updateDraft(unit, {
                              waterRate: val,
                              waterRateCustom:
                                val.trim() !== '' &&
                                Number.isFinite(parsed) &&
                                Math.abs(parsed - DEFAULT_WATER_RATE) >= 0.0001,
                            });
                          }}
                          className="w-20 rounded-lg border border-gray-200 bg-white px-2 py-0.5 text-right text-xs font-mono font-bold text-[#0f172a] disabled:bg-gray-100"
                        />
                        <span>/L</span>
                      </div>
                    </div>

                    {/* Meter #1 */}
                    <div className="space-y-1.5">
                      <div className="flex items-center justify-between gap-2">
                        <span className="text-[11px] font-semibold text-gray-700 font-mono truncate">
                          Meter #1 ({unit.water_rr_number})
                        </span>
                        {!isReadOnly && (
                          <label className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0f172a] hover:bg-gray-100 cursor-pointer shrink-0 min-h-[32px]">
                            {isW1Busy ? (
                              <Loader2 className="w-3 h-3 animate-spin" />
                            ) : (
                              <Camera className="w-3 h-3 text-[#489E44]" />
                            )}
                            <span>{isW1Busy ? 'Uploading...' : 'Upload Photo'}</span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => void handleWaterMeterPhoto(e, unit, 1)}
                              disabled={Boolean(ocrBusyKey)}
                            />
                          </label>
                        )}
                      </div>
                      <div className="grid grid-cols-2 gap-2">
                        <div>
                          <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                            Opening
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.prevReading1}
                            onBlur={() => void flushAutoSave(unit.unit_id)}
                            onChange={(e) =>
                              updateDraft(unit, { prevReading1: e.target.value })
                            }
                            className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-gray-700 min-h-[40px] disabled:bg-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                            Closing
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.currReading1}
                            onBlur={() => void flushAutoSave(unit.unit_id)}
                            onChange={(e) =>
                              updateDraft(unit, { currReading1: e.target.value })
                            }
                            className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[40px] disabled:bg-gray-100 disabled:text-gray-600"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Optional Meter #2 */}
                    {hasMeter2 && (
                      <div className="space-y-1.5 pt-2.5 border-t border-gray-200/80">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[11px] font-semibold text-gray-700 font-mono truncate">
                            Meter #2 ({unit.water_rr_number2})
                          </span>
                          {!isReadOnly && (
                            <label className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-[#0f172a] hover:bg-gray-100 cursor-pointer shrink-0 min-h-[32px]">
                              {isW2Busy ? (
                                <Loader2 className="w-3 h-3 animate-spin" />
                              ) : (
                                <Camera className="w-3 h-3 text-[#489E44]" />
                              )}
                              <span>{isW2Busy ? 'Uploading...' : 'Photo #2'}</span>
                              <input
                                type="file"
                                accept="image/*"
                                className="hidden"
                                onChange={(e) => void handleWaterMeterPhoto(e, unit, 2)}
                                disabled={Boolean(ocrBusyKey)}
                              />
                            </label>
                          )}
                        </div>
                        <div className="grid grid-cols-2 gap-2">
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                              Opening #2
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.prevReading2}
                              onBlur={() => void flushAutoSave(unit.unit_id)}
                              onChange={(e) =>
                                updateDraft(unit, { prevReading2: e.target.value })
                              }
                              className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-gray-700 min-h-[40px] disabled:bg-gray-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                              Closing #2
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.currReading2}
                              onBlur={() => void flushAutoSave(unit.unit_id)}
                              onChange={(e) =>
                                updateDraft(unit, { currReading2: e.target.value })
                              }
                              className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[40px] disabled:bg-gray-100 disabled:text-gray-600"
                            />
                          </div>
                        </div>
                      </div>
                    )}

                    {/* Live Auto-Calculated Consumption & INR Total */}
                    <div className="flex items-center justify-between rounded-xl border border-emerald-100 bg-emerald-50/70 px-3 py-2 text-xs">
                      <span className="font-mono text-gray-700 tabular-nums">
                        {netConsumption.toLocaleString('en-IN')} L × ₹{waterRate}/L
                      </span>
                      <div className="flex items-center gap-2">
                        {(draft.waterScreenshotUrl || existing?.water_screenshot_url) && (
                          <a
                            href={draft.waterScreenshotUrl || existing?.water_screenshot_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-200 bg-white pl-1 pr-2 py-0.5 text-[10px] font-bold text-[#3E8E41] hover:bg-emerald-50"
                          >
                            <img
                              src={draft.waterScreenshotUrl || existing?.water_screenshot_url}
                              alt="Water Meter"
                              className="w-5 h-5 rounded object-cover border border-emerald-300 bg-white shrink-0"
                            />
                            <span>View Photo</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                        <span className="font-mono font-bold text-[#3E8E41] tabular-nums">
                          {formatINR(waterBillAmount)}
                        </span>
                      </div>
                    </div>

                    {draft.waterOcrNote && (
                      <div className="text-[11px] font-semibold text-[#3E8E41]">
                        {safeUiText(draft.waterOcrNote)}
                      </div>
                    )}
                  </div>

                  {draft.errorMsg && (
                    <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px] font-semibold text-rose-700">
                      {safeUiText(draft.errorMsg)}
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}

        {/* Captured Readings Summary List (Mobile only - Desktop shows full table above) */}
        {!isDesktopLayout && (
          <section className="rounded-2xl border border-gray-100 bg-white shadow-2xs overflow-hidden">
            <div className="px-4 py-3 border-b border-gray-100 text-xs font-bold text-[#0f172a]">
              Captured {formatBillingMonthLabel(billingMonth)} Readings ({monthReadings.length})
            </div>
            <div className="divide-y divide-gray-100">
              {monthReadings.length === 0 ? (
                <div className="p-5 text-center text-xs text-gray-500">
                  No utility readings saved yet for this month.
                </div>
              ) : (
                monthReadings.map((r) => {
                  const u = units.find((item) => item.unit_id === r.unit_id);
                  const p = properties.find((prop) => prop.property_id === r.property_id);
                  return (
                    <button
                      key={r.id}
                      type="button"
                      onClick={() => {
                        setHighlightedUnitId(r.unit_id);
                        unitCardRefs.current[r.unit_id]?.scrollIntoView({
                          behavior: 'smooth',
                          block: 'center',
                        });
                      }}
                      className="w-full text-left px-4 py-3 flex items-center justify-between text-xs hover:bg-gray-50 cursor-pointer min-h-[48px]"
                    >
                      <div>
                        <div className="font-bold text-[#0f172a]">
                          {p?.property_name ? `${p.property_name} · ` : ''}
                          {u?.unit_name || r.unit_id}
                        </div>
                        <div className="text-gray-500 font-mono mt-0.5 tabular-nums">
                          EB: {formatINR(r.eb_bill_amount)} · Water:{' '}
                          {r.net_consumption.toLocaleString('en-IN')} L
                        </div>
                      </div>
                      <span className="font-mono font-bold text-[#3E8E41] tabular-nums">
                        {formatINR(r.water_bill_amount)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          </section>
        )}
      </div>

      {/* Floating Upload/Save Error Toast for Mobile & Desktop */}
      {globalError && (
        <div
          role="alert"
          className="fixed top-4 right-4 left-4 sm:left-auto sm:max-w-sm z-50 flex items-start justify-between gap-2 rounded-xl border border-rose-300 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800 shadow-lg"
        >
          <div className="flex items-start gap-2 min-w-0">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5 text-rose-600" />
            <span className="break-words">{safeUiText(globalError)}</span>
          </div>
          <button
            type="button"
            onClick={() => setGlobalError(null)}
            className="p-0.5 rounded text-rose-500 hover:bg-rose-100 cursor-pointer shrink-0"
            aria-label="Dismiss toast"
          >
            <X className="w-3.5 h-3.5" />
          </button>
        </div>
      )}

      {/* Export Water Reading Sheet Modal (Register Format) */}
      {showExportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="water-export-modal-title"
        >
          <div className="w-[96vw] max-w-3xl max-h-[92vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100 print:hidden">
              <div>
                <div className="text-xs font-mono font-semibold text-[#3E8E41]">
                  {waterExportPayload.houseTitle} ·{' '}
                  {formatBillingMonthLabel(billingMonth)}
                </div>
                <h3
                  id="water-export-modal-title"
                  className="text-base font-bold text-[#0f172a] mt-0.5"
                >
                  Water Reading Register Sheet
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowExportModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close water reading export"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {exportGeneralMeterConfigs.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 print:hidden">
                <div className="text-[11px] font-bold text-amber-900">
                  Optional General Meter Readings (Included at bottom of sheet)
                </div>
                <div className="space-y-2">
                  {exportGeneralMeterConfigs.map((gm) => {
                    const val = generalMeterDrafts[gm.key] || {
                      opening: '',
                      closing: '',
                    };
                    return (
                      <div
                        key={gm.key}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                      >
                        <div className="sm:col-span-6 font-semibold text-[#0f172a]">
                          {gm.label}{' '}
                          <span className="font-mono text-slate-600">
                            (SL: {gm.rr})
                          </span>
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="number"
                            min={0}
                            placeholder="Opening"
                            value={val.opening}
                            onChange={(e) =>
                              setGeneralMeterDrafts((prev) => ({
                                ...prev,
                                [gm.key]: {
                                  opening: e.target.value,
                                  closing: prev[gm.key]?.closing || '',
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="number"
                            min={0}
                            placeholder="Closing"
                            value={val.closing}
                            onChange={(e) =>
                              setGeneralMeterDrafts((prev) => ({
                                ...prev,
                                [gm.key]: {
                                  opening: prev[gm.key]?.opening || '',
                                  closing: e.target.value,
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Exact Register Table Preview */}
            <div className="overflow-x-auto border border-slate-800 bg-white">
              <div className="bg-[#FFFF00] border-b border-slate-800 px-3 py-2 text-center text-sm font-extrabold text-[#0f172a]">
                {formatFullMonthOnlyYearHeading(billingMonth)} Water Reading
                {waterExportPayload.houseTitle &&
                waterExportPayload.houseTitle !== 'All Houses'
                  ? ` — ${waterExportPayload.houseTitle}`
                  : ''}
              </div>
              <table className="w-full min-w-[460px] border-collapse text-xs">
                <thead>
                  <tr className="bg-slate-100 border-b border-slate-800 font-bold text-[#0f172a]">
                    <th className="py-2 px-3 text-left border-r border-slate-400">
                      Floor Details
                    </th>
                    <th className="py-2 px-3 text-right border-r border-slate-400">
                      Opening
                    </th>
                    <th className="py-2 px-3 text-right border-r border-slate-400">
                      Closing
                    </th>
                    <th className="py-2 px-3 text-right">
                      Total Liters
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {waterExportPayload.groups.map((grp, gIdx) =>
                    grp.isHouseHeader ? (
                      <tr
                        key={`house-${grp.unitHeader}-${gIdx}`}
                        className="border-b border-slate-800 bg-[#DCFCE7]"
                      >
                        <td
                          colSpan={4}
                          className="py-2 px-3 text-left font-extrabold text-[#14532D] uppercase tracking-wide"
                        >
                          {grp.unitHeader}
                        </td>
                      </tr>
                    ) : (
                      <React.Fragment key={`${grp.unitHeader}-${gIdx}`}>
                        <tr
                          className={`border-b border-slate-700 ${
                            grp.isGeneral ? 'bg-[#FDE047]' : 'bg-[#FEF08A]'
                          }`}
                        >
                          <td
                            colSpan={4}
                            className="py-1.5 px-3 text-left font-extrabold text-[#0f172a]"
                          >
                            {grp.unitHeader}
                          </td>
                        </tr>
                        {grp.meters.map((m, mIdx) => (
                        <tr
                          key={`${grp.unitHeader}-${m.meterSlNo}-${mIdx}`}
                          className="bg-white border-b border-slate-300"
                        >
                          <td className="py-1.5 px-3 border-r border-slate-300 text-slate-900">
                            Meter SL. No.{' '}
                            <span className="font-mono font-bold">
                              {m.meterSlNo}
                            </span>
                          </td>
                          <td className="py-1.5 px-3 border-r border-slate-300 text-right font-mono tabular-nums">
                            {m.opening !== null
                              ? Math.round(m.opening).toLocaleString('en-IN')
                              : '—'}
                          </td>
                          <td className="py-1.5 px-3 border-r border-slate-300 text-right font-mono tabular-nums font-semibold">
                            {m.closing !== null
                              ? Math.round(m.closing).toLocaleString('en-IN')
                              : '—'}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums font-bold text-[#166534]">
                            {m.totalLiters !== null
                              ? `${Math.round(m.totalLiters).toLocaleString('en-IN')} L`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  ))}
                </tbody>
                <tfoot>
                  <tr className="border-t-2 border-slate-800 font-extrabold text-[#0f172a]">
                    <td className="py-2 px-3 bg-[#FFFF00] border-r border-slate-500">
                      Total Water Consumption
                    </td>
                    <td className="py-2 px-3 bg-[#FFC000] border-r border-slate-500 text-right">
                      —
                    </td>
                    <td className="py-2 px-3 bg-[#FFC000] border-r border-slate-500 text-right">
                      —
                    </td>
                    <td className="py-2 px-3 bg-[#FFC000] text-right font-mono tabular-nums">
                      {waterExportPayload.totalLiters.toLocaleString('en-IN')} L
                    </td>
                  </tr>
                </tfoot>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 print:hidden">
              <button
                type="button"
                disabled={isExportingPng}
                onClick={() => void handleDownloadWaterReadingPng()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#489E44] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer min-h-[42px]"
              >
                <Download className="w-4 h-4" />
                <span>{isExportingPng ? 'Generating...' : 'Download PNG'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadWaterReadingPdf}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f172a] px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer min-h-[42px]"
              >
                <Download className="w-4 h-4" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[42px]"
              >
                <Printer className="w-4 h-4" />
                <span>Print Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Export EB (BESCOM / KEB) Bill Sheet Modal (Exact Register Format) */}
      {showEbExportModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="eb-export-modal-title"
        >
          <div className="w-[96vw] max-w-4xl max-h-[92vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100 print:hidden">
              <div>
                <div className="text-xs font-mono font-semibold text-amber-700">
                  {ebExportPayload.houseTitle} ·{' '}
                  {formatBillingMonthLabel(billingMonth)}
                </div>
                <h3
                  id="eb-export-modal-title"
                  className="text-base font-bold text-[#0f172a] mt-0.5"
                >
                  KEB (BESCOM) Bill Register Sheet
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowEbExportModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close EB bill export"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {ebExportHouses.length > 0 && (
              <div className="rounded-xl border border-amber-200 bg-amber-50/70 p-3 space-y-2 print:hidden">
                <div className="text-[11px] font-bold text-amber-900">
                  Common Motor KEB Details (Auto-loaded from House &amp; Maintenance; adjust if needed)
                </div>
                <div className="space-y-2">
                  {ebExportHouses.map((h) => {
                    const maintBill = houseMaintenanceBills.find(
                      (m) =>
                        m.property_id === h.property_id &&
                        m.billing_month === billingMonth
                    );
                    const override = ebCommonOverrides[h.property_id] || {};
                    const accVal =
                      override.accId !== undefined
                        ? override.accId
                        : h.common_eb_account_number || '';
                    const amtVal =
                      override.amount !== undefined
                        ? override.amount
                        : String(Math.round(maintBill?.common_eb_amount ?? 0));

                    return (
                      <div
                        key={h.property_id}
                        className="grid grid-cols-1 sm:grid-cols-12 gap-2 items-center text-xs"
                      >
                        <div className="sm:col-span-5 font-semibold text-[#0f172a]">
                          Motor KEB {h.property_name}{' '}
                          <span className="font-mono text-slate-600 text-[11px]">
                            (RR: {h.common_eb_rr_number || 'N/A'})
                          </span>
                        </div>
                        <div className="sm:col-span-4">
                          <input
                            type="text"
                            placeholder="KEB Account ID"
                            value={accVal}
                            onChange={(e) =>
                              setEbCommonOverrides((prev) => ({
                                ...prev,
                                [h.property_id]: {
                                  ...prev[h.property_id],
                                  accId: e.target.value,
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 font-mono text-xs text-[#0f172a]"
                          />
                        </div>
                        <div className="sm:col-span-3">
                          <input
                            type="number"
                            min={0}
                            placeholder="Motor Bill ₹"
                            value={amtVal}
                            onChange={(e) =>
                              setEbCommonOverrides((prev) => ({
                                ...prev,
                                [h.property_id]: {
                                  ...prev[h.property_id],
                                  amount: e.target.value,
                                },
                              }))
                            }
                            className="w-full rounded-lg border border-amber-300 bg-white px-2.5 py-1.5 text-right font-mono text-xs font-bold text-[#0f172a]"
                          />
                        </div>
                      </div>
                    );
                  })}
                </div>
              </div>
            )}

            {/* Exact BESCOM Register Table Preview */}
            <div className="overflow-x-auto border border-slate-800 bg-white">
              <table className="w-full min-w-[600px] border-collapse text-xs">
                <thead>
                  <tr className="bg-[#FFFF00] border-b border-slate-800 text-black font-extrabold">
                    <th
                      colSpan={2}
                      className="py-2.5 px-3 text-left text-sm border-r border-slate-800"
                    >
                      {formatEbBannerTitle(ebExportPayload)}
                    </th>
                    <th className="py-2.5 px-3 text-center text-sm w-[120px]">
                      Bescom
                    </th>
                  </tr>
                </thead>
                <tbody>
                  {ebExportPayload.rows.map((row, idx) =>
                    row.kind === 'househeader' ? (
                      <tr
                        key={`eb-house-${idx}`}
                        className="bg-slate-200 border-b border-slate-700 font-extrabold text-[#0f172a]"
                      >
                        <td colSpan={3} className="py-2 px-3 text-left">
                          {row.leftText}
                        </td>
                      </tr>
                    ) : row.kind === 'motor' ? (
                      <tr
                        key={`eb-motor-${idx}`}
                        className="bg-white border-b border-slate-700"
                      >
                        <td className="py-2 px-3 border-r border-slate-700 font-bold text-black bg-white">
                          {row.leftText}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-700 font-bold text-[#cc0000] bg-white">
                          {row.middleText}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-black bg-white tabular-nums">
                          {Math.round(row.rightAmount ?? 0)}
                        </td>
                      </tr>
                    ) : (
                      <tr
                        key={`eb-unit-${idx}`}
                        className="border-b border-slate-700"
                      >
                        <td className="py-2 px-3 border-r border-slate-700 font-semibold text-black bg-[#d9ead3]">
                          {row.leftText}
                        </td>
                        <td className="py-2 px-3 border-r border-slate-700 font-bold text-[#cc0000] bg-white">
                          {row.middleText}
                        </td>
                        <td className="py-2 px-3 text-center font-bold text-black bg-white tabular-nums">
                          {Math.round(row.rightAmount ?? 0)}
                        </td>
                      </tr>
                    )
                  )}
                </tbody>
              </table>
            </div>

            <div className="grid grid-cols-1 sm:grid-cols-3 gap-2.5 print:hidden">
              <button
                type="button"
                disabled={isExportingEbPng}
                onClick={() => void handleDownloadEbBillPng()}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#489E44] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-60 cursor-pointer min-h-[42px]"
              >
                <Download className="w-4 h-4" />
                <span>{isExportingEbPng ? 'Generating...' : 'Download PNG'}</span>
              </button>
              <button
                type="button"
                onClick={handleDownloadEbBillPdf}
                className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f172a] px-4 py-2.5 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer min-h-[42px]"
              >
                <Download className="w-4 h-4" />
                <span>Download PDF</span>
              </button>
              <button
                type="button"
                onClick={() => window.print()}
                className="inline-flex items-center justify-center gap-2 rounded-xl border border-gray-200 bg-white px-4 py-2.5 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[42px]"
              >
                <Printer className="w-4 h-4" />
                <span>Print Sheet</span>
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Interactive Bulk Photo Review & Assignment Modal */}
      {showBulkReviewModal && (
        <div
          className="fixed inset-0 z-50 flex items-end sm:items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-0 sm:p-4"
          role="dialog"
          aria-modal="true"
          aria-labelledby="bulk-review-modal-title"
        >
          <div className="w-full sm:w-[96vw] sm:max-w-3xl max-h-[92vh] flex flex-col rounded-t-2xl sm:rounded-2xl border border-gray-200 bg-white shadow-2xl overflow-hidden">
            {/* Modal Header */}
            <div className="px-4 py-3.5 border-b border-slate-200 bg-slate-50 flex items-start justify-between gap-3 shrink-0">
              <div className="min-w-0">
                <div className="flex flex-wrap items-center gap-2">
                  <span className="text-[11px] font-mono font-bold text-[#3E8E41]">
                    {selectedHouseObj?.property_name || 'All Houses'} ·{' '}
                    {formatBillingMonthLabel(billingMonth)}
                  </span>
                  {isBulkProcessing ? (
                    <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                      <Loader2 className="w-3 h-3 animate-spin" />
                      <span>
                        Scanning {bulkProgress.done}/{bulkProgress.total}
                      </span>
                    </span>
                  ) : (
                    <>
                      <span className="rounded-full bg-emerald-100 px-2 py-0.5 text-[10px] font-bold text-[#3E8E41]">
                        {bulkItems.filter((i) => i.status === 'saved').length} Saved
                      </span>
                      {bulkItems.filter((i) => i.status === 'needs_review').length > 0 && (
                        <span className="rounded-full bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-800">
                          {bulkItems.filter((i) => i.status === 'needs_review').length}{' '}
                          Needs Review
                        </span>
                      )}
                    </>
                  )}
                </div>
                <h3
                  id="bulk-review-modal-title"
                  className="text-sm sm:text-base font-extrabold text-[#0f172a] mt-0.5"
                >
                  Bulk Meter Photo Review &amp; Assignment
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowBulkReviewModal(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-200/70 hover:text-slate-700 cursor-pointer shrink-0"
                aria-label="Close bulk review modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            {/* Modal Body */}
            <div className="flex-1 overflow-y-auto p-3.5 sm:p-4 space-y-3 bg-slate-50/40">
              {bulkItems.map((item) => {
                const parsedTarget = parseBulkAssignTarget(item.assignTarget);
                const matchedUnit = parsedTarget
                  ? units.find((u) => u.unit_id === parsedTarget.unitId) || null
                  : null;
                const matchedDraft = matchedUnit
                  ? drafts[matchedUnit.unit_id] ||
                    buildInitialDraftForUnit(
                      matchedUnit,
                      billingMonth,
                      utilityReadings,
                      tenants
                    )
                  : null;
                const isWaterMode =
                  parsedTarget?.kind === 'water1' ||
                  parsedTarget?.kind === 'water2' ||
                  (!parsedTarget && item.photoKind === 'water_meter');
                const isEbMode =
                  parsedTarget?.kind === 'eb' ||
                  (!parsedTarget && item.photoKind === 'eb_bill');

                const openingReference =
                  matchedDraft && parsedTarget?.kind === 'water2'
                    ? matchedDraft.prevReading2
                    : matchedDraft?.prevReading1;

                return (
                  <div
                    key={item.localId}
                    className={`rounded-xl border bg-white p-3 shadow-2xs transition-colors ${
                      item.status === 'error'
                        ? 'border-rose-300 bg-rose-50/40'
                        : item.status === 'saved' && !item.dirtyInModal
                          ? 'border-emerald-200'
                          : 'border-amber-300 bg-amber-50/20'
                    }`}
                  >
                    <div className="flex items-start gap-3">
                      {/* Clickable Photo Thumbnail */}
                      <a
                        href={item.uploadedUrl || item.thumbnailUrl}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="shrink-0 group relative rounded-lg overflow-hidden border border-slate-200 w-16 h-16 sm:w-20 sm:h-20 bg-slate-100 block"
                        title="Open full-size photo"
                      >
                        <img
                          src={item.thumbnailUrl}
                          alt={item.fileName}
                          className="w-full h-full object-cover"
                        />
                        <span className="absolute bottom-0 inset-x-0 bg-black/55 text-white text-[9px] font-bold text-center py-0.5 opacity-90 group-hover:opacity-100">
                          Zoom
                        </span>
                      </a>

                      {/* Details & Controls */}
                      <div className="flex-1 min-w-0 space-y-2">
                        <div className="flex flex-wrap items-center justify-between gap-1.5">
                          <div className="flex flex-wrap items-center gap-1.5 min-w-0">
                            <span className="text-xs font-bold text-[#0f172a] truncate max-w-[180px] sm:max-w-[240px]">
                              {item.fileName}
                            </span>
                            <span
                              className={`inline-flex items-center gap-1 rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                item.photoKind === 'water_meter'
                                  ? 'bg-sky-50 text-sky-700 border border-sky-200'
                                  : item.photoKind === 'eb_bill'
                                    ? 'bg-amber-50 text-amber-800 border border-amber-200'
                                    : 'bg-slate-100 text-slate-600'
                              }`}
                            >
                              {item.photoKind === 'water_meter'
                                ? 'Water Meter'
                                : item.photoKind === 'eb_bill'
                                  ? 'BESCOM Bill'
                                  : 'Unclassified'}
                            </span>
                          </div>

                          {item.status === 'processing' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-50 border border-amber-200 px-2 py-0.5 text-[10px] font-bold text-amber-700">
                              <Loader2 className="w-2.5 h-2.5 animate-spin" />
                              <span>Analyzing...</span>
                            </span>
                          ) : item.status === 'error' ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-rose-100 px-2 py-0.5 text-[10px] font-bold text-rose-700">
                              Upload Error
                            </span>
                          ) : item.status === 'saved' && !item.dirtyInModal ? (
                            <span className="inline-flex items-center gap-1 rounded-full bg-emerald-50 border border-emerald-200 px-2 py-0.5 text-[10px] font-bold text-[#3E8E41]">
                              <Check className="w-2.5 h-2.5" />
                              <span>Saved ✓</span>
                            </span>
                          ) : (
                            <span className="inline-flex items-center gap-1 rounded-full bg-amber-100 border border-amber-300 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                              <AlertTriangle className="w-2.5 h-2.5" />
                              <span>
                                {item.lowConfidence && !item.ocrSkipped
                                  ? 'Verify / Obscured Digits'
                                  : 'Needs Assignment'}
                              </span>
                            </span>
                          )}
                        </div>

                        {/* Detected Serial / RR / Cap Note */}
                        {item.status !== 'processing' && (
                          <div className="flex flex-wrap items-center gap-x-3 gap-y-0.5 text-[11px] text-slate-600">
                            {item.detectedSerialOrRr && (
                              <span>
                                Serial / RR:{' '}
                                <strong className="font-mono text-[#0f172a]">
                                  {item.detectedSerialOrRr}
                                </strong>
                              </span>
                            )}
                            {item.detectedAccountId && (
                              <span>
                                Acct ID:{' '}
                                <strong className="font-mono text-[#0f172a]">
                                  {item.detectedAccountId}
                                </strong>
                              </span>
                            )}
                            {item.handwrittenFloorHint && (
                              <span>
                                Cap Note:{' '}
                                <strong className="text-[#3E8E41]">
                                  &ldquo;{item.handwrittenFloorHint}&rdquo;
                                </strong>
                              </span>
                            )}
                          </div>
                        )}

                        {item.errorMsg ? (
                          <div className="text-[11px] font-semibold text-rose-700">
                            {safeUiText(item.errorMsg)}
                          </div>
                        ) : item.confidenceReason && item.status !== 'processing' ? (
                          <div className="text-[10px] text-slate-500 leading-snug">
                            {safeUiText(item.confidenceReason)}
                          </div>
                        ) : null}

                        {/* Unit / Meter Selector + Inline Numeric Inputs */}
                        {item.status !== 'processing' && item.status !== 'error' && (
                          <div className="grid grid-cols-1 sm:grid-cols-12 gap-2 pt-1 items-end">
                            <div className={isEbMode ? 'sm:col-span-4' : 'sm:col-span-6'}>
                              <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                Matched Tenant / Unit &amp; Meter
                              </label>
                              <select
                                value={item.assignTarget}
                                onChange={(e) => {
                                  const nextTarget = e.target
                                    .value as BulkAssignTarget;
                                  const parsed = parseBulkAssignTarget(nextTarget);
                                  updateBulkItemField(item.localId, {
                                    assignTarget: nextTarget,
                                    photoKind: parsed
                                      ? parsed.kind === 'eb'
                                        ? 'eb_bill'
                                        : 'water_meter'
                                      : item.photoKind,
                                  });
                                }}
                                className={`w-full rounded-lg border px-2 py-1.5 text-[11px] font-semibold text-[#0f172a] bg-white min-h-[34px] ${
                                  !item.assignTarget
                                    ? 'border-amber-400 bg-amber-50/40'
                                    : 'border-slate-300'
                                }`}
                              >
                                <option value="">— Select Unit &amp; Meter —</option>
                                {propertyUnits.map((u) => {
                                  const uTitle = getUnitDisplayName(
                                    u,
                                    tenants,
                                    getUnitOriginalName(u) || u.unit_name
                                  );
                                  return (
                                    <React.Fragment key={u.unit_id}>
                                      <option value={`water1:${u.unit_id}`}>
                                        {uTitle} ({u.floor}) — Water #1 (
                                        {u.water_rr_number || 'N/A'})
                                      </option>
                                      {u.water_rr_number2 && (
                                        <option value={`water2:${u.unit_id}`}>
                                          {uTitle} ({u.floor}) — Water #2 (
                                          {u.water_rr_number2})
                                        </option>
                                      )}
                                      <option value={`eb:${u.unit_id}`}>
                                        {uTitle} ({u.floor}) — BESCOM/EB (
                                        {formatUnitEbDisplay(
                                          u.eb_rr_number,
                                          u.eb_account_number
                                        )}
                                        )
                                      </option>
                                    </React.Fragment>
                                  );
                                })}
                              </select>
                            </div>

                            {isEbMode ? (
                              <>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                    EB Bill (₹)
                                  </label>
                                  <input
                                    type="number"
                                    min={0}
                                    inputMode="numeric"
                                    placeholder="Amount ₹"
                                    value={item.ebBillAmountInput}
                                    onChange={(e) =>
                                      updateBulkItemField(item.localId, {
                                        ebBillAmountInput: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-2 py-1.5 text-right font-mono text-xs font-bold text-[#0f172a] min-h-[34px]"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                    Bill Date
                                  </label>
                                  <input
                                    type="date"
                                    value={item.ebBillDateInput}
                                    onChange={(e) =>
                                      updateBulkItemField(item.localId, {
                                        ebBillDateInput: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 font-mono text-[11px] text-[#0f172a] min-h-[34px]"
                                  />
                                </div>
                                <div className="sm:col-span-2">
                                  <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                    Due Date
                                  </label>
                                  <input
                                    type="date"
                                    value={item.ebDueDateInput}
                                    onChange={(e) =>
                                      updateBulkItemField(item.localId, {
                                        ebDueDateInput: e.target.value,
                                      })
                                    }
                                    className="w-full rounded-lg border border-slate-300 bg-white px-1.5 py-1.5 font-mono text-[11px] font-bold text-[#0f172a] min-h-[34px]"
                                  />
                                </div>
                              </>
                            ) : (
                              <div className="sm:col-span-4">
                                <label className="block text-[10px] font-bold text-slate-600 mb-0.5">
                                  Closing Reading (L)
                                  {openingReference !== undefined
                                    ? ` · Open: ${openingReference}`
                                    : ''}
                                </label>
                                <input
                                  type="number"
                                  min={0}
                                  inputMode="numeric"
                                  placeholder={
                                    item.lowConfidence || !isWaterMode
                                      ? 'Type obscured digits'
                                      : 'Closing reading'
                                  }
                                  value={item.waterReadingInput}
                                  onChange={(e) =>
                                    updateBulkItemField(item.localId, {
                                      waterReadingInput: e.target.value,
                                    })
                                  }
                                  className={`w-full rounded-lg border px-2 py-1.5 text-right font-mono text-xs font-bold text-[#0f172a] min-h-[34px] ${
                                    item.lowConfidence && item.waterReadingInput === ''
                                      ? 'border-amber-400 bg-amber-50/50'
                                      : 'border-slate-300 bg-white'
                                  }`}
                                />
                              </div>
                            )}

                            <div className="sm:col-span-2 flex justify-end">
                              <button
                                type="button"
                                disabled={
                                  !item.assignTarget ||
                                  !item.uploadedUrl ||
                                  isBulkSavingModal ||
                                  (item.status === 'saved' && !item.dirtyInModal)
                                }
                                onClick={() => void handleApplySingleBulkItem(item)}
                                className="w-full inline-flex items-center justify-center gap-1 rounded-lg bg-[#0f172a] px-2.5 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 cursor-pointer disabled:cursor-not-allowed min-h-[34px]"
                              >
                                <Check className="w-3 h-3" />
                                <span>
                                  {item.status === 'saved' && !item.dirtyInModal
                                    ? 'Saved'
                                    : 'Apply'}
                                </span>
                              </button>
                            </div>
                          </div>
                        )}
                      </div>
                    </div>
                  </div>
                );
              })}
            </div>

            {/* Modal Footer */}
            <div className="px-4 py-3 border-t border-slate-200 bg-white flex flex-wrap items-center justify-between gap-2.5 shrink-0">
              <div className="text-[11px] text-slate-500">
                Matched photos save automatically; obscured or unassigned photos can be updated here.
              </div>
              <div className="flex items-center gap-2 ml-auto">
                <button
                  type="button"
                  onClick={() => setShowBulkReviewModal(false)}
                  className="rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer min-h-[38px]"
                >
                  Close
                </button>
                <button
                  type="button"
                  disabled={
                    isBulkProcessing ||
                    isBulkSavingModal ||
                    bulkItems.every(
                      (i) => !i.assignTarget || !i.uploadedUrl || i.status === 'error'
                    )
                  }
                  onClick={() => void handleSaveAllBulkReviewItems()}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#489E44] px-4 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-50 cursor-pointer min-h-[38px]"
                >
                  {isBulkSavingModal ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Check className="w-3.5 h-3.5" />
                  )}
                  <span>
                    {isBulkSavingModal ? 'Saving...' : 'Save All Reviewed Changes'}
                  </span>
                </button>
              </div>
            </div>
          </div>
        </div>
      )}

      {/* Sticky Bottom Action Bar (Mobile only) */}
      {!isReadOnly && !isDesktopLayout && (
        <div className="fixed bottom-16 left-0 right-0 z-30 print:hidden">
          <div className="max-w-md mx-auto bg-white/95 backdrop-blur-md border-t border-gray-200 px-4 py-2.5 shadow-sm">
            <button
              type="button"
              disabled={filteredUnits.length === 0 || isSavingReadings}
              onClick={() => void handleSaveAll()}
              className="w-full min-h-[48px] inline-flex items-center justify-center gap-2 rounded-2xl bg-[#489E44] px-5 py-3 text-sm font-semibold text-white hover:bg-[#3E8E41] disabled:bg-gray-300 disabled:text-gray-500 cursor-pointer disabled:cursor-not-allowed shadow-xs active:scale-[0.99] transition-transform"
            >
              <Gauge className="w-4 h-4" />
              <span>{isSavingReadings ? 'Saving...' : ctaLabel}</span>
            </button>
          </div>
        </div>
      )}
    </div>

    {/* Dedicated Print-Only Register Sheet View */}
    {(showEbExportModal || showExportModal) && (
      <div className="hidden print:block p-4 bg-white text-black">
        {showEbExportModal ? (
          <div className="border border-slate-800 bg-white">
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-[#FFFF00] border-b border-slate-800 text-black font-extrabold">
                  <th
                    colSpan={2}
                    className="py-2.5 px-3 text-left text-sm border-r border-slate-800"
                  >
                    {formatEbBannerTitle(ebExportPayload)}
                  </th>
                  <th className="py-2.5 px-3 text-center text-sm w-[110px]">
                    Bescom
                  </th>
                </tr>
              </thead>
              <tbody>
                {ebExportPayload.rows.map((row, idx) =>
                  row.kind === 'househeader' ? (
                    <tr
                      key={`print-eb-house-${idx}`}
                      className="bg-slate-200 border-b border-slate-700 font-extrabold text-[#0f172a]"
                    >
                      <td colSpan={3} className="py-2 px-3 text-left">
                        {row.leftText}
                      </td>
                    </tr>
                  ) : row.kind === 'motor' ? (
                    <tr
                      key={`print-eb-motor-${idx}`}
                      className="bg-white border-b border-slate-700"
                    >
                      <td className="py-2 px-3 border-r border-slate-700 font-bold text-black bg-white">
                        {row.leftText}
                      </td>
                      <td className="py-2 px-3 border-r border-slate-700 font-bold text-[#cc0000] bg-white">
                        {row.middleText}
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-black bg-white tabular-nums">
                        {Math.round(row.rightAmount ?? 0)}
                      </td>
                    </tr>
                  ) : (
                    <tr
                      key={`print-eb-unit-${idx}`}
                      className="border-b border-slate-700"
                    >
                      <td className="py-2 px-3 border-r border-slate-700 font-semibold text-black bg-[#d9ead3]">
                        {row.leftText}
                      </td>
                      <td className="py-2 px-3 border-r border-slate-700 font-bold text-[#cc0000] bg-white">
                        {row.middleText}
                      </td>
                      <td className="py-2 px-3 text-center font-bold text-black bg-white tabular-nums">
                        {Math.round(row.rightAmount ?? 0)}
                      </td>
                    </tr>
                  )
                )}
              </tbody>
            </table>
          </div>
        ) : (
          <div className="border border-slate-800 bg-white">
            <div className="bg-[#FFFF00] border-b border-slate-800 px-3 py-2 text-center text-sm font-extrabold text-[#0f172a]">
              {formatFullMonthOnlyYearHeading(billingMonth)} Water Reading
              {waterExportPayload.houseTitle &&
              waterExportPayload.houseTitle !== 'All Houses'
                ? ` — ${waterExportPayload.houseTitle}`
                : ''}
            </div>
            <table className="w-full border-collapse text-xs">
              <thead>
                <tr className="bg-slate-100 border-b border-slate-800 font-bold text-[#0f172a]">
                  <th className="py-2 px-3 text-left border-r border-slate-400">
                    Floor Details
                  </th>
                  <th className="py-2 px-3 text-right border-r border-slate-400">
                    Opening
                  </th>
                  <th className="py-2 px-3 text-right border-r border-slate-400">
                    Closing
                  </th>
                  <th className="py-2 px-3 text-right">Total Liters</th>
                </tr>
              </thead>
              <tbody>
                {waterExportPayload.groups.map((grp, gIdx) =>
                  grp.isHouseHeader ? (
                    <tr
                      key={`print-w-house-${gIdx}`}
                      className="border-b border-slate-800 bg-[#DCFCE7]"
                    >
                      <td
                        colSpan={4}
                        className="py-2 px-3 text-left font-extrabold text-[#14532D] uppercase"
                      >
                        {grp.unitHeader}
                      </td>
                    </tr>
                  ) : (
                    <React.Fragment key={`print-w-grp-${gIdx}`}>
                      <tr
                        className={`border-b border-slate-700 ${
                          grp.isGeneral ? 'bg-[#FDE047]' : 'bg-[#FEF08A]'
                        }`}
                      >
                        <td
                          colSpan={4}
                          className="py-1.5 px-3 text-left font-extrabold text-[#0f172a]"
                        >
                          {grp.unitHeader}
                        </td>
                      </tr>
                      {grp.meters.map((m, mIdx) => (
                        <tr
                          key={`print-w-m-${gIdx}-${mIdx}`}
                          className="bg-white border-b border-slate-300"
                        >
                          <td className="py-1.5 px-3 border-r border-slate-300 text-slate-900">
                            Meter SL. No.{' '}
                            <span className="font-mono font-bold">
                              {m.meterSlNo}
                            </span>
                          </td>
                          <td className="py-1.5 px-3 border-r border-slate-300 text-right font-mono tabular-nums">
                            {m.opening !== null
                              ? Math.round(m.opening).toLocaleString('en-IN')
                              : '—'}
                          </td>
                          <td className="py-1.5 px-3 border-r border-slate-300 text-right font-mono tabular-nums font-semibold">
                            {m.closing !== null
                              ? Math.round(m.closing).toLocaleString('en-IN')
                              : '—'}
                          </td>
                          <td className="py-1.5 px-3 text-right font-mono tabular-nums font-bold text-[#166534]">
                            {m.totalLiters !== null
                              ? `${Math.round(m.totalLiters).toLocaleString('en-IN')} L`
                              : '—'}
                          </td>
                        </tr>
                      ))}
                    </React.Fragment>
                  )
                )}
              </tbody>
              <tfoot>
                <tr className="border-t-2 border-slate-800 font-extrabold text-[#0f172a]">
                  <td className="py-2 px-3 bg-[#FFFF00] border-r border-slate-500">
                    Total Water Consumption
                  </td>
                  <td className="py-2 px-3 bg-[#FFC000] border-r border-slate-500 text-right">
                    —
                  </td>
                  <td className="py-2 px-3 bg-[#FFC000] border-r border-slate-500 text-right">
                    —
                  </td>
                  <td className="py-2 px-3 bg-[#FFC000] text-right font-mono tabular-nums">
                    {waterExportPayload.totalLiters.toLocaleString('en-IN')} L
                  </td>
                </tr>
              </tfoot>
            </table>
          </div>
        )}
      </div>
    )}
    </>
  );
};
