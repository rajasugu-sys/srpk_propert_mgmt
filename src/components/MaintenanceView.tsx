import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Building2,
  Camera,
  Check,
  ExternalLink,
  Image as ImageIcon,
  Loader2,
  Plus,
  Trash2,
  Wrench,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  AdditionalChargeItem,
  HouseMaintenanceBill,
  PropertyHouse,
  TenantRecord,
  Unit,
} from '../types/estate';
import {
  computeHouseCommonEbSplit,
  formatBillingMonthLabel,
  formatINR,
  getRecentBillingMonthOptions,
} from '../utils/billingEngine';
import { uploadBillScreenshot } from '../lib/supabase';
import {
  EbOcrResult,
  extractBillOrMeterWithGemini,
  isGeminiOcrConfigured,
} from '../services/ocrService';
import { formatErrorMessage, safeUiText } from '../utils/errorFormat';
import { MobileShellHeader } from './MobileShellHeader';

interface MaintenanceViewProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants?: TenantRecord[];
  houseMaintenanceBills: HouseMaintenanceBill[];
  billingMonth: string;
  initialPropertyId?: string | null;
  onBack: () => void;
  onChangeBillingMonth: (month: string) => void;
  onSaveHouseMaintenanceBill: (
    bill: HouseMaintenanceBill,
    isEdit: boolean
  ) => Promise<boolean> | boolean | void;
  isReadOnly?: boolean;
}

