import React, { useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertCircle,
  Camera,
  Check,
  ChevronLeft,
  ChevronRight,
  Droplets,
  ExternalLink,
  Gauge,
  Image as ImageIcon,
  Loader2,
  Maximize2,
  Minimize2,
  Zap,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  PropertyHouse,
  TenantRecord,
  Unit,
  UtilityReading,
} from '../types/estate';
import {
  formatBillingMonthLabel,
  formatFullMonthOnlyYearHeading,
  formatINR,
  getFloorSortRank,
  getUnitDisplayName,
  getUnitOriginalName,
} from '../utils/billingEngine';
import { uploadBillScreenshot } from '../lib/supabase';
import {
  EbOcrResult,
  extractBillOrMeterWithGemini,
  WaterMeterOcrResult,
} from '../services/ocrService';
import { formatErrorMessage, safeUiText } from '../utils/errorFormat';
import { MobileShellHeader } from './MobileShellHeader';

interface UtilityMeterCaptureProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  utilityReadings: UtilityReading[];
  billingMonth: string;
  selectedPropertyId: string;
  onBack: () => void;
  onChangeBillingMonth: (month: string) => void;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  initialUnitId?: string | null;
  onSaveUtilityReading?: (
    reading: UtilityReading,
    isNew: boolean
  ) => Promise<boolean> | boolean | void;
  onSaveUtilityReadingsBatch?: (
    readings: UtilityReading[]
  ) => Promise<boolean> | boolean | void;
  isReadOnly?: boolean;
}

interface UnitMeterDraft {
  ebPrevReading: string;
  ebCurrReading: string;
  ebBillAmount: string;
  ebScreenshotUrl: string;
  prevReading1: string;
  currReading1: string;
  prevReading2: string;
  currReading2: string;
  waterScreenshotUrl: string;
  isDirty: boolean;
  ebOcrNote: string | null;
  waterOcrNote: string | null;
  errorMsg: string | null;
}