export const MaintenanceView: React.FC<MaintenanceViewProps> = ({
  properties,
  units,
  tenants = [],
  houseMaintenanceBills,
  billingMonth,
  initialPropertyId,
  onBack,
  onChangeBillingMonth,
  onSaveHouseMaintenanceBill,
  isReadOnly = false,
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [selectedPropertyId, setSelectedPropertyId] = useState<string>(
    initialPropertyId || properties[0]?.property_id || ''
  );
  const [commonEbAmount, setCommonEbAmount] = useState<string>('0');
  const [ebReceiptUrl, setEbReceiptUrl] = useState<string>('');
  const [localReceiptPreview, setLocalReceiptPreview] = useState<string | null>(null);
  const [additionalCharges, setAdditionalCharges] = useState<AdditionalChargeItem[]>([]);
  const [newChargeName, setNewChargeName] = useState('');
  const [newChargeAmount, setNewChargeAmount] = useState('');

  const [isScanningOcr, setIsScanningOcr] = useState(false);
  const [ocrMessage, setOcrMessage] = useState<string | null>(null);
  const [ocrError, setOcrError] = useState<string | null>(null);
  const [isSavingBill, setIsSavingBill] = useState(false);
  const [saveError, setSaveError] = useState<string | null>(null);
  const [savedToast, setSavedToast] = useState<string | null>(null);

  useEffect(() => {
    if (
      initialPropertyId &&
      properties.some((p) => p.property_id === initialPropertyId)
    ) {
      setSelectedPropertyId(initialPropertyId);
    }
  }, [initialPropertyId, properties]);

  const activeProperty = useMemo(
    () =>
      properties.find((p) => p.property_id === selectedPropertyId) || properties[0],
    [properties, selectedPropertyId]
  );

  const existingBill = useMemo(
    () =>
      houseMaintenanceBills.find(
        (m) =>
          m.property_id === selectedPropertyId && m.billing_month === billingMonth
      ) || null,
    [houseMaintenanceBills, selectedPropertyId, billingMonth]
  );

  useEffect(() => {
    if (existingBill) {
      setCommonEbAmount(String(existingBill.common_eb_amount));
      setEbReceiptUrl(existingBill.eb_receipt_url || '');
      setAdditionalCharges(existingBill.additional_charges);
    } else {
      setCommonEbAmount('0');
      setEbReceiptUrl('');
      setAdditionalCharges([]);
    }
    setLocalReceiptPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
    setOcrMessage(null);
    setOcrError(null);
  }, [existingBill, selectedPropertyId, billingMonth]);

  useEffect(() => {
    return () => {
      if (localReceiptPreview) {
        URL.revokeObjectURL(localReceiptPreview);
      }
    };
  }, [localReceiptPreview]);

  const totalHouseMaintenance = useMemo(() => {
    const eb = Number(commonEbAmount) || 0;
    const extra = additionalCharges.reduce(
      (s, c) => s + (Number(c.charge_amount) || 0),
      0
    );
    return Math.round(eb + extra);
  }, [commonEbAmount, additionalCharges]);

  const houseSplitSummary = useMemo(
    () =>
      computeHouseCommonEbSplit({
        houseId: selectedPropertyId,
        commonEbTotal: Number(commonEbAmount) || 0,
        totalHouseMaintenance,
        units,
        tenants,
      }),
    [selectedPropertyId, commonEbAmount, totalHouseMaintenance, units, tenants]
  );

  const houseUnitCount = houseSplitSummary.occupiedCount;
  const hasCustomCommonEbRules =
    houseSplitSummary.fixedCount > 0 || houseSplitSummary.exemptCount > 0;
  const perUnitShare = hasCustomCommonEbRules
    ? houseSplitSummary.sharedPerTenant + houseSplitSummary.additionalPerUnit
    : houseUnitCount > 0
      ? Math.round(totalHouseMaintenance / houseUnitCount)
      : 0;

  const handleUploadCommonEbScreenshot = async (
    e: React.ChangeEvent<HTMLInputElement>
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;

    const previewUrl = URL.createObjectURL(file);
    setLocalReceiptPreview((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return previewUrl;
    });

    setIsScanningOcr(true);
    setOcrError(null);
    setOcrMessage(null);

    try {
      const shouldRunOcr = isGeminiOcrConfigured();
      const [uploadRes, ocrRes] = await Promise.all([
        uploadBillScreenshot(file, `common-eb/${billingMonth}/${selectedPropertyId}`)
          .then((url) => ({ ok: true as const, url }))
          .catch((err) => ({ ok: false as const, err })),
        shouldRunOcr
          ? (extractBillOrMeterWithGemini(file, 'common_eb') as Promise<EbOcrResult>)
              .then((res) => ({ ok: true as const, res }))
              .catch(() => ({ ok: false as const }))
          : Promise.resolve({ ok: false as const }),
      ]);

      let statusNote = '';
      if (uploadRes.ok) {
        setEbReceiptUrl(uploadRes.url);
        statusNote = '✓ Receipt uploaded to Supabase Storage';
      } else {
        setOcrError(
          formatErrorMessage(
            uploadRes.err,
            'Failed uploading receipt to Supabase Storage.'
          )
        );
      }

      if (ocrRes.ok) {
        const result = ocrRes.res;
        if (typeof result.bill_amount === 'number' && !Number.isNaN(result.bill_amount)) {
          setCommonEbAmount(String(result.bill_amount));
          setOcrMessage(
            `${statusNote ? `${statusNote} · ` : ''}OCR extracted ${formatINR(result.bill_amount)}${
              result.rr_number ? ` · RR: ${result.rr_number}` : ''
            }`
          );
        } else if (statusNote) {
          setOcrMessage(statusNote);
        }
      } else if (statusNote) {
        setOcrMessage(statusNote);
      }
    } finally {
      setIsScanningOcr(false);
      e.target.value = '';
    }
  };

  const handleAddCharge = () => {
    const amt = Number(newChargeAmount);
    if (!newChargeName.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setAdditionalCharges((prev) => [
      ...prev,
      {
        id: `hc-${Date.now().toString().slice(-5)}`,
        charge_name: newChargeName.trim(),
        charge_amount: amt,
      },
    ]);
    setNewChargeName('');
    setNewChargeAmount('');
  };

  const handleSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (isReadOnly || !selectedPropertyId) return;
    setSaveError(null);
    setSavedToast(null);

    const bill: HouseMaintenanceBill = {
      id:
        existingBill?.id ||
        `HMAINT-${billingMonth.replace('-', '')}-${selectedPropertyId.replace('PROP-', '')}`,
      property_id: selectedPropertyId,
      billing_month: billingMonth,
      common_eb_amount: Number(commonEbAmount) || 0,
      eb_receipt_url: ebReceiptUrl || existingBill?.eb_receipt_url || '',
      additional_charges: additionalCharges,
      total_house_maintenance: totalHouseMaintenance,
      updated_at: new Date().toISOString(),
    };

    setIsSavingBill(true);
    try {
      const ok = await onSaveHouseMaintenanceBill(bill, Boolean(existingBill));
      if (ok === false) {
        setSaveError(
          'Failed saving building maintenance bill to Supabase. Check the error banner and ensure at least one unit exists under this house.'
        );
        return;
      }
      setSavedToast(
        `${existingBill ? 'Updated' : 'Created'} House Maintenance bill for ${
          activeProperty?.property_name || selectedPropertyId
        } (${formatBillingMonthLabel(billingMonth)} — ${formatINR(
          totalHouseMaintenance
        )}).`
      );
      setTimeout(() => setSavedToast(null), 4000);
    } finally {
      setIsSavingBill(false);
    }
  };

  const monthBills = useMemo(
    () => houseMaintenanceBills.filter((m) => m.billing_month === billingMonth),
    [houseMaintenanceBills, billingMonth]
  );

  const activeReceiptPreview = localReceiptPreview || ebReceiptUrl || existingBill?.eb_receipt_url || '';

  return (
    <div className="min-h-full">
      <MobileShellHeader
        title="Building Maintenance"
        subtitle="Shared house bills divided equally per unit"
        onBack={onBack}
        rightSlot={
          <select
            aria-label="Billing Month"
            value={billingMonth}
            onChange={(e) => onChangeBillingMonth(e.target.value)}
            className="rounded-xl bg-white/20 border border-white/30 px-2.5 py-1.5 text-xs font-bold text-white"
          >
            {getRecentBillingMonthOptions(
              [billingMonth, ...houseMaintenanceBills.map((b) => b.billing_month)],
              6
            ).map((m) => (
              <option key={m} value={m} className="text-[#0f172a]">
                {formatBillingMonthLabel(m)}
              </option>
            ))}
          </select>
        }
      />

      {/* Main Sheet / Desktop Split-Screen Canvas */}
      <div
        className={
          isDesktopLayout
            ? 'space-y-6'
            : 'bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-24 min-h-[calc(100vh-120px)] space-y-5'
        }
      >
        <div
          className={
            isDesktopLayout
              ? 'grid grid-cols-1 lg:grid-cols-12 gap-6 items-start'
              : 'space-y-5'
          }
        >
          {isDesktopLayout && (
            <aside className="lg:col-span-5 lg:sticky lg:top-20 rounded-2xl border border-slate-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div>
                  <div className="text-xs font-bold text-slate-900">
                    Common EB Bill Receipt Viewer
                  </div>
                  <div className="text-[11px] font-mono text-slate-500">
                    {activeProperty?.property_name || 'House'} · RR:{' '}
                    {activeProperty?.common_eb_rr_number || 'N/A'}
                  </div>
                </div>
                {activeReceiptPreview && (
                  <a
                    href={activeReceiptPreview}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-slate-50 px-2.5 py-1.5 text-[11px] font-semibold text-slate-700 hover:bg-slate-100"
                  >
                    <ExternalLink className="w-3.5 h-3.5" />
                    <span>Open Full</span>
                  </a>
                )}
              </div>

              {activeReceiptPreview ? (
                <div className="rounded-xl border border-slate-200 bg-slate-50 p-2 flex items-center justify-center">
                  <img
                    src={activeReceiptPreview}
                    alt={`Common EB receipt for ${activeProperty?.property_name || selectedPropertyId}`}
                    className="max-h-[420px] w-full object-contain rounded-lg"
                  />
                </div>
              ) : (
                <div className="rounded-xl border border-dashed border-slate-300 bg-slate-50 px-4 py-12 text-center space-y-2">
                  <ImageIcon className="w-8 h-8 text-slate-400 mx-auto" />
                  <div className="text-xs font-semibold text-slate-600">
                    No Common EB receipt uploaded yet
                  </div>
                  <p className="text-[11px] text-slate-400">
                    Upload the BESCOM / TNEB common motor bill to extract the amount via Gemini OCR and preview it side-by-side.
                  </p>
                </div>
              )}

              {!isReadOnly && (
                <label className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0f172a] px-4 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer">
                  {isScanningOcr ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <Camera className="w-4 h-4 text-[#489E44]" />
                  )}
                  <span>
                    {isScanningOcr
                      ? 'Scanning Receipt with Gemini OCR...'
                      : activeReceiptPreview
                        ? 'Replace Common EB Receipt'
                        : 'Upload & Scan Common EB Receipt'}
                  </span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleUploadCommonEbScreenshot}
                    disabled={isScanningOcr}
                  />
                </label>
              )}
            </aside>
          )}

          <form
            onSubmit={handleSubmit}
            className={
              isDesktopLayout
                ? 'lg:col-span-7 rounded-2xl border border-slate-200 bg-white p-5 space-y-4'
                : 'space-y-4'
            }
          >
          {isReadOnly && (
            <div className="rounded-2xl border border-amber-200 bg-amber-50 px-3.5 py-2.5 text-xs font-semibold text-amber-900">
              View-only mode: Building maintenance charges cannot be edited with Viewer access.
            </div>
          )}

          {existingBill && !isReadOnly && (
            <div className="flex items-start gap-2 rounded-2xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
              <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
              <div>
                <strong>Editing Existing Bill:</strong> {activeProperty?.property_name} ·{' '}
                {formatBillingMonthLabel(billingMonth)} ({existingBill.id})
              </div>
            </div>
          )}

          {/* House / Property Selector */}
          <div>
            <label
              htmlFor="maint-property-select"
              className="block text-xs font-semibold text-gray-700 mb-1"
            >
              Select House / Property
            </label>
            <select
              id="maint-property-select"
              value={selectedPropertyId}
              onChange={(e) => setSelectedPropertyId(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs font-semibold text-[#0f172a] min-h-[42px]"
            >
              {properties.map((p) => {
                const hasBill = houseMaintenanceBills.some(
                  (m) =>
                    m.property_id === p.property_id && m.billing_month === billingMonth
                );
                return (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name} (RR: {p.common_eb_rr_number}){' '}
                    {hasBill ? '— [Saved]' : ''}
                  </option>
                );
              })}
            </select>
          </div>

          {/* Common Area Electricity + Gemini OCR Upload */}
          <div className="rounded-2xl border border-gray-100 bg-gray-50/80 p-4 space-y-3">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div>
                <label
                  htmlFor="common-eb-amount"
                  className="block text-xs font-bold text-[#0f172a]"
                >
                  Common EB ({activeProperty?.utility_provider})
                </label>
                <div className="text-[11px] font-mono text-gray-500">
                  RR: {activeProperty?.common_eb_rr_number}
                </div>
              </div>

              {!isReadOnly && (
                <label className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer">
                  {isScanningOcr ? (
                    <Loader2 className="w-3.5 h-3.5 animate-spin" />
                  ) : (
                    <Camera className="w-3.5 h-3.5 text-[#489E44]" />
                  )}
                  <span>{isScanningOcr ? 'Extracting...' : 'Scan Common EB'}</span>
                  <input
                    type="file"
                    accept="image/*"
                    className="hidden"
                    onChange={handleUploadCommonEbScreenshot}
                    disabled={isScanningOcr}
                  />
                </label>
              )}
            </div>

            <input
              id="common-eb-amount"
              type="number"
              min={0}
              step="1"
              disabled={isReadOnly}
              value={commonEbAmount}
              onChange={(e) => setCommonEbAmount(e.target.value)}
              className="w-full rounded-xl border border-gray-200 bg-white px-3.5 py-2.5 text-base font-mono tabular-nums font-bold text-[#0f172a] disabled:bg-gray-100 disabled:text-gray-600"
            />

            {ocrMessage && (
              <div className="text-xs font-semibold text-[#3E8E41]">
                {safeUiText(ocrMessage)}
              </div>
            )}
            {ebReceiptUrl && (
              <div className="flex items-center justify-between gap-2 rounded-xl border border-emerald-200 bg-white px-3 py-2 text-[11px]">
                <span className="font-semibold text-[#3E8E41] truncate">
                  Common EB Receipt Uploaded
                </span>
                <a
                  href={ebReceiptUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="inline-flex items-center gap-1 font-bold text-[#0f172a] hover:text-[#489E44] shrink-0"
                >
                  <span>View Receipt</span>
                  <ExternalLink className="w-3 h-3" />
                </a>
              </div>
            )}
            {ocrError && (
              <div className="text-xs font-semibold text-rose-600">
                {safeUiText(ocrError)}
              </div>
            )}
          </div>

          {/* Dynamic Additional Charges */}
          <div className="space-y-2.5">
            <div className="text-xs font-bold text-[#0f172a]">
              Additional Shared Building Expenses
            </div>

            {additionalCharges.length > 0 && (
              <div className="divide-y divide-gray-100 rounded-2xl border border-gray-200 overflow-hidden">
                {additionalCharges.map((chg) => (
                  <div
                    key={chg.id}
                    className="flex items-center justify-between px-3.5 py-2.5 text-xs bg-white"
                  >
                    <span className="font-medium text-[#0f172a]">{chg.charge_name}</span>
                    <div className="flex items-center gap-3">
                      <span className="font-mono font-semibold text-[#0f172a]">
                        {formatINR(chg.charge_amount)}
                      </span>
                      {!isReadOnly && (
                        <button
                          type="button"
                          onClick={() =>
                            setAdditionalCharges((prev) =>
                              prev.filter((c) => c.id !== chg.id)
                            )
                          }
                          className="text-gray-400 hover:text-rose-600 cursor-pointer"
                          aria-label="Remove charge"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      )}
                    </div>
                  </div>
                ))}
              </div>
            )}

            {!isReadOnly && (
              <div className="flex gap-2">
                <input
                  type="text"
                  value={newChargeName}
                  onChange={(e) => setNewChargeName(e.target.value)}
                  placeholder="Sump / Tank cleaning..."
                  className="flex-1 min-w-0 rounded-xl border border-gray-200 px-3 py-2 text-xs text-[#0f172a]"
                />
                <input
                  type="number"
                  min={0}
                  value={newChargeAmount}
                  onChange={(e) => setNewChargeAmount(e.target.value)}
                  placeholder="INR"
                  className="w-20 rounded-xl border border-gray-200 px-2.5 py-2 text-xs font-mono text-[#0f172a]"
                />
                <button
                  type="button"
                  onClick={handleAddCharge}
                  className="inline-flex items-center gap-1 rounded-xl bg-gray-100 px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-200 cursor-pointer shrink-0"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            )}
          </div>

          {saveError && (
            <div className="flex items-start gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2.5 text-xs font-semibold text-rose-800">
              <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
              <span>{safeUiText(saveError)}</span>
            </div>
          )}

          {savedToast && (
            <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2.5 text-xs font-semibold text-emerald-800">
              <Check className="w-4 h-4 text-[#489E44] shrink-0" />
              <span>{safeUiText(savedToast)}</span>
            </div>
          )}

          {/* Per-Unit Share Card (honors Shared / Fixed / Exempt Common EB rules) */}
          <div className="rounded-2xl border border-emerald-100 bg-emerald-50/70 p-4 flex items-center justify-between gap-2">
            <div className="min-w-0">
              <div className="text-xs font-bold text-[#0f172a]">
                {hasCustomCommonEbRules
                  ? 'Shared Tenant Share (Custom EB Rules)'
                  : 'Equal Per-Unit Share'}
              </div>
              {hasCustomCommonEbRules ? (
                <div className="text-[11px] text-gray-600 font-mono mt-0.5 space-y-0.5">
                  <div>
                    Shared EB: {formatINR(houseSplitSummary.sharedPerTenant)}/u (
                    {houseSplitSummary.sharedCount} shared
                    {houseSplitSummary.fixedCount > 0
                      ? `, ${houseSplitSummary.fixedCount} fixed (${formatINR(houseSplitSummary.fixedTotal)})`
                      : ''}
                    {houseSplitSummary.exemptCount > 0
                      ? `, ${houseSplitSummary.exemptCount} exempt`
                      : ''}
                    )
                  </div>
                  {houseSplitSummary.additionalTotal > 0 && (
                    <div>
                      + Add&apos;l Bldg: {formatINR(houseSplitSummary.additionalPerUnit)}/u (
                      {houseUnitCount} occ)
                    </div>
                  )}
                </div>
              ) : (
                <div className="text-[11px] text-gray-600 font-mono mt-0.5">
                  {formatINR(totalHouseMaintenance)} ÷ {houseUnitCount} occupied unit
                  {houseUnitCount === 1 ? '' : 's'}
                </div>
              )}
            </div>
            <div className="text-lg font-extrabold text-[#3E8E41] font-mono shrink-0">
              {houseSplitSummary.sharedCount > 0 || !hasCustomCommonEbRules
                ? `${formatINR(perUnitShare)}/u`
                : 'Custom'}
            </div>
          </div>

          {!isReadOnly && (
            <button
              type="submit"
              disabled={isSavingBill}
              className="w-full inline-flex items-center justify-center gap-2 rounded-2xl bg-[#489E44] px-5 py-3 text-sm font-semibold text-white hover:bg-[#3E8E41] cursor-pointer shadow-xs disabled:opacity-60"
            >
              <Wrench className="w-4 h-4" />
              <span>
                {isSavingBill
                  ? 'Saving...'
                  : existingBill
                    ? 'Update House Bill'
                    : 'Save Building Maint Bill'}
              </span>
            </button>
          )}
        </form>
        </div>

        {/* Month Ledger */}
        <section
          className={`rounded-2xl border ${
            isDesktopLayout ? 'border-slate-200' : 'border-gray-100 shadow-2xs'
          } bg-white overflow-hidden`}
        >
          <div className="px-4 py-3 border-b border-gray-100 text-xs font-bold text-[#0f172a]">
            {formatBillingMonthLabel(billingMonth)} Ledger ({monthBills.length})
          </div>
          {isDesktopLayout ? (
            monthBills.length === 0 ? (
              <div className="p-6 text-center text-xs text-slate-500">
                No building maintenance bills logged for {formatBillingMonthLabel(billingMonth)}.
              </div>
            ) : (
              <div className="max-h-[75vh] overflow-auto">
                <table className="w-full border-separate border-spacing-0 text-left text-xs">
                  <thead>
                    <tr className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 [&_th]:border-b [&_th]:border-slate-200">
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-4 whitespace-nowrap">House / Property</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-3 whitespace-nowrap">Common EB RR</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-3 text-right whitespace-nowrap">Common EB</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-3 text-right whitespace-nowrap">Additional</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-3 text-right whitespace-nowrap">Total Bill</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-3 text-right whitespace-nowrap">Per-Unit Share</th>
                      <th className="sticky top-0 z-20 bg-slate-50 py-2.5 px-4 text-right whitespace-nowrap">Action</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {monthBills.map((bill) => {
                      const prop = properties.find((p) => p.property_id === bill.property_id);
                      const billSplit = computeHouseCommonEbSplit({
                        houseId: bill.property_id,
                        commonEbTotal: bill.common_eb_amount,
                        totalHouseMaintenance: bill.total_house_maintenance,
                        units,
                        tenants,
                      });
                      const unitCount = billSplit.occupiedCount;
                      const billHasCustom =
                        billSplit.fixedCount > 0 || billSplit.exemptCount > 0;
                      const extraTotal = bill.additional_charges.reduce(
                        (sum, item) => sum + (Number(item.charge_amount) || 0),
                        0
                      );
                      const unitShare = billHasCustom
                        ? billSplit.sharedPerTenant + billSplit.additionalPerUnit
                        : unitCount > 0
                          ? Math.round(bill.total_house_maintenance / unitCount)
                          : 0;
                      const isSelected = bill.property_id === selectedPropertyId;

                      return (
                        <tr
                          key={bill.id}
                          className={`hover:bg-slate-50 transition-colors ${
                            isSelected ? 'bg-emerald-50/50' : ''
                          }`}
                        >
                          <td className="py-3 px-4 font-bold text-slate-900 whitespace-nowrap">
                            {prop?.property_name || bill.property_id}
                          </td>
                          <td className="py-3 px-3 font-mono text-slate-600 whitespace-nowrap">
                            {prop?.common_eb_rr_number || '—'}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatINR(bill.common_eb_amount)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-700 whitespace-nowrap">
                            {formatINR(extraTotal)} ({bill.additional_charges.length})
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                            {formatINR(bill.total_house_maintenance)}
                          </td>
                          <td className="py-3 px-3 text-right font-mono tabular-nums font-bold text-[#3E8E41] whitespace-nowrap">
                            {billHasCustom
                              ? `${formatINR(unitShare)}/u (shared)`
                              : `${formatINR(unitShare)}/u (${unitCount} occ)`}
                          </td>
                          <td className="py-3 px-4 text-right whitespace-nowrap">
                            <button
                              type="button"
                              onClick={() => setSelectedPropertyId(bill.property_id)}
                              className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-semibold text-slate-700 hover:bg-slate-50 cursor-pointer"
                            >
                              {isSelected ? 'Viewing' : 'Load'}
                            </button>
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                </table>
              </div>
            )
          ) : (
            <div className="divide-y divide-gray-100">
              {monthBills.length === 0 ? (
                <div className="p-5 text-center text-xs text-gray-500">
                  No building maintenance bills logged for {formatBillingMonthLabel(billingMonth)}.
                </div>
              ) : (
                monthBills.map((bill) => {
                  const prop = properties.find((p) => p.property_id === bill.property_id);
                  const billSplit = computeHouseCommonEbSplit({
                    houseId: bill.property_id,
                    commonEbTotal: bill.common_eb_amount,
                    totalHouseMaintenance: bill.total_house_maintenance,
                    units,
                    tenants,
                  });
                  const unitCount = billSplit.occupiedCount;
                  const billHasCustom =
                    billSplit.fixedCount > 0 || billSplit.exemptCount > 0;
                  const unitShare = billHasCustom
                    ? billSplit.sharedPerTenant + billSplit.additionalPerUnit
                    : unitCount > 0
                      ? Math.round(bill.total_house_maintenance / unitCount)
                      : 0;
                  const isSelected = bill.property_id === selectedPropertyId;

                  return (
                    <button
                      key={bill.id}
                      type="button"
                      onClick={() => setSelectedPropertyId(bill.property_id)}
                      className={`w-full text-left px-4 py-3 flex items-center justify-between hover:bg-gray-50 cursor-pointer ${
                        isSelected ? 'bg-emerald-50/60' : ''
                      }`}
                    >
                      <div className="flex items-start gap-2.5 min-w-0">
                        <Building2 className="w-4 h-4 text-[#489E44] mt-0.5 shrink-0" />
                        <div className="min-w-0">
                          <div className="text-xs font-bold text-[#0f172a] truncate">
                            {prop?.property_name || bill.property_id}
                          </div>
                          <div className="text-[11px] text-gray-500 font-mono mt-0.5">
                            {billHasCustom
                              ? `Shared: ${formatINR(unitShare)}/u (${unitCount} occ · custom EB)`
                              : `${formatINR(unitShare)}/unit (${unitCount} occupied)`}
                          </div>
                        </div>
                      </div>
                      <span className="font-mono text-xs font-bold text-[#0f172a] shrink-0">
                        {formatINR(bill.total_house_maintenance)}
                      </span>
                    </button>
                  );
                })
              )}
            </div>
          )}
        </section>
      </div>
    </div>
  );
};