function buildInitialDraftForUnit(
  unit: Unit,
  billingMonth: string,
  utilityReadings: UtilityReading[]
): UnitMeterDraft {
  const existing = utilityReadings.find(
    (r) => r.unit_id === unit.unit_id && r.billing_month === billingMonth
  );

  if (existing) {
    return {
      ebPrevReading: String(existing.eb_prev_reading ?? 0),
      ebCurrReading: String(existing.eb_curr_reading ?? 0),
      ebBillAmount: String(existing.eb_bill_amount),
      ebScreenshotUrl: existing.eb_screenshot_url || '',
      prevReading1: String(existing.prev_reading_1),
      currReading1: String(existing.curr_reading_1),
      prevReading2: String(existing.prev_reading_2),
      currReading2: String(existing.curr_reading_2),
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

  const prev1 =
    priorReadings[0]?.curr_reading_1 ?? unit.last_water_reading_1 ?? 0;
  const prev2 =
    priorReadings[0]?.curr_reading_2 ?? unit.last_water_reading_2 ?? 0;
  const ebPrev = priorReadings[0]?.eb_curr_reading ?? 0;

  return {
    ebPrevReading: String(ebPrev),
    ebCurrReading: String(ebPrev),
    ebBillAmount: '0',
    ebScreenshotUrl: '',
    prevReading1: String(prev1),
    currReading1: String(prev1),
    prevReading2: String(prev2),
    currReading2: String(prev2),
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
  const [previewTab, setPreviewTab] = useState<'eb' | 'water'>('eb');
  const [isImageExpanded, setIsImageExpanded] = useState(false);

  const unitCardRefs = useRef<Record<string, HTMLDivElement | null>>({});
  const lastMonthRef = useRef<string>(billingMonth);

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

  // Seed / refresh clean drafts when billingMonth, units, or utilityReadings change
  useEffect(() => {
    const monthChanged = lastMonthRef.current !== billingMonth;
    lastMonthRef.current = billingMonth;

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
            utilityReadings
          );
        }
      });
      return next;
    });

    if (monthChanged) {
      setGlobalError(null);
      setSavedToast(null);
    }
  }, [units, utilityReadings, billingMonth]);

  const propertyUnits = useMemo(() => {
    const base =
      selectedPropertyId === 'ALL'
        ? units
        : units.filter((u) => u.property_id === selectedPropertyId);
    return [...base].sort((a, b) => {
      if (a.property_id !== b.property_id) {
        return a.property_id.localeCompare(b.property_id);
      }
      const rankDiff = getFloorSortRank(a.floor) - getFloorSortRank(b.floor);
      if (rankDiff !== 0) return rankDiff;
      return a.unit_name.localeCompare(b.unit_name);
    });
  }, [units, selectedPropertyId]);

  const availableFloors = useMemo(() => {
    const set = new Set<string>();
    propertyUnits.forEach((u) => set.add(u.floor));
    return Array.from(set).sort(
      (a, b) => getFloorSortRank(a) - getFloorSortRank(b)
    );
  }, [propertyUnits]);

  const filteredUnits = useMemo(
    () =>
      floorFilter === 'ALL'
        ? propertyUnits
        : propertyUnits.filter((u) => u.floor === floorFilter),
    [propertyUnits, floorFilter]
  );

  const monthOptions = useMemo(() => {
    const defaults = ['2026-12', '2026-11', '2026-10'];
    return defaults.includes(billingMonth)
      ? defaults
      : [billingMonth, ...defaults];
  }, [billingMonth]);

  const updateDraft = (
    unit: Unit,
    patch: Partial<UnitMeterDraft>,
    markDirty = true
  ) => {
    setDrafts((prev) => {
      const base =
        prev[unit.unit_id] ||
        buildInitialDraftForUnit(unit, billingMonth, utilityReadings);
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
    setPreviewTab('eb');
    const key = `${unit.unit_id}:eb`;
    setOcrBusyKey(key);
    updateDraft(unit, { errorMsg: null, ebOcrNote: null }, false);

    try {
      const [uploadRes, ocrRes] = await Promise.allSettled([
        uploadBillScreenshot(file, `unit-eb/${billingMonth}/${unit.unit_id}`),
        extractBillOrMeterWithGemini(file, 'eb_bill') as Promise<EbOcrResult>,
      ]);

      const patch: Partial<UnitMeterDraft> = {};
      let uploadNote = '';

      if (uploadRes.status === 'fulfilled') {
        patch.ebScreenshotUrl = uploadRes.value;
        uploadNote = 'Screenshot uploaded';
      }

      if (ocrRes.status === 'fulfilled') {
        const res = ocrRes.value;
        if (typeof res.bill_amount === 'number' && !Number.isNaN(res.bill_amount)) {
          patch.ebBillAmount = String(res.bill_amount);
          patch.ebOcrNote = `${uploadNote ? `${uploadNote} · ` : ''}Gemini OCR: ${formatINR(
            res.bill_amount
          )} (${res.confidence} confidence)${res.rr_number ? ` · RR: ${res.rr_number}` : ''}`;
        } else {
          patch.ebOcrNote = uploadNote
            ? `${uploadNote}. Enter EB amount manually if OCR missed it.`
            : null;
          if (!uploadNote) {
            patch.errorMsg = 'Could not detect EB bill amount from image.';
          }
        }
      } else {
        if (uploadNote) {
          patch.ebOcrNote = `${uploadNote}.`;
        }
        patch.errorMsg = formatErrorMessage(
          ocrRes.reason,
          uploadRes.status === 'rejected'
            ? formatErrorMessage(uploadRes.reason, 'EB upload & OCR failed.')
            : 'EB OCR failed.'
        );
      }

      updateDraft(unit, patch, Boolean(patch.ebBillAmount || patch.ebScreenshotUrl));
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
    setPreviewTab('water');
    const key = `${unit.unit_id}:w${meterIndex}`;
    setOcrBusyKey(key);
    updateDraft(unit, { errorMsg: null, waterOcrNote: null }, false);

    try {
      const [uploadRes, ocrRes] = await Promise.allSettled([
        uploadBillScreenshot(file, `water-meter/${billingMonth}/${unit.unit_id}-m${meterIndex}`),
        extractBillOrMeterWithGemini(file, 'water_meter') as Promise<WaterMeterOcrResult>,
      ]);

      const patch: Partial<UnitMeterDraft> = {};
      let uploadNote = '';

      if (uploadRes.status === 'fulfilled') {
        patch.waterScreenshotUrl = uploadRes.value;
        uploadNote = 'Photo uploaded';
      }

      if (ocrRes.status === 'fulfilled') {
        const res = ocrRes.value;
        if (typeof res.meter_reading === 'number' && !Number.isNaN(res.meter_reading)) {
          if (meterIndex === 1) {
            patch.currReading1 = String(res.meter_reading);
          } else {
            patch.currReading2 = String(res.meter_reading);
          }
          patch.waterOcrNote = `${uploadNote ? `${uploadNote} · ` : ''}Meter #${meterIndex} OCR: ${
            res.meter_reading
          } (${res.confidence} confidence)`;
        } else {
          patch.waterOcrNote = uploadNote
            ? `${uploadNote}. Enter meter reading manually if OCR missed it.`
            : null;
          if (!uploadNote) {
            patch.errorMsg = `Could not extract numeric reading for Water Meter #${meterIndex}.`;
          }
        }
      } else {
        if (uploadNote) {
          patch.waterOcrNote = `${uploadNote}.`;
        }
        patch.errorMsg = formatErrorMessage(
          ocrRes.reason,
          uploadRes.status === 'rejected'
            ? formatErrorMessage(uploadRes.reason, 'Water photo upload & OCR failed.')
            : 'Water meter OCR failed.'
        );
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

  const readingMapForMonth = useMemo(() => {
    const map = new Map<string, UtilityReading>();
    utilityReadings.forEach((r) => {
      if (r.billing_month === billingMonth) {
        map.set(r.unit_id, r);
      }
    });
    return map;
  }, [utilityReadings, billingMonth]);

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
      const draft =
        drafts[unit.unit_id] ||
        buildInitialDraftForUnit(unit, billingMonth, utilityReadings);
      const existing = readingMapForMonth.get(unit.unit_id) || null;
      const activeTenant = unit.current_tenant_id
        ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active) || null
        : null;

      const hasMeter2 = Boolean(unit.water_rr_number2);
      const waterRate =
        activeTenant?.water_charge ?? existing?.water_rate ?? 45;

      const prev1Num = Number(draft.prevReading1) || 0;
      const curr1Num = Number(draft.currReading1) || 0;
      const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
      const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

      if (curr1Num < prev1Num) {
        invalidUnits.push({
          unit,
          message: `Water Meter #1 current (${curr1Num}) cannot be less than previous (${prev1Num}).`,
        });
        continue;
      }
      if (hasMeter2 && curr2Num < prev2Num) {
        invalidUnits.push({
          unit,
          message: `Water Meter #2 current (${curr2Num}) cannot be less than previous (${prev2Num}).`,
        });
        continue;
      }

      const netConsumption =
        Math.max(0, curr1Num - prev1Num) +
        (hasMeter2 ? Math.max(0, curr2Num - prev2Num) : 0);
      const waterBillAmount = Math.round(netConsumption * waterRate);

      recordsToSave.push({
        id:
          existing?.id ||
          `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
        property_id: unit.property_id,
        unit_id: unit.unit_id,
        tenant_id: activeTenant?.id ?? existing?.tenant_id ?? null,
        billing_month: billingMonth,
        eb_prev_reading: Math.max(0, Number(draft.ebPrevReading) || 0),
        eb_curr_reading: Math.max(0, Number(draft.ebCurrReading) || 0),
        eb_bill_amount: Math.max(0, Number(draft.ebBillAmount) || 0),
        eb_screenshot_url: draft.ebScreenshotUrl || existing?.eb_screenshot_url || '',
        eb_paid_to_owner: existing?.eb_paid_to_owner ?? true,
        prev_reading_1: prev1Num,
        curr_reading_1: curr1Num,
        prev_reading_2: prev2Num,
        curr_reading_2: curr2Num,
        net_consumption: netConsumption,
        water_rate: waterRate,
        water_bill_amount: waterBillAmount,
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

  const activeDesktopUnit = useMemo(() => {
    if (filteredUnits.length === 0) return null;
    return (
      filteredUnits.find((u) => u.unit_id === highlightedUnitId) ||
      filteredUnits[0]
    );
  }, [filteredUnits, highlightedUnitId]);

  const activeDesktopIndex = useMemo(
    () =>
      activeDesktopUnit
        ? filteredUnits.findIndex((u) => u.unit_id === activeDesktopUnit.unit_id)
        : -1,
    [filteredUnits, activeDesktopUnit]
  );

  const handleSaveSingleUnit = async (unit: Unit) => {
    if (isReadOnly || isSavingReadings) return;
    setGlobalError(null);
    setSavedToast(null);
    const draft =
      drafts[unit.unit_id] ||
      buildInitialDraftForUnit(unit, billingMonth, utilityReadings);
    const existing = readingMapForMonth.get(unit.unit_id) || null;
    const activeTenant = unit.current_tenant_id
      ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active) || null
      : null;

    const hasMeter2 = Boolean(unit.water_rr_number2);
    const waterRate = activeTenant?.water_charge ?? existing?.water_rate ?? 45;
    const prev1Num = Number(draft.prevReading1) || 0;
    const curr1Num = Number(draft.currReading1) || 0;
    const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
    const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

    if (curr1Num < prev1Num) {
      updateDraft(
        unit,
        {
          errorMsg: `Water Meter #1 current (${curr1Num}) cannot be less than previous (${prev1Num}).`,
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

    const netConsumption =
      Math.max(0, curr1Num - prev1Num) +
      (hasMeter2 ? Math.max(0, curr2Num - prev2Num) : 0);
    const waterBillAmount = Math.round(netConsumption * waterRate);

    const rec: UtilityReading = {
      id:
        existing?.id ||
        `UTIL-${billingMonth.replace('-', '')}-${unit.unit_id.replace('UNIT-', '')}`,
      property_id: unit.property_id,
      unit_id: unit.unit_id,
      tenant_id: activeTenant?.id ?? existing?.tenant_id ?? null,
      billing_month: billingMonth,
      eb_prev_reading: Math.max(0, Number(draft.ebPrevReading) || 0),
      eb_curr_reading: Math.max(0, Number(draft.ebCurrReading) || 0),
      eb_bill_amount: Math.max(0, Number(draft.ebBillAmount) || 0),
      eb_screenshot_url: draft.ebScreenshotUrl || existing?.eb_screenshot_url || '',
      eb_paid_to_owner: existing?.eb_paid_to_owner ?? true,
      prev_reading_1: prev1Num,
      curr_reading_1: curr1Num,
      prev_reading_2: prev2Num,
      curr_reading_2: curr2Num,
      net_consumption: netConsumption,
      water_rate: waterRate,
      water_bill_amount: waterBillAmount,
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

  const ctaLabel =
    dirtyUnits.length > 0
      ? `Save All Readings (${dirtyUnits.length} modified)`
      : pendingUnits.length > 0
        ? `Save All Readings (${pendingUnits.length} pending)`
        : `Save All Readings (${filteredUnits.length} units)`;

  return (
    <div className="min-h-full">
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

        {/* Status Summary Strip */}
        <div className="flex items-center justify-between px-1 text-[11px] text-gray-500">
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
        </div>

        {globalError && (
          <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
            <AlertCircle className="w-4 h-4 shrink-0 mt-0.5" />
            <span>{safeUiText(globalError)}</span>
          </div>
        )}

        {savedToast && (
          <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
            <Check className="w-4 h-4 text-[#489E44] shrink-0" />
            <span>{safeUiText(savedToast)}</span>
          </div>
        )}

        {/* Desktop Split-Screen Verification Workspace + Sortable Table vs. Mobile Cards */}
        {filteredUnits.length === 0 ? (
          <div className="rounded-2xl border border-gray-100 bg-gray-50 p-6 text-center text-xs text-gray-500">
            No units match the selected House / Floor filter.
          </div>
        ) : isDesktopLayout && activeDesktopUnit ? (
          (() => {
            const unit = activeDesktopUnit;
            const prop = properties.find((p) => p.property_id === unit.property_id);
            const activeTenant = unit.current_tenant_id
              ? tenants.find((t) => t.id === unit.current_tenant_id && t.is_active) ||
                null
              : null;
            const existing = readingMapForMonth.get(unit.unit_id) || null;
            const draft =
              drafts[unit.unit_id] ||
              buildInitialDraftForUnit(unit, billingMonth, utilityReadings);

            const hasMeter2 = Boolean(unit.water_rr_number2);
            const waterRate =
              activeTenant?.water_charge ?? existing?.water_rate ?? 45;
            const prev1Num = Number(draft.prevReading1) || 0;
            const curr1Num = Number(draft.currReading1) || 0;
            const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
            const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;
            const netConsumption =
              Math.max(0, curr1Num - prev1Num) +
              (hasMeter2 ? Math.max(0, curr2Num - prev2Num) : 0);
            const waterBillAmount = Math.round(netConsumption * waterRate);

            const isEbBusy = ocrBusyKey === `${unit.unit_id}:eb`;
            const isW1Busy = ocrBusyKey === `${unit.unit_id}:w1`;
            const isW2Busy = ocrBusyKey === `${unit.unit_id}:w2`;

            const ebImageUrl =
              localPreviews[unit.unit_id]?.eb ||
              draft.ebScreenshotUrl ||
              existing?.eb_screenshot_url ||
              '';
            const waterImageUrl =
              localPreviews[unit.unit_id]?.water ||
              draft.waterScreenshotUrl ||
              existing?.water_screenshot_url ||
              '';
            const activeImageUrl =
              previewTab === 'eb' ? ebImageUrl : waterImageUrl;

            const statusLabel = draft.isDirty
              ? 'Modified'
              : existing
                ? 'Saved'
                : 'Pending';
            const statusClasses = draft.isDirty
              ? 'bg-amber-50 text-amber-700 border-amber-200'
              : existing
                ? 'bg-emerald-50 text-[#3E8E41] border-emerald-200'
                : 'bg-gray-100 text-gray-600 border-gray-200';

            return (
              <div className="space-y-6">
                {/* Split-Screen Form: Left = Bill/Meter Screenshot Viewer | Right = Reading Entry & Verification */}
                <div className="grid grid-cols-1 lg:grid-cols-12 gap-6 items-start">
                  {/* LEFT PANE: Bill / Meter Screenshot Viewer */}
                  <div className="lg:col-span-5 rounded-xl border border-slate-200 bg-white overflow-hidden">
                    <div className="px-4 py-3 border-b border-slate-100 flex items-center justify-between gap-2 bg-slate-50/70">
                      <div className="inline-flex rounded-lg border border-slate-200 bg-slate-100 p-0.5">
                        <button
                          type="button"
                          onClick={() => setPreviewTab('eb')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                            previewTab === 'eb'
                              ? 'bg-white text-[#3E8E41] shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Zap className="w-3.5 h-3.5 text-amber-500" />
                          <span>BESCOM / TNEB Bill</span>
                        </button>
                        <button
                          type="button"
                          onClick={() => setPreviewTab('water')}
                          className={`inline-flex items-center gap-1.5 rounded-md px-2.5 py-1 text-xs font-semibold cursor-pointer transition-colors ${
                            previewTab === 'water'
                              ? 'bg-white text-[#3E8E41] shadow-2xs'
                              : 'text-slate-600 hover:text-slate-900'
                          }`}
                        >
                          <Droplets className="w-3.5 h-3.5 text-[#489E44]" />
                          <span>Water Meter</span>
                        </button>
                      </div>

                      <div className="flex items-center gap-1.5">
                        {activeImageUrl && (
                          <>
                            <button
                              type="button"
                              onClick={() => setIsImageExpanded((v) => !v)}
                              className="inline-flex items-center justify-center rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:text-slate-900 cursor-pointer"
                              title={isImageExpanded ? 'Fit preview' : 'Expand preview'}
                              aria-label="Toggle image zoom"
                            >
                              {isImageExpanded ? (
                                <Minimize2 className="w-3.5 h-3.5" />
                              ) : (
                                <Maximize2 className="w-3.5 h-3.5" />
                              )}
                            </button>
                            <a
                              href={activeImageUrl}
                              target="_blank"
                              rel="noopener noreferrer"
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2 py-1 text-[11px] font-semibold text-slate-700 hover:text-[#3E8E41]"
                            >
                              <span>Open</span>
                              <ExternalLink className="w-3 h-3" />
                            </a>
                          </>
                        )}
                      </div>
                    </div>

                    <div className="p-4 space-y-3">
                      {activeImageUrl ? (
                        <div className="rounded-lg border border-slate-200 bg-slate-900/5 overflow-hidden flex items-center justify-center">
                          <img
                            src={activeImageUrl}
                            alt={`${unit.unit_name} ${
                              previewTab === 'eb'
                                ? 'BESCOM/TNEB bill screenshot'
                                : 'Water meter photo'
                            }`}
                            className={`w-full object-contain transition-all ${
                              isImageExpanded ? 'max-h-[680px]' : 'max-h-[400px]'
                            }`}
                          />
                        </div>
                      ) : (
                        <div className="rounded-lg border border-dashed border-slate-200 bg-slate-50/70 py-14 px-6 text-center space-y-2.5">
                          <ImageIcon className="w-9 h-9 text-slate-300 mx-auto" />
                          <div className="text-xs font-bold text-slate-700">
                            No {previewTab === 'eb' ? 'BESCOM / TNEB Bill' : 'Water Meter'}{' '}
                            Screenshot Uploaded
                          </div>
                          <p className="text-[11px] text-slate-500 max-w-xs mx-auto leading-relaxed">
                            Upload a photo or bill screenshot to inspect it side-by-side while verifying meter readings with Gemini OCR.
                          </p>
                        </div>
                      )}

                      {!isReadOnly && (
                        <div className="flex flex-wrap items-center gap-2 pt-1">
                          <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer whitespace-nowrap">
                            {isEbBusy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Camera className="w-3.5 h-3.5 text-[#489E44]" />
                            )}
                            <span>
                              {isEbBusy ? 'Scanning EB Bill...' : 'Upload EB Bill (OCR)'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => void handleEbScreenshotUpload(e, unit)}
                              disabled={Boolean(ocrBusyKey)}
                            />
                          </label>

                          <label className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-xs font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap">
                            {isW1Busy ? (
                              <Loader2 className="w-3.5 h-3.5 animate-spin" />
                            ) : (
                              <Camera className="w-3.5 h-3.5 text-[#489E44]" />
                            )}
                            <span>
                              {isW1Busy ? 'Scanning Water...' : 'Upload Water Photo'}
                            </span>
                            <input
                              type="file"
                              accept="image/*"
                              className="hidden"
                              onChange={(e) => void handleWaterMeterPhoto(e, unit, 1)}
                              disabled={Boolean(ocrBusyKey)}
                            />
                          </label>
                        </div>
                      )}

                      {(draft.ebOcrNote || draft.waterOcrNote) && (
                        <div className="rounded-lg border border-emerald-200 bg-emerald-50/80 px-3 py-2 text-[11px] font-semibold text-[#3E8E41] space-y-1">
                          {draft.ebOcrNote && <div>{safeUiText(draft.ebOcrNote)}</div>}
                          {draft.waterOcrNote && (
                            <div>{safeUiText(draft.waterOcrNote)}</div>
                          )}
                        </div>
                      )}
                    </div>
                  </div>

                  {/* RIGHT PANE: Unit Verification & Reading Entry Form */}
                  <div className="lg:col-span-7 rounded-xl border border-slate-200 bg-white p-5 space-y-4">
                    {/* Unit Switcher & Identity Header */}
                    <div className="flex flex-wrap items-center justify-between gap-3 pb-3 border-b border-slate-100">
                      <div className="min-w-0">
                        <div className="flex items-center gap-2">
                          <h3 className="text-base font-extrabold text-slate-900 truncate">
                            {getUnitDisplayName(unit, tenants)} ({unit.unit_type})
                          </h3>
                          <span
                            className={`inline-flex items-center gap-1 rounded-md border px-2 py-0.5 text-[10px] font-bold ${statusClasses}`}
                          >
                            {existing && !draft.isDirty && (
                              <Check className="w-2.5 h-2.5" />
                            )}
                            <span>{statusLabel}</span>
                          </span>
                        </div>
                        <div className="text-xs text-slate-500 mt-0.5">
                          {prop?.property_name || unit.property_id} · {unit.floor}
                          {getUnitOriginalName(unit) && unit.status === 'OCCUPIED'
                            ? ` · ${getUnitOriginalName(unit)}`
                            : ''}
                          {' · '}Status:{' '}
                          <strong className="text-slate-800">
                            {activeTenant ? 'Occupied' : 'Vacant'}
                          </strong>
                        </div>
                      </div>

                      <div className="flex items-center gap-1.5 shrink-0">
                        <button
                          type="button"
                          disabled={activeDesktopIndex <= 0}
                          onClick={() => {
                            if (activeDesktopIndex > 0) {
                              setHighlightedUnitId(
                                filteredUnits[activeDesktopIndex - 1].unit_id
                              );
                            }
                          }}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          aria-label="Previous Unit"
                        >
                          <ChevronLeft className="w-4 h-4" />
                        </button>
                        <select
                          aria-label="Select Unit to Verify"
                          value={unit.unit_id}
                          onChange={(e) => setHighlightedUnitId(e.target.value)}
                          className="rounded-lg border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-xs font-semibold text-slate-900 min-h-[34px]"
                        >
                          {filteredUnits.map((u) => (
                            <option key={u.unit_id} value={u.unit_id}>
                              {getUnitDisplayName(u, tenants)} ({u.floor})
                            </option>
                          ))}
                        </select>
                        <button
                          type="button"
                          disabled={
                            activeDesktopIndex < 0 ||
                            activeDesktopIndex >= filteredUnits.length - 1
                          }
                          onClick={() => {
                            if (
                              activeDesktopIndex >= 0 &&
                              activeDesktopIndex < filteredUnits.length - 1
                            ) {
                              setHighlightedUnitId(
                                filteredUnits[activeDesktopIndex + 1].unit_id
                              );
                            }
                          }}
                          className="rounded-lg border border-slate-200 bg-white p-1.5 text-slate-600 hover:bg-slate-50 disabled:opacity-40 cursor-pointer"
                          aria-label="Next Unit"
                        >
                          <ChevronRight className="w-4 h-4" />
                        </button>
                      </div>
                    </div>

                    {/* EB Section */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Zap className="w-4 h-4 text-amber-500" />
                          <span className="text-xs font-bold text-slate-900">
                            Electricity ({prop?.utility_provider || 'BESCOM'}) · RR:{' '}
                            <span className="font-mono">{unit.eb_rr_number}</span>
                          </span>
                        </div>
                        {ebImageUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewTab('eb')}
                            className="text-[11px] font-semibold text-[#3E8E41] hover:underline cursor-pointer"
                          >
                            Show EB Screenshot ←
                          </button>
                        )}
                      </div>

                      <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            EB Prev Reading
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.ebPrevReading}
                            onChange={(e) =>
                              updateDraft(unit, { ebPrevReading: e.target.value })
                            }
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-700 min-h-[40px] disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            EB Curr Reading
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.ebCurrReading}
                            onChange={(e) =>
                              updateDraft(unit, { ebCurrReading: e.target.value })
                            }
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums font-bold text-slate-900 min-h-[40px] disabled:bg-slate-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                            Unit EB Bill Amount (INR)
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.ebBillAmount}
                            onChange={(e) =>
                              updateDraft(unit, { ebBillAmount: e.target.value })
                            }
                            className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums font-bold text-slate-900 min-h-[40px] disabled:bg-slate-100"
                          />
                        </div>
                      </div>
                    </div>

                    {/* Water Sub-Meters Section */}
                    <div className="rounded-xl border border-slate-200 bg-slate-50/70 p-4 space-y-3">
                      <div className="flex items-center justify-between gap-2">
                        <div className="flex items-center gap-1.5">
                          <Droplets className="w-4 h-4 text-[#489E44]" />
                          <span className="text-xs font-bold text-slate-900">
                            Water Sub-Meters (₹{waterRate}/unit)
                          </span>
                        </div>
                        {waterImageUrl && (
                          <button
                            type="button"
                            onClick={() => setPreviewTab('water')}
                            className="text-[11px] font-semibold text-[#3E8E41] hover:underline cursor-pointer"
                          >
                            Show Water Photo ←
                          </button>
                        )}
                      </div>

                      <div className="space-y-2">
                        <div className="text-[11px] font-mono font-semibold text-slate-600">
                          Meter #1 ({unit.water_rr_number})
                        </div>
                        <div className="grid grid-cols-2 gap-3">
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Previous Reading
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.prevReading1}
                              onChange={(e) =>
                                updateDraft(unit, { prevReading1: e.target.value })
                              }
                              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-700 min-h-[40px] disabled:bg-slate-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                              Current Reading
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.currReading1}
                              onChange={(e) =>
                                updateDraft(unit, { currReading1: e.target.value })
                              }
                              className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums font-bold text-slate-900 min-h-[40px] disabled:bg-slate-100"
                            />
                          </div>
                        </div>
                      </div>

                      {hasMeter2 && (
                        <div className="space-y-2 pt-2 border-t border-slate-200/80">
                          <div className="flex items-center justify-between gap-2">
                            <span className="text-[11px] font-mono font-semibold text-slate-600">
                              Meter #2 ({unit.water_rr_number2})
                            </span>
                            {!isReadOnly && (
                              <label className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-800 hover:bg-slate-100 cursor-pointer">
                                {isW2Busy ? (
                                  <Loader2 className="w-3 h-3 animate-spin" />
                                ) : (
                                  <Camera className="w-3 h-3 text-[#489E44]" />
                                )}
                                <span>{isW2Busy ? 'Reading...' : 'Photo #2 OCR'}</span>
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
                          <div className="grid grid-cols-2 gap-3">
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Previous #2
                              </label>
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                disabled={isReadOnly}
                                value={draft.prevReading2}
                                onChange={(e) =>
                                  updateDraft(unit, { prevReading2: e.target.value })
                                }
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums text-slate-700 min-h-[40px] disabled:bg-slate-100"
                              />
                            </div>
                            <div>
                              <label className="block text-[11px] font-semibold text-slate-600 mb-1">
                                Current #2
                              </label>
                              <input
                                type="number"
                                min={0}
                                inputMode="numeric"
                                disabled={isReadOnly}
                                value={draft.currReading2}
                                onChange={(e) =>
                                  updateDraft(unit, { currReading2: e.target.value })
                                }
                                className="w-full rounded-xl border border-slate-200 bg-white px-3 py-2 text-sm font-mono tabular-nums font-bold text-slate-900 min-h-[40px] disabled:bg-slate-100"
                              />
                            </div>
                          </div>
                        </div>
                      )}

                      <div className="flex items-center justify-between rounded-xl border border-emerald-200 bg-emerald-50/70 px-3.5 py-2.5 text-xs">
                        <span className="font-mono text-slate-700 tabular-nums">
                          Net Water: <strong>{netConsumption} units</strong> × ₹{waterRate}
                        </span>
                        <span className="font-mono text-sm font-extrabold text-[#3E8E41] tabular-nums">
                          {formatINR(waterBillAmount)}
                        </span>
                      </div>
                    </div>

                    {draft.errorMsg && (
                      <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-700">
                        {safeUiText(draft.errorMsg)}
                      </div>
                    )}

                    {!isReadOnly && (
                      <div className="flex flex-wrap items-center justify-end gap-2.5 pt-1">
                        <button
                          type="button"
                          disabled={isSavingReadings}
                          onClick={() => void handleSaveAll()}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-4 py-2.5 text-xs font-bold text-slate-900 hover:bg-slate-50 cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <Gauge className="w-4 h-4 text-[#489E44]" />
                          <span>{isSavingReadings ? 'Saving...' : ctaLabel}</span>
                        </button>
                        <button
                          type="button"
                          disabled={isSavingReadings}
                          onClick={() => void handleSaveSingleUnit(unit)}
                          className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] cursor-pointer whitespace-nowrap disabled:opacity-60"
                        >
                          <Check className="w-4 h-4" />
                          <span>
                            {isSavingReadings
                              ? 'Saving...'
                              : `Save ${getUnitDisplayName(unit, tenants)}`}
                          </span>
                        </button>
                      </div>
                    )}
                  </div>
                </div>

                {/* Desktop-Only Spreadsheet Monthly Water & EB Reading Summary Table */}
                <section className="rounded-xl border border-slate-400 bg-white overflow-hidden shadow-xs">
                  <div className="bg-[#FFFF00] border-b border-slate-800 px-4 py-2.5 flex flex-wrap items-center justify-between gap-3">
                    <div className="text-sm font-extrabold tracking-tight text-[#0f172a]">
                      {formatFullMonthOnlyYearHeading(billingMonth)} Water &amp; EB Reading
                    </div>
                    <div className="flex items-center gap-2">
                      <span className="text-[11px] font-bold text-slate-800">
                        {filteredUnits.length} unit{filteredUnits.length === 1 ? '' : 's'}
                      </span>
                      {!isReadOnly && (
                        <button
                          type="button"
                          disabled={isSavingReadings}
                          onClick={() => void handleSaveAll()}
                          className="inline-flex items-center gap-1.5 rounded-lg bg-[#0f172a] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-slate-800 disabled:opacity-60 cursor-pointer"
                        >
                          <Check className="w-3.5 h-3.5 text-emerald-300" />
                          <span>{isSavingReadings ? 'Saving...' : ctaLabel}</span>
                        </button>
                      )}
                    </div>
                  </div>

                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] border-collapse text-xs">
                      <thead>
                        <tr className="bg-slate-100 border-b border-slate-400 text-[11px] font-extrabold text-slate-900 uppercase tracking-wide">
                          <th className="py-2.5 px-3 text-left border-r border-slate-300 w-[44%]">
                            Floor Details
                          </th>
                          <th className="py-2.5 px-3 text-right border-r border-slate-300 w-[13%]">
                            Opening
                          </th>
                          <th className="py-2.5 px-3 text-right border-r border-slate-300 w-[13%]">
                            Closing
                          </th>
                          <th className="py-2.5 px-3 text-right border-r border-slate-300 w-[14%]">
                            Total Liters
                          </th>
                          <th className="py-2.5 px-3 text-right w-[16%]">
                            Usage Cost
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
                              utilityReadings
                            );
                          const rowHasMeter2 = Boolean(rowUnit.water_rr_number2);
                          const rowWaterRate =
                            rowTenant?.water_charge ?? rowExisting?.water_rate ?? 45;
                          const p1 = Number(rowDraft.prevReading1) || 0;
                          const c1 = Number(rowDraft.currReading1) || 0;
                          const p2 = rowHasMeter2 ? Number(rowDraft.prevReading2) || 0 : 0;
                          const c2 = rowHasMeter2 ? Number(rowDraft.currReading2) || 0 : 0;
                          const liters1 = Math.max(0, c1 - p1);
                          const liters2 = Math.max(0, c2 - p2);
                          const cost1 = Math.round(liters1 * rowWaterRate);
                          const cost2 = Math.round(liters2 * rowWaterRate);
                          const rowEbAmount = Math.max(
                            0,
                            Number(rowDraft.ebBillAmount) || 0
                          );
                          const rowSelected = rowUnit.unit_id === unit.unit_id;
                          const rowDisplayTitle = getUnitDisplayName(
                            rowUnit,
                            tenants,
                            'Empty House'
                          );
                          const rowStatusLabel = rowDraft.isDirty
                            ? 'Modified'
                            : rowExisting
                              ? 'Saved'
                              : 'Pending';

                          return (
                            <React.Fragment key={rowUnit.unit_id}>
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
                                        )
                                      </span>
                                      <span className="rounded bg-white/80 px-1.5 py-0.5 text-[10px] font-mono font-bold text-slate-800">
                                        EB: {formatINR(rowEbAmount)}
                                      </span>
                                    </div>
                                    <div className="flex items-center gap-2 shrink-0">
                                      <span
                                        className={`rounded px-1.5 py-0.5 text-[10px] font-bold ${
                                          rowDraft.isDirty
                                            ? 'bg-amber-700 text-white'
                                            : rowExisting
                                              ? 'bg-[#3E8E41] text-white'
                                              : 'bg-slate-700 text-white'
                                        }`}
                                      >
                                        {rowStatusLabel}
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
                                          className="rounded border border-slate-700 bg-white px-2 py-0.5 text-[10px] font-bold text-[#0f172a] hover:bg-emerald-50 cursor-pointer disabled:opacity-50"
                                        >
                                          Save
                                        </button>
                                      )}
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
                                  <div className="font-medium">
                                    Meter SL. No.{' '}
                                    <span className="font-mono font-bold">
                                      {rowUnit.water_rr_number || 'N/A'}
                                    </span>{' '}
                                    ({rowUnit.floor} {rowUnit.unit_type})
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-500 mt-0.5">
                                    Rate: ₹{rowWaterRate}/u · EB RR:{' '}
                                    {rowUnit.eb_rr_number || '—'}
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
                                    onChange={(e) =>
                                      updateDraft(rowUnit, {
                                        currReading1: e.target.value,
                                      })
                                    }
                                    className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                                  />
                                </td>
                                <td className="py-2 px-3 border-r border-slate-200 text-right font-mono font-bold tabular-nums text-slate-900">
                                  {liters1}
                                </td>
                                <td className="py-2 px-3 text-right font-mono font-extrabold tabular-nums text-[#3E8E41]">
                                  {formatINR(cost1)}
                                </td>
                              </tr>

                              {/* Optional Water Meter #2 Data Row */}
                              {rowHasMeter2 && (
                                <tr
                                  onClick={() => setHighlightedUnitId(rowUnit.unit_id)}
                                  className="bg-white border-b border-slate-300 hover:bg-slate-50/70"
                                >
                                  <td className="py-2 px-3 border-r border-slate-200 text-slate-900">
                                    <div className="font-medium">
                                      Meter SL. No.{' '}
                                      <span className="font-mono font-bold">
                                        {rowUnit.water_rr_number2}
                                      </span>{' '}
                                      ({rowUnit.floor} {rowUnit.unit_type} · Meter #2)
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
                                      onChange={(e) =>
                                        updateDraft(rowUnit, {
                                          currReading2: e.target.value,
                                        })
                                      }
                                      className="w-24 rounded-md border border-slate-300 bg-white px-2 py-1 text-right font-mono text-xs font-bold tabular-nums text-slate-900 focus:border-[#489E44] focus:outline-none disabled:bg-slate-100"
                                    />
                                  </td>
                                  <td className="py-2 px-3 border-r border-slate-200 text-right font-mono font-bold tabular-nums text-slate-900">
                                    {liters2}
                                  </td>
                                  <td className="py-2 px-3 text-right font-mono font-extrabold tabular-nums text-[#3E8E41]">
                                    {formatINR(cost2)}
                                  </td>
                                </tr>
                              )}
                            </React.Fragment>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                </section>
              </div>
            );
          })()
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
                buildInitialDraftForUnit(unit, billingMonth, utilityReadings);

              const hasMeter2 = Boolean(unit.water_rr_number2);
              const waterRate =
                activeTenant?.water_charge ?? existing?.water_rate ?? 45;

              const prev1Num = Number(draft.prevReading1) || 0;
              const curr1Num = Number(draft.currReading1) || 0;
              const prev2Num = hasMeter2 ? Number(draft.prevReading2) || 0 : 0;
              const curr2Num = hasMeter2 ? Number(draft.currReading2) || 0 : 0;

              const netConsumption =
                Math.max(0, curr1Num - prev1Num) +
                (hasMeter2 ? Math.max(0, curr2Num - prev2Num) : 0);
              const waterBillAmount = Math.round(netConsumption * waterRate);

              const isEbBusy = ocrBusyKey === `${unit.unit_id}:eb`;
              const isW1Busy = ocrBusyKey === `${unit.unit_id}:w1`;
              const isW2Busy = ocrBusyKey === `${unit.unit_id}:w2`;
              const isHighlighted = highlightedUnitId === unit.unit_id;

              const statusLabel = draft.isDirty
                ? 'Modified'
                : existing
                  ? 'Saved'
                  : 'Pending';
              const statusClasses = draft.isDirty
                ? 'bg-amber-50 text-amber-700 border-amber-200'
                : existing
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
                          <span className="font-mono">{unit.eb_rr_number}</span>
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
                          EB Prev Reading
                        </label>
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          disabled={isReadOnly}
                          value={draft.ebPrevReading}
                          onChange={(e) =>
                            updateDraft(unit, { ebPrevReading: e.target.value })
                          }
                          className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-gray-700 min-h-[40px] disabled:bg-gray-100"
                        />
                      </div>
                      <div>
                        <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                          EB Curr Reading
                        </label>
                        <input
                          type="number"
                          min={0}
                          inputMode="numeric"
                          disabled={isReadOnly}
                          value={draft.ebCurrReading}
                          onChange={(e) =>
                            updateDraft(unit, { ebCurrReading: e.target.value })
                          }
                          className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[40px] disabled:bg-gray-100 disabled:text-gray-600"
                        />
                      </div>
                    </div>

                    <div>
                      <div className="flex items-center justify-between gap-2 mb-1">
                        <label className="block text-[11px] font-semibold text-gray-600">
                          Unit EB Bill Amount (INR)
                        </label>
                        {(draft.ebScreenshotUrl || existing?.eb_screenshot_url) && (
                          <a
                            href={draft.ebScreenshotUrl || existing?.eb_screenshot_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-[#3E8E41] hover:underline"
                          >
                            <span>View EB Bill</span>
                            <ExternalLink className="w-2.5 h-2.5" />
                          </a>
                        )}
                      </div>
                      <input
                        type="number"
                        min={0}
                        inputMode="numeric"
                        disabled={isReadOnly}
                        value={draft.ebBillAmount}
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
                      <span className="text-[11px] font-mono font-semibold text-gray-600">
                        ₹{waterRate}/unit
                      </span>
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
                            <span>{isW1Busy ? 'Reading...' : 'Photo OCR'}</span>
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
                            Previous
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.prevReading1}
                            onChange={(e) =>
                              updateDraft(unit, { prevReading1: e.target.value })
                            }
                            className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-gray-700 min-h-[40px] disabled:bg-gray-100"
                          />
                        </div>
                        <div>
                          <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                            Current
                          </label>
                          <input
                            type="number"
                            min={0}
                            inputMode="numeric"
                            disabled={isReadOnly}
                            value={draft.currReading1}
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
                              <span>{isW2Busy ? 'Reading...' : 'Photo OCR'}</span>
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
                              Previous #2
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.prevReading2}
                              onChange={(e) =>
                                updateDraft(unit, { prevReading2: e.target.value })
                              }
                              className="w-full rounded-xl border border-gray-200 bg-white px-2.5 py-2 text-sm font-mono tabular-nums text-gray-700 min-h-[40px] disabled:bg-gray-100"
                            />
                          </div>
                          <div>
                            <label className="block text-[10px] font-semibold text-gray-500 mb-0.5">
                              Current #2
                            </label>
                            <input
                              type="number"
                              min={0}
                              inputMode="numeric"
                              disabled={isReadOnly}
                              value={draft.currReading2}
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
                        {netConsumption} units × ₹{waterRate}
                      </span>
                      <div className="flex items-center gap-2">
                        {(draft.waterScreenshotUrl || existing?.water_screenshot_url) && (
                          <a
                            href={draft.waterScreenshotUrl || existing?.water_screenshot_url}
                            target="_blank"
                            rel="noopener noreferrer"
                            className="inline-flex items-center gap-1 text-[10px] font-bold text-[#3E8E41] hover:underline"
                          >
                            <span>Photo</span>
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
                          EB: {formatINR(r.eb_bill_amount)} · Water: {r.net_consumption}u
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
  );
};
