import React, { useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowDown,
  ArrowLeft,
  ArrowRight,
  ArrowUp,
  ArrowUpDown,
  Building2,
  Check,
  Download,
  Eye,
  FileText,
  LayoutGrid,
  LogOut,
  MessageSquare,
  Pencil,
  Search,
  Table2,
  Trash2,
  Upload,
  UserPlus,
  X,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  CommonEbMode,
  DeductionRow,
  InvoiceRecord,
  LeaseType,
  PropertyHouse,
  TenantAgreementFile,
  TenantRecord,
  Unit,
} from '../types/estate';
import {
  calculateLeaseEndDate,
  DEFAULT_WATER_RATE,
  formatBillingMonthLabel,
  formatFullMonthOnlyYearHeading,
  formatINR,
  formatTenureReminderWhatsApp,
  formatUnitEbDisplay,
  getInvoiceBreakdown,
  getTenureRemainingInfo,
  getUnitOriginalName,
  monthsToYearsInput,
  normalizeWaterRate,
  normalizeWhatsAppDigits,
  resolveTenantCommonEbMode,
  yearsToMonths,
} from '../utils/billingEngine';
import { formatErrorMessage, safeUiText } from '../utils/errorFormat';
import { MobileShellHeader } from './MobileShellHeader';

type TenantSortKey =
  | 'name'
  | 'unit'
  | 'leaseType'
  | 'amount'
  | 'moveIn'
  | 'leaseEnd'
  | 'status';

interface TenantLifecycleViewProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  invoices: InvoiceRecord[];
  ownerWhatsappPhone: string;
  selectedPropertyId: string;
  onBack: () => void;
  onChangeSelectedPropertyId: (propertyId: string) => void;
  initialOnboardUnitId?: string | null;
  initialMoveOutUnitId?: string | null;
  onClearInitialTriggers: () => void;
  onCompleteOnboarding: (payload: {
    tenant: TenantRecord;
    unitUpdate: Unit;
  }) => Promise<boolean> | boolean | void;
  onUpdateTenant: (tenant: TenantRecord) => Promise<boolean> | boolean | void;
  onCompleteMoveOut: (payload: {
    tenantId: string;
    unitId: string;
    move_out_date: string;
    deductions: DeductionRow[];
    final_refundable_amount: number;
  }) => Promise<boolean> | boolean | void;
  authToken?: string;
  isReadOnly?: boolean;
  senderSignature?: string;
}

async function readAndUploadAgreement(
  file: File,
  _authToken?: string
): Promise<TenantAgreementFile> {
  const dataUrl = await new Promise<string>((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => resolve(String(reader.result || ''));
    reader.onerror = () => reject(new Error('Failed to read selected file.'));
    reader.readAsDataURL(file);
  });

  return {
    name: file.name,
    mime_type:
      file.type ||
      (file.name.toLowerCase().endsWith('.pdf') ? 'application/pdf' : 'image/jpeg'),
    size_bytes: file.size,
    data_url: dataUrl,
    uploaded_at: new Date().toISOString(),
  };
}

function getInitials(name: string): string {
  const parts = name.trim().split(/\s+/).filter(Boolean);
  if (parts.length === 0) return 'TN';
  if (parts.length === 1) return parts[0].slice(0, 2).toUpperCase();
  return `${parts[0][0]}${parts[parts.length - 1][0]}`.toUpperCase();
}

export const TenantLifecycleView: React.FC<TenantLifecycleViewProps> = ({
  properties,
  units,
  tenants,
  invoices,
  ownerWhatsappPhone,
  selectedPropertyId,
  onBack,
  onChangeSelectedPropertyId,
  initialOnboardUnitId,
  initialMoveOutUnitId,
  onClearInitialTriggers,
  onCompleteOnboarding,
  onUpdateTenant,
  onCompleteMoveOut,
  authToken,
  isReadOnly = false,
  senderSignature = 'SRKP Rental Management',
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [tab, setTab] = useState<'active' | 'inactive'>('active');
  const [desktopViewMode, setDesktopViewMode] = useState<'card' | 'table'>('table');
  const [mobileViewMode, setMobileViewMode] = useState<'card' | 'table'>('card');
  const activeDisplayMode: 'card' | 'table' = isDesktopLayout
    ? desktopViewMode
    : mobileViewMode;
  const handleChangeDisplayMode = (mode: 'card' | 'table') => {
    if (isDesktopLayout) {
      setDesktopViewMode(mode);
    } else {
      setMobileViewMode(mode);
    }
  };
  const [searchQuery, setSearchQuery] = useState('');
  const [sortKey, setSortKey] = useState<TenantSortKey>('unit');
  const [sortDir, setSortDir] = useState<'asc' | 'desc'>('asc');

  // Onboarding Wizard State
  const [showOnboard, setShowOnboard] = useState(false);
  const [step, setStep] = useState<1 | 2 | 3>(1);
  const [wizardPropertyId, setWizardPropertyId] = useState('');
  const [assignedUnitId, setAssignedUnitId] = useState('');
  const [fullName, setFullName] = useState('');
  const [whatsappPhone, setWhatsappPhone] = useState('+91');
  const [email, setEmail] = useState('');
  const [moveInDate, setMoveInDate] = useState(new Date().toISOString().slice(0, 10));
  const [tenureYears, setTenureYears] = useState('1');
  const [leaseEndDate, setLeaseEndDate] = useState(
    calculateLeaseEndDate(new Date().toISOString().slice(0, 10), yearsToMonths(1))
  );

  const [leaseType, setLeaseType] = useState<LeaseType>('Rental');
  const [monthlyRent, setMonthlyRent] = useState('25000');
  const [securityDeposit, setSecurityDeposit] = useState('100000');
  const [leaseDeposit, setLeaseDeposit] = useState('1200000');
  const [monthlyMaintCharge, setMonthlyMaintCharge] = useState('1000');
  const [commonEbMode, setCommonEbMode] = useState<CommonEbMode>('shared');
  const [fixedCommonEbAmount, setFixedCommonEbAmount] = useState('0');

  const [waterCharge, setWaterCharge] = useState('0.25');
  const [initWater1, setInitWater1] = useState('0');
  const [initWater2, setInitWater2] = useState('0');
  const [onboardAgreement, setOnboardAgreement] = useState<TenantAgreementFile | null>(
    null
  );
  const [agreementUploading, setAgreementUploading] = useState(false);
  const [isSavingOnboard, setIsSavingOnboard] = useState(false);
  const [onboardError, setOnboardError] = useState<string | null>(null);

  // Move-Out Settlement State
  const [moveOutTenantId, setMoveOutTenantId] = useState<string | null>(null);
  const [moveOutDate, setMoveOutDate] = useState(new Date().toISOString().slice(0, 10));
  const [deductions, setDeductions] = useState<DeductionRow[]>([]);
  const [deductReason, setDeductReason] = useState('');
  const [deductAmount, setDeductAmount] = useState('');
  const [isSavingMoveOut, setIsSavingMoveOut] = useState(false);
  const [moveOutError, setMoveOutError] = useState<string | null>(null);

  // Edit Tenant Profile & Rates State
  const [editingTenant, setEditingTenant] = useState<TenantRecord | null>(null);
  const [editFullName, setEditFullName] = useState('');
  const [editWhatsapp, setEditWhatsapp] = useState('');
  const [editEmail, setEditEmail] = useState('');
  const [editTenureYears, setEditTenureYears] = useState('1');
  const [editLeaseEndDate, setEditLeaseEndDate] = useState('');
  const [editMaintCharge, setEditMaintCharge] = useState('0');
  const [editCommonEbMode, setEditCommonEbMode] = useState<CommonEbMode>('shared');
  const [editFixedCommonEbAmount, setEditFixedCommonEbAmount] = useState('0');
  const [editMonthlyRent, setEditMonthlyRent] = useState('0');
  const [editSecurityDeposit, setEditSecurityDeposit] = useState('0');
  const [editLeaseDeposit, setEditLeaseDeposit] = useState('0');
  const [editWaterCharge, setEditWaterCharge] = useState('0.25');
  const [editAgreement, setEditAgreement] = useState<TenantAgreementFile | null>(null);
  const [isSavingEdit, setIsSavingEdit] = useState(false);
  const [editError, setEditError] = useState<string | null>(null);

  // Agreement Document Preview & Tenant Details Modal State
  const [previewTenant, setPreviewTenant] = useState<TenantRecord | null>(null);
  const [viewingTenant, setViewingTenant] = useState<TenantRecord | null>(null);

  const allVacantUnits = useMemo(
    () => units.filter((u) => u.status === 'VACANT'),
    [units]
  );

  const wizardVacantUnits = useMemo(
    () =>
      units.filter(
        (u) => u.status === 'VACANT' && u.property_id === wizardPropertyId
      ),
    [units, wizardPropertyId]
  );

  const selectedUnitForOnboard = useMemo(
    () => units.find((u) => u.unit_id === assignedUnitId) || null,
    [units, assignedUnitId]
  );

  const openOnboardWizard = (unitId?: string) => {
    const targetUnit =
      (unitId ? units.find((u) => u.unit_id === unitId) : undefined) ||
      (selectedPropertyId !== 'ALL'
        ? allVacantUnits.find((u) => u.property_id === selectedPropertyId)
        : allVacantUnits[0]) ||
      allVacantUnits[0];

    const fallbackPropId =
      targetUnit?.property_id ||
      (selectedPropertyId !== 'ALL'
        ? selectedPropertyId
        : properties[0]?.property_id) ||
      '';

    const todayStr = new Date().toISOString().slice(0, 10);
    setWizardPropertyId(fallbackPropId);
    setAssignedUnitId(targetUnit?.unit_id || '');
    setFullName('');
    setWhatsappPhone('+91');
    setEmail('');
    setMoveInDate(todayStr);
    setTenureYears('1');
    setLeaseEndDate(calculateLeaseEndDate(todayStr, yearsToMonths(1)));
    setLeaseType('Rental');
    setMonthlyRent('25000');
    setSecurityDeposit('100000');
    setLeaseDeposit('1200000');
    setMonthlyMaintCharge('1000');
    setCommonEbMode('shared');
    setFixedCommonEbAmount('0');
    setWaterCharge('0.25');
    setInitWater1(String(targetUnit?.last_water_reading_1 || 0));
    setInitWater2(String(targetUnit?.last_water_reading_2 || 0));
    setOnboardAgreement(null);
    setStep(1);
    setOnboardError(null);
    setShowOnboard(true);
  };

  const openMoveOutModal = (tenantId: string) => {
    setMoveOutTenantId(tenantId);
    setMoveOutDate(new Date().toISOString().slice(0, 10));

    const tenantInvoices = invoices
      .filter((inv) => inv.tenant_id === tenantId)
      .sort((a, b) => a.billing_month.localeCompare(b.billing_month));

    const unpaidDeductions: DeductionRow[] = [];
    for (const inv of tenantInvoices) {
      if (inv.payment_status === 'Paid & Closed') continue;
      const pending = getInvoiceBreakdown(inv).pendingBalance;
      if (pending > 0) {
        unpaidDeductions.push({
          id: `ded-unpaid-${inv.id}`,
          deduction_reason: `Unpaid Balance (${formatFullMonthOnlyYearHeading(
            inv.billing_month
          )})`,
          amount: pending,
        });
      }
    }

    const initialDeductions: DeductionRow[] = [
      ...unpaidDeductions,
      { id: 'ded-1', deduction_reason: 'Painting & Deep Cleaning', amount: 4500 },
    ];

    setDeductions(initialDeductions);
    setDeductReason('');
    setDeductAmount('');
    setMoveOutError(null);
  };

  useEffect(() => {
    if (initialOnboardUnitId) {
      openOnboardWizard(initialOnboardUnitId);
      onClearInitialTriggers();
    }
  }, [initialOnboardUnitId]);

  useEffect(() => {
    if (initialMoveOutUnitId) {
      const unit = units.find((u) => u.unit_id === initialMoveOutUnitId);
      if (unit?.current_tenant_id) {
        openMoveOutModal(unit.current_tenant_id);
      }
      onClearInitialTriggers();
    }
  }, [initialMoveOutUnitId, units]);

  const visibleProperties = useMemo(
    () =>
      selectedPropertyId === 'ALL'
        ? properties
        : properties.filter((p) => p.property_id === selectedPropertyId),
    [properties, selectedPropertyId]
  );

  const visibleTenants = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return tenants.filter((t) => {
      if (tab === 'active' && !t.is_active) return false;
      if (tab === 'inactive' && t.is_active) return false;
      if (selectedPropertyId !== 'ALL' && t.property_id !== selectedPropertyId) {
        return false;
      }
      if (!q) return true;
      const unit = units.find((u) => u.unit_id === t.unit_id);
      const prop = properties.find((p) => p.property_id === t.property_id);
      return (
        t.full_name.toLowerCase().includes(q) ||
        t.whatsapp_phone.toLowerCase().includes(q) ||
        (unit?.unit_name.toLowerCase().includes(q) ?? false) ||
        (prop?.property_name.toLowerCase().includes(q) ?? false)
      );
    });
  }, [tenants, tab, searchQuery, selectedPropertyId, units, properties]);

  const sortedVisibleTenants = useMemo(() => {
    const rows = [...visibleTenants];
    rows.sort((a, b) => {
      const unitA = units.find((u) => u.unit_id === a.unit_id);
      const unitB = units.find((u) => u.unit_id === b.unit_id);
      const propA = properties.find((p) => p.property_id === a.property_id);
      const propB = properties.find((p) => p.property_id === b.property_id);
      const endA =
        a.lease_end_date || calculateLeaseEndDate(a.move_in_date, a.tenure_months || 11);
      const endB =
        b.lease_end_date || calculateLeaseEndDate(b.move_in_date, b.tenure_months || 11);
      const statusA = !a.is_active
        ? 'VACATED'
        : getTenureRemainingInfo(endA).isExpiringSoon
          ? 'EXPIRING'
          : 'ACTIVE';
      const statusB = !b.is_active
        ? 'VACATED'
        : getTenureRemainingInfo(endB).isExpiringSoon
          ? 'EXPIRING'
          : 'ACTIVE';

      let cmp = 0;
      switch (sortKey) {
        case 'name':
          cmp = a.full_name.localeCompare(b.full_name);
          break;
        case 'unit':
          cmp = `${propA?.property_name || ''} ${unitA?.unit_name || a.unit_id}`.localeCompare(
            `${propB?.property_name || ''} ${unitB?.unit_name || b.unit_id}`
          );
          break;
        case 'leaseType':
          cmp = a.lease_type.localeCompare(b.lease_type);
          break;
        case 'amount': {
          const amtA = a.lease_type === 'Lease' ? a.lease_deposit : a.monthly_rent;
          const amtB = b.lease_type === 'Lease' ? b.lease_deposit : b.monthly_rent;
          cmp = amtA - amtB;
          break;
        }
        case 'moveIn':
          cmp = a.move_in_date.localeCompare(b.move_in_date);
          break;
        case 'leaseEnd':
          cmp = endA.localeCompare(endB);
          break;
        case 'status':
          cmp = statusA.localeCompare(statusB);
          break;
      }
      return sortDir === 'asc' ? cmp : -cmp;
    });
    return rows;
  }, [visibleTenants, sortKey, sortDir, units, properties]);

  const toggleSort = (key: TenantSortKey) => {
    if (sortKey === key) {
      setSortDir((prev) => (prev === 'asc' ? 'desc' : 'asc'));
    } else {
      setSortKey(key);
      setSortDir('asc');
    }
  };

  const renderSortIcon = (key: TenantSortKey) => {
    if (sortKey !== key) {
      return <ArrowUpDown className="w-3 h-3 text-slate-400 shrink-0" />;
    }
    return sortDir === 'asc' ? (
      <ArrowUp className="w-3 h-3 text-[#489E44] shrink-0" />
    ) : (
      <ArrowDown className="w-3 h-3 text-[#489E44] shrink-0" />
    );
  };

  const moveOutTenant = useMemo(
    () => (moveOutTenantId ? tenants.find((t) => t.id === moveOutTenantId) || null : null),
    [tenants, moveOutTenantId]
  );

  const moveOutUnit = useMemo(
    () =>
      moveOutTenant
        ? units.find((u) => u.unit_id === moveOutTenant.unit_id) || null
        : null,
    [units, moveOutTenant]
  );

  const moveOutProperty = useMemo(
    () =>
      moveOutTenant
        ? properties.find((p) => p.property_id === moveOutTenant.property_id) || null
        : null,
    [properties, moveOutTenant]
  );

  const heldDeposit = moveOutTenant
    ? moveOutTenant.lease_type === 'Lease'
      ? moveOutTenant.lease_deposit
      : moveOutTenant.security_deposit
    : 0;

  const totalDeductions = deductions.reduce((s, d) => s + d.amount, 0);
  const finalRefundableAmount = heldDeposit - totalDeductions;

  const handleWizardPropertyChange = (nextPropId: string) => {
    setWizardPropertyId(nextPropId);
    const firstVacant = units.find(
      (u) => u.property_id === nextPropId && u.status === 'VACANT'
    );
    setAssignedUnitId(firstVacant?.unit_id || '');
    setInitWater1(String(firstVacant?.last_water_reading_1 || 0));
    setInitWater2(String(firstVacant?.last_water_reading_2 || 0));
  };

  const handleAgreementSelect = async (
    e: React.ChangeEvent<HTMLInputElement>,
    mode: 'onboard' | 'edit'
  ) => {
    const file = e.target.files?.[0];
    if (!file) return;
    if (file.size > 6 * 1024 * 1024) {
      const msg = 'Agreement file must be under 6 MB (PDF, JPG, or PNG).';
      if (mode === 'onboard') setOnboardError(msg);
      else setEditError(msg);
      e.target.value = '';
      return;
    }

    setAgreementUploading(true);
    try {
      const parsed = await readAndUploadAgreement(file, authToken);
      if (mode === 'onboard') setOnboardAgreement(parsed);
      else setEditAgreement(parsed);
    } catch (err) {
      const msg = formatErrorMessage(err, 'Failed to attach agreement.');
      if (mode === 'onboard') setOnboardError(msg);
      else setEditError(msg);
    } finally {
      setAgreementUploading(false);
      e.target.value = '';
    }
  };

  const handleNextStep = () => {
    setOnboardError(null);
    if (step === 1) {
      if (!wizardPropertyId) {
        setOnboardError('Select a House / Property.');
        return;
      }
      if (!assignedUnitId) {
        setOnboardError('Select a vacant unit within the chosen House.');
        return;
      }
      if (!fullName.trim()) {
        setOnboardError('Tenant full name is required.');
        return;
      }
      if (whatsappPhone.replace(/\D/g, '').length < 10) {
        setOnboardError('Enter a valid WhatsApp phone number with country code.');
        return;
      }
      setStep(2);
      return;
    }

    if (step === 2) {
      const maintVal = Number(monthlyMaintCharge);
      const tenureYearsVal = Number(tenureYears);
      if (!Number.isFinite(tenureYearsVal) || tenureYearsVal <= 0) {
        setOnboardError('Enter a valid Lease Tenure in years (greater than 0).');
        return;
      }
      if (!Number.isFinite(maintVal) || maintVal < 0) {
        setOnboardError('Enter a valid Monthly Maintenance Charge (0 or more).');
        return;
      }
      if (commonEbMode === 'fixed') {
        const fixedEbVal = Number(fixedCommonEbAmount);
        if (!Number.isFinite(fixedEbVal) || fixedEbVal < 0) {
          setOnboardError('Enter a valid Fixed Common EB Amount (0 or more).');
          return;
        }
      }
      if (leaseType === 'Lease') {
        if (!Number(leaseDeposit) || Number(leaseDeposit) <= 0) {
          setOnboardError('Enter a valid Lease Deposit amount.');
          return;
        }
      } else {
        if (!Number(monthlyRent) || Number(monthlyRent) <= 0) {
          setOnboardError('Enter a valid Monthly Rent amount.');
          return;
        }
      }
      setStep(3);
    }
  };

  const handleCompleteOnboarding = async () => {
    if (step !== 3) return;
    if (!selectedUnitForOnboard) {
      setOnboardError('Select a vacant unit within the chosen House.');
      return;
    }
    setOnboardError(null);

    if (!fullName.trim()) {
      setOnboardError('Tenant full name is required.');
      return;
    }
    if (whatsappPhone.replace(/\D/g, '').length < 10) {
      setOnboardError('Enter a valid WhatsApp phone number with country code.');
      return;
    }

    const rate = Number(waterCharge);
    if (!Number.isFinite(rate) || rate < 0) {
      setOnboardError('Enter a valid decimal water charge rate.');
      return;
    }

    const r1 = Number(initWater1) || 0;
    const r2 = selectedUnitForOnboard.water_rr_number2 ? Number(initWater2) || 0 : 0;

    const finalMonthlyRent = leaseType === 'Lease' ? 0 : Number(monthlyRent) || 0;
    const finalSecurityDeposit = leaseType === 'Lease' ? 0 : Number(securityDeposit) || 0;
    const finalLeaseDeposit = leaseType === 'Lease' ? Number(leaseDeposit) || 0 : 0;
    const finalMaintCharge = Math.max(0, Number(monthlyMaintCharge) || 0);
    const finalFixedCommonEb =
      commonEbMode === 'fixed'
        ? Math.max(0, Math.round(Number(fixedCommonEbAmount) || 0))
        : 0;
    const finalTenure = yearsToMonths(Number(tenureYears) || 1);
    const finalEndDate =
      leaseEndDate || calculateLeaseEndDate(moveInDate, finalTenure);

    const isCustomRate = Math.abs(rate - DEFAULT_WATER_RATE) >= 0.0001;
    const normalizedRate = normalizeWaterRate(rate, isCustomRate, DEFAULT_WATER_RATE);

    const newTenant: TenantRecord = {
      id: `TEN-${Date.now().toString().slice(-5)}`,
      property_id: selectedUnitForOnboard.property_id,
      unit_id: selectedUnitForOnboard.unit_id,
      full_name: fullName.trim(),
      whatsapp_phone: whatsappPhone.trim(),
      email: email.trim(),
      move_in_date: moveInDate,
      tenure_months: finalTenure,
      lease_end_date: finalEndDate,
      move_out_date: null,
      lease_type: leaseType,
      monthly_rent: finalMonthlyRent,
      security_deposit: finalSecurityDeposit,
      lease_deposit: finalLeaseDeposit,
      monthly_maintenance_charge: finalMaintCharge,
      common_eb_mode: commonEbMode,
      fixed_common_eb_amount: finalFixedCommonEb,
      water_charge: normalizedRate,
      water_rate_custom: Math.abs(normalizedRate - DEFAULT_WATER_RATE) >= 0.0001,
      initial_water_reading_1: r1,
      initial_water_reading_2: r2,
      is_active: true,
      agreement_file: onboardAgreement,
      agreement_url: onboardAgreement?.server_url || '',
    };

    const unitUpdate: Unit = {
      ...selectedUnitForOnboard,
      status: 'OCCUPIED',
      current_tenant_id: newTenant.id,
      last_water_reading_1: r1,
      last_water_reading_2: r2,
    };

    setIsSavingOnboard(true);
    try {
      const ok = await onCompleteOnboarding({
        tenant: newTenant,
        unitUpdate,
      });
      if (ok === false) {
        setOnboardError(
          'Failed saving tenant onboarding to Supabase. Check the error banner and try again.'
        );
        return;
      }
      setShowOnboard(false);
    } finally {
      setIsSavingOnboard(false);
    }
  };

  const handleAddDeduction = () => {
    const amt = Number(deductAmount);
    if (!deductReason.trim() || !Number.isFinite(amt) || amt <= 0) return;
    setDeductions((prev) => [
      ...prev,
      { id: `ded-${Date.now()}`, deduction_reason: deductReason.trim(), amount: amt },
    ]);
    setDeductReason('');
    setDeductAmount('');
  };

  const openEditTenantModal = (tenant: TenantRecord) => {
    setEditingTenant(tenant);
    setEditFullName(tenant.full_name);
    setEditWhatsapp(tenant.whatsapp_phone);
    setEditEmail(tenant.email || '');
    setEditTenureYears(monthsToYearsInput(tenant.tenure_months || 12));
    setEditLeaseEndDate(
      tenant.lease_end_date ||
        calculateLeaseEndDate(tenant.move_in_date, tenant.tenure_months || 12)
    );
    setEditMaintCharge(String(tenant.monthly_maintenance_charge));
    const resolvedEbMode = resolveTenantCommonEbMode(tenant);
    setEditCommonEbMode(resolvedEbMode);
    setEditFixedCommonEbAmount(
      String(resolvedEbMode === 'fixed' ? tenant.fixed_common_eb_amount ?? 0 : 0)
    );
    setEditMonthlyRent(String(tenant.monthly_rent));
    setEditSecurityDeposit(String(tenant.security_deposit));
    setEditLeaseDeposit(String(tenant.lease_deposit));
    setEditWaterCharge(
      String(
        normalizeWaterRate(
          tenant.water_charge,
          tenant.water_rate_custom,
          DEFAULT_WATER_RATE
        )
      )
    );
    setEditAgreement(tenant.agreement_file || null);
    setEditError(null);
  };

  const handleSaveTenantEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingTenant) return;
    setEditError(null);

    if (!editFullName.trim()) {
      setEditError('Tenant full name is required.');
      return;
    }
    if (editWhatsapp.replace(/\D/g, '').length < 10) {
      setEditError('Enter a valid WhatsApp phone number with country code.');
      return;
    }

    const maint = Number(editMaintCharge);
    const rate = Number(editWaterCharge);
    const yearsVal = Number(editTenureYears);
    if (!Number.isFinite(yearsVal) || yearsVal <= 0) {
      setEditError('Enter a valid Lease Tenure in years (greater than 0).');
      return;
    }
    const tenure = yearsToMonths(yearsVal);
    if (!Number.isFinite(maint) || maint < 0) {
      setEditError('Enter a valid Monthly Cleaning Fee (0 or more).');
      return;
    }
    if (!Number.isFinite(rate) || rate < 0) {
      setEditError('Enter a valid Water Charge rate (0 or more).');
      return;
    }
    const fixedEbVal = Number(editFixedCommonEbAmount);
    if (
      editCommonEbMode === 'fixed' &&
      (!Number.isFinite(fixedEbVal) || fixedEbVal < 0)
    ) {
      setEditError('Enter a valid Fixed Common EB Amount (0 or more).');
      return;
    }

    const isCustomRate = Math.abs(rate - DEFAULT_WATER_RATE) >= 0.0001;
    const normalizedRate = normalizeWaterRate(rate, isCustomRate, DEFAULT_WATER_RATE);

    const updated: TenantRecord = {
      ...editingTenant,
      full_name: editFullName.trim(),
      whatsapp_phone: editWhatsapp.trim(),
      email: editEmail.trim(),
      tenure_months: tenure,
      lease_end_date:
        editLeaseEndDate ||
        calculateLeaseEndDate(editingTenant.move_in_date, tenure),
      monthly_maintenance_charge: Math.round(maint),
      common_eb_mode: editCommonEbMode,
      fixed_common_eb_amount:
        editCommonEbMode === 'fixed' ? Math.max(0, Math.round(fixedEbVal || 0)) : 0,
      water_charge: normalizedRate,
      water_rate_custom: Math.abs(normalizedRate - DEFAULT_WATER_RATE) >= 0.0001,
      monthly_rent:
        editingTenant.lease_type === 'Lease'
          ? 0
          : Math.max(0, Number(editMonthlyRent) || 0),
      security_deposit:
        editingTenant.lease_type === 'Lease'
          ? 0
          : Math.max(0, Number(editSecurityDeposit) || 0),
      lease_deposit:
        editingTenant.lease_type === 'Lease'
          ? Math.max(0, Number(editLeaseDeposit) || 0)
          : 0,
      agreement_file: editAgreement,
      agreement_url: editAgreement?.server_url || editingTenant.agreement_url || '',
    };

    setIsSavingEdit(true);
    try {
      const ok = await onUpdateTenant(updated);
      if (ok === false) {
        setEditError(
          'Failed updating tenant in Supabase. Check the error banner and try again.'
        );
        return;
      }
      setEditingTenant(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleConfirmMoveOut = async () => {
    if (!moveOutTenant) return;
    setMoveOutError(null);
    setIsSavingMoveOut(true);
    try {
      const ok = await onCompleteMoveOut({
        tenantId: moveOutTenant.id,
        unitId: moveOutTenant.unit_id,
        move_out_date: moveOutDate,
        deductions,
        final_refundable_amount: finalRefundableAmount,
      });
      if (ok === false) {
        setMoveOutError(
          'Failed saving move-out settlement in Supabase. Please retry.'
        );
        return;
      }
      setMoveOutTenantId(null);
    } finally {
      setIsSavingMoveOut(false);
    }
  };

  const previewFileSrc =
    previewTenant?.agreement_file?.data_url ||
    previewTenant?.agreement_file?.server_url ||
    previewTenant?.agreement_url ||
    '';

  const previewIsPdf =
    previewTenant?.agreement_file?.mime_type === 'application/pdf' ||
    previewTenant?.agreement_file?.name?.toLowerCase().endsWith('.pdf') ||
    previewFileSrc.startsWith('data:application/pdf') ||
    previewFileSrc.toLowerCase().endsWith('.pdf');

  return (
    <div className="min-h-full">
      <MobileShellHeader
        title="Tenants"
        subtitle={`${allVacantUnits.length} vacant unit${allVacantUnits.length === 1 ? '' : 's'} ready`}
        onBack={onBack}
        rightSlot={
          !isReadOnly ? (
            <button
              type="button"
              onClick={() => openOnboardWizard()}
              disabled={allVacantUnits.length === 0}
              className="inline-flex items-center gap-1 rounded-xl bg-white text-[#3E8E41] px-3 py-1.5 text-xs font-bold shadow-2xs hover:bg-emerald-50 disabled:opacity-50 cursor-pointer"
            >
              <UserPlus className="w-3.5 h-3.5" />
              <span>Onboard</span>
            </button>
          ) : undefined
        }
      >
        <div className="grid grid-cols-2 gap-1.5 p-1 rounded-2xl bg-white/15">
          <button
            type="button"
            onClick={() => setTab('active')}
            className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              tab === 'active'
                ? 'bg-white text-[#3E8E41] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            Active ({tenants.filter((t) => t.is_active).length})
          </button>
          <button
            type="button"
            onClick={() => setTab('inactive')}
            className={`py-2 px-3 rounded-xl text-xs font-bold cursor-pointer transition-colors ${
              tab === 'inactive'
                ? 'bg-white text-[#3E8E41] shadow-xs'
                : 'text-white/90 hover:bg-white/10'
            }`}
          >
            Moved Out ({tenants.filter((t) => !t.is_active).length})
          </button>
        </div>
      </MobileShellHeader>

      {/* Main Sheet / Desktop Canvas */}
      <div
        className={
          isDesktopLayout
            ? 'space-y-4'
            : 'bg-white rounded-t-[28px] -mt-5 pt-5 px-4 pb-24 min-h-[calc(100vh-150px)] space-y-4'
        }
      >
        {/* Toolbar: Tabs (on desktop) + House Filter + Search */}
        {isDesktopLayout ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-3.5 flex flex-wrap items-center justify-between gap-3">
            <div className="inline-flex rounded-xl bg-slate-100 p-1 shrink-0">
              <button
                type="button"
                onClick={() => setTab('active')}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  tab === 'active'
                    ? 'bg-white text-[#3E8E41] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Active ({tenants.filter((t) => t.is_active).length})
              </button>
              <button
                type="button"
                onClick={() => setTab('inactive')}
                className={`py-1.5 px-3 rounded-lg text-xs font-bold cursor-pointer transition-colors whitespace-nowrap ${
                  tab === 'inactive'
                    ? 'bg-white text-[#3E8E41] shadow-2xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                Moved Out ({tenants.filter((t) => !t.is_active).length})
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2.5 flex-1 justify-end min-w-0">
              <div
                className="inline-flex rounded-xl bg-slate-100 p-0.5 shrink-0"
                role="group"
                aria-label="Tenants display view"
              >
                <button
                  type="button"
                  onClick={() => handleChangeDisplayMode('card')}
                  aria-pressed={activeDisplayMode === 'card'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    activeDisplayMode === 'card'
                      ? 'bg-white text-[#3E8E41] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeDisplayMode('table')}
                  aria-pressed={activeDisplayMode === 'table'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    activeDisplayMode === 'table'
                      ? 'bg-white text-[#3E8E41] shadow-2xs'
                      : 'text-slate-600 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>Table</span>
                </button>
              </div>

              <select
                aria-label="Filter Tenants by House"
                value={selectedPropertyId}
                onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                className="rounded-xl border border-slate-200 bg-slate-50 px-3 py-2 text-xs font-semibold text-slate-800 min-h-[38px]"
              >
                <option value="ALL">All Houses ({properties.length})</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>

              <div className="relative w-full sm:w-64">
                <Search className="w-4 h-4 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                <input
                  type="search"
                  value={searchQuery}
                  onChange={(e) => setSearchQuery(e.target.value)}
                  placeholder="Search tenant, phone, unit..."
                  className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 min-h-[38px]"
                />
              </div>
            </div>
          </div>
        ) : (
          <div className="space-y-2.5">
            <div className="flex items-center gap-2">
              <select
                aria-label="Filter Tenants by House"
                value={selectedPropertyId}
                onChange={(e) => onChangeSelectedPropertyId(e.target.value)}
                className="flex-1 min-w-0 rounded-xl border border-gray-200 bg-gray-50 px-3 py-2 text-xs font-semibold text-[#0f172a] min-h-[40px]"
              >
                <option value="ALL">All Houses ({properties.length})</option>
                {properties.map((p) => (
                  <option key={p.property_id} value={p.property_id}>
                    {p.property_name}
                  </option>
                ))}
              </select>

              <div
                className="inline-flex rounded-xl bg-gray-200/80 p-0.5 shrink-0"
                role="group"
                aria-label="Tenants display view"
              >
                <button
                  type="button"
                  onClick={() => handleChangeDisplayMode('card')}
                  aria-pressed={activeDisplayMode === 'card'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    activeDisplayMode === 'card'
                      ? 'bg-white text-[#3E8E41] shadow-2xs'
                      : 'text-gray-600 hover:text-[#0f172a]'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Cards</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeDisplayMode('table')}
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
            </div>

            <div className="relative">
              <Search className="w-4 h-4 text-gray-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search tenant, phone, unit..."
                className="w-full rounded-xl border border-gray-200 bg-gray-50 pl-9 pr-3 py-2 text-xs text-[#0f172a] min-h-[40px]"
              />
            </div>
          </div>
        )}

        {/* Tenants List: Full-Width Sortable Data Table vs Cards */}
        {visibleTenants.length === 0 ? (
          <div className="rounded-2xl border border-slate-200 bg-white p-8 text-center text-xs text-slate-500">
            No {tab === 'active' ? 'active' : 'settled'} tenant records found.
          </div>
        ) : activeDisplayMode === 'table' ? (
          <div className="rounded-2xl border border-slate-200 bg-white overflow-hidden">
            <div className="max-h-[75vh] overflow-auto">
              <table
                className={`w-full border-separate border-spacing-0 text-left text-xs ${
                  isDesktopLayout ? 'min-w-[820px] md:min-w-[1060px]' : 'min-w-[820px]'
                }`}
              >
                <thead>
                  <tr className="bg-slate-50 text-[11px] font-bold uppercase tracking-wider text-slate-600 [&_th]:border-b [&_th]:border-slate-200">
                    {/* Compact Combined Sticky Header (Mobile View or < md) */}
                    <th
                      className={`sticky top-0 left-0 z-40 bg-slate-50 w-[140px] min-w-[140px] max-w-[140px] py-3 px-2.5 whitespace-nowrap border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] ${
                        isDesktopLayout ? 'md:hidden' : ''
                      }`}
                    >
                      <button
                        type="button"
                        onClick={() => toggleSort('name')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Tenant / Unit</span>
                        {renderSortIcon('name')}
                      </button>
                    </th>

                    {/* Desktop Separate Sticky Headers (md: and up) */}
                    {isDesktopLayout && (
                      <>
                        <th className="hidden md:table-cell sticky top-0 left-0 z-40 bg-slate-50 w-[210px] min-w-[210px] max-w-[210px] py-3 px-4 whitespace-nowrap">
                          <button
                            type="button"
                            onClick={() => toggleSort('name')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            <span>Tenant</span>
                            {renderSortIcon('name')}
                          </button>
                        </th>
                        <th className="hidden md:table-cell sticky top-0 left-[210px] z-40 bg-slate-50 w-[220px] min-w-[220px] max-w-[220px] py-3 px-3 whitespace-nowrap border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">
                          <button
                            type="button"
                            onClick={() => toggleSort('unit')}
                            className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                          >
                            <span>House &amp; Unit</span>
                            {renderSortIcon('unit')}
                          </button>
                        </th>
                      </>
                    )}
                    <th className="sticky top-0 z-20 py-3 px-3 whitespace-nowrap bg-slate-50">Contact</th>
                    <th className="sticky top-0 z-20 py-3 px-3 whitespace-nowrap bg-slate-50">
                      <button
                        type="button"
                        onClick={() => toggleSort('leaseType')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Type</span>
                        {renderSortIcon('leaseType')}
                      </button>
                    </th>
                    <th className="sticky top-0 z-20 py-3 px-3 text-right whitespace-nowrap bg-slate-50">
                      <button
                        type="button"
                        onClick={() => toggleSort('amount')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Rent / Deposit</span>
                        {renderSortIcon('amount')}
                      </button>
                    </th>
                    <th className="sticky top-0 z-20 py-3 px-3 whitespace-nowrap bg-slate-50">
                      <button
                        type="button"
                        onClick={() => toggleSort('leaseEnd')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Tenure</span>
                        {renderSortIcon('leaseEnd')}
                      </button>
                    </th>
                    <th className="sticky top-0 z-20 py-3 px-3 whitespace-nowrap bg-slate-50">
                      <button
                        type="button"
                        onClick={() => toggleSort('status')}
                        className="inline-flex items-center gap-1 hover:text-slate-900 cursor-pointer"
                      >
                        <span>Status</span>
                        {renderSortIcon('status')}
                      </button>
                    </th>
                    <th className="sticky top-0 z-20 py-3 px-4 text-right whitespace-nowrap bg-slate-50">
                      Actions
                    </th>
                  </tr>
                </thead>
                <tbody className="[&_td]:border-b [&_td]:border-slate-100 [&_tr:last-child_td]:border-b-0">
                  {sortedVisibleTenants.map((tenant) => {
                    const property = properties.find(
                      (p) => p.property_id === tenant.property_id
                    );
                    const unit = units.find((u) => u.unit_id === tenant.unit_id);
                    const depositHeld =
                      tenant.lease_type === 'Lease'
                        ? tenant.lease_deposit
                        : tenant.security_deposit;
                    const endDate =
                      tenant.lease_end_date ||
                      calculateLeaseEndDate(
                        tenant.move_in_date,
                        tenant.tenure_months || 11
                      );
                    const tenureInfo = getTenureRemainingInfo(endDate);
                    const hasAgreement = Boolean(
                      tenant.agreement_file?.data_url ||
                        tenant.agreement_file?.server_url ||
                        tenant.agreement_url
                    );
                    const statusLabel = !tenant.is_active
                      ? 'Vacated'
                      : tenureInfo.isExpiringSoon
                        ? 'Expiring Soon'
                        : 'Active';
                    const statusBadge = !tenant.is_active
                      ? 'bg-slate-100 text-slate-600'
                      : tenureInfo.isExpiringSoon
                        ? 'bg-amber-50 text-amber-800 border border-amber-200'
                        : 'bg-emerald-50 text-[#3E8E41] border border-emerald-200';

                    const tenantWaReminderHref = `https://wa.me/${normalizeWhatsAppDigits(
                      tenant.whatsapp_phone
                    )}?text=${encodeURIComponent(
                      formatTenureReminderWhatsApp({
                        recipient: 'tenant',
                        tenant,
                        propertyName: property?.property_name || tenant.property_id,
                        unitName: unit?.unit_name || tenant.unit_id,
                        remainingLabel: tenureInfo.label,
                        senderSignature,
                      })
                    )}`;

                    return (
                      <tr
                        key={tenant.id}
                        className="group hover:bg-slate-50 transition-colors align-middle"
                      >
                        {/* Compact Combined Sticky Cell (Mobile View or < md) */}
                        <td
                          className={`sticky left-0 z-20 bg-white group-hover:bg-slate-50 transition-colors w-[140px] min-w-[140px] max-w-[140px] py-3 px-2.5 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)] ${
                            isDesktopLayout ? 'md:hidden' : ''
                          }`}
                        >
                          <div className="min-w-0">
                            <div className="font-bold text-slate-900 truncate">
                              {tenant.full_name}
                            </div>
                            <div className="text-[10px] text-slate-500 font-medium truncate">
                              {property?.property_name || tenant.property_id} ·{' '}
                              {unit ? `${unit.floor} / ${unit.unit_name}` : tenant.unit_id}
                            </div>
                          </div>
                        </td>

                        {/* Desktop Separate Sticky Cells (md: and up) */}
                        {isDesktopLayout && (
                          <>
                            <td className="hidden md:table-cell sticky left-0 z-20 bg-white group-hover:bg-slate-50 transition-colors w-[210px] min-w-[210px] max-w-[210px] py-3 px-4">
                              <div className="flex items-center gap-2.5 min-w-0">
                                <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-[#3E8E41] font-bold text-[11px]">
                                  {getInitials(tenant.full_name)}
                                </div>
                                <div className="min-w-0">
                                  <div className="font-bold text-slate-900 truncate">
                                    {tenant.full_name}
                                  </div>
                                  <div className="text-[10px] font-mono text-slate-400 truncate">
                                    {tenant.id}
                                  </div>
                                </div>
                              </div>
                            </td>
                            <td className="hidden md:table-cell sticky left-[210px] z-20 bg-white group-hover:bg-slate-50 transition-colors w-[220px] min-w-[220px] max-w-[220px] py-3 px-3 border-r border-slate-200 shadow-[2px_0_5px_-2px_rgba(0,0,0,0.06)]">
                              <div className="min-w-0">
                                <div className="font-semibold text-slate-900 truncate">
                                  {property?.property_name || tenant.property_id}
                                </div>
                                <div className="text-[11px] text-slate-500 truncate">
                                  {unit ? `${unit.unit_name} · ${unit.floor}` : tenant.unit_id}
                                </div>
                                {unit && (
                                  <div className="text-[10px] font-mono text-slate-500 mt-0.5 truncate">
                                    {formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)}
                                  </div>
                                )}
                              </div>
                            </td>
                          </>
                        )}
                        <td className="py-3 px-3 whitespace-nowrap">
                          <div className="font-mono text-slate-900">
                            {tenant.whatsapp_phone}
                          </div>
                          {tenant.email && (
                            <div className="text-[11px] text-slate-500 truncate max-w-[180px]">
                              {tenant.email}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span className="rounded-md bg-slate-100 px-2 py-0.5 text-[11px] font-semibold text-slate-700">
                            {tenant.lease_type}
                          </span>
                          <div className="text-[10px] text-slate-500 font-mono mt-0.5">
                            Water ₹{tenant.water_charge}/L · Clean{' '}
                            {formatINR(tenant.monthly_maintenance_charge)}
                          </div>
                          {resolveTenantCommonEbMode(tenant) !== 'shared' && (
                            <div className="text-[10px] font-semibold text-amber-700 mt-0.5">
                              Common EB:{' '}
                              {resolveTenantCommonEbMode(tenant) === 'exempt'
                                ? 'Exempt (₹0)'
                                : `Fixed ${formatINR(tenant.fixed_common_eb_amount || 0)}`}
                            </div>
                          )}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums whitespace-nowrap">
                          {tenant.lease_type === 'Rental' ? (
                            <>
                              <div className="font-bold text-[#3E8E41]">
                                {formatINR(tenant.monthly_rent)}/mo
                              </div>
                              <div className="text-[11px] text-slate-500">
                                Dep: {formatINR(depositHeld)}
                              </div>
                            </>
                          ) : (
                            <>
                              <div className="font-bold text-[#3E8E41]">
                                {formatINR(depositHeld)}
                              </div>
                              <div className="text-[11px] text-slate-500">Lease Dep (₹0 Rent)</div>
                            </>
                          )}
                          {!tenant.is_active &&
                            tenant.final_refundable_amount !== undefined && (
                              <div className="text-[10px] font-bold text-slate-700 mt-0.5">
                                Refund: {formatINR(tenant.final_refundable_amount)}
                              </div>
                            )}
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap font-mono">
                          <div className="text-slate-900">
                            {tenant.move_in_date} → {endDate}
                          </div>
                          <div className="text-[10px] text-slate-500">
                            {tenant.is_active
                              ? `${monthsToYearsInput(tenant.tenure_months)} yr (${tenant.tenure_months}m) · ${tenureInfo.label}`
                              : `Moved out ${tenant.move_out_date || '—'}`}
                          </div>
                        </td>
                        <td className="py-3 px-3 whitespace-nowrap">
                          <span
                            className={`inline-flex items-center rounded-md px-2 py-0.5 text-[11px] font-bold ${statusBadge}`}
                          >
                            {statusLabel}
                          </span>
                        </td>
                        <td className="py-3 px-4 text-right whitespace-nowrap">
                          <div className="inline-flex items-center justify-end gap-1.5">
                            <button
                              type="button"
                              onClick={() => setViewingTenant(tenant)}
                              className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                              title="View Tenant Details"
                            >
                              <Eye className="w-3 h-3 text-[#489E44]" />
                              <span>View</span>
                            </button>
                            {hasAgreement ? (
                              <button
                                type="button"
                                onClick={() => setPreviewTenant(tenant)}
                                className="inline-flex items-center gap-1 rounded-lg border border-emerald-200 bg-emerald-50 px-2.5 py-1.5 text-[11px] font-semibold text-[#3E8E41] hover:bg-emerald-100 cursor-pointer"
                                title="View Agreement"
                              >
                                <FileText className="w-3.5 h-3.5" />
                                <span>Agreement</span>
                              </button>
                            ) : (
                              tenant.is_active &&
                              !isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => openEditTenantModal(tenant)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-dashed border-slate-300 bg-slate-50 px-2 py-1.5 text-[11px] font-semibold text-slate-600 hover:bg-slate-100 cursor-pointer"
                                  title="Attach Agreement"
                                >
                                  <Upload className="w-3 h-3" />
                                  <span>Attach</span>
                                </button>
                              )
                            )}

                            {tenant.is_active && tenureInfo.isExpiringSoon && !isReadOnly && (
                              <a
                                href={tenantWaReminderHref}
                                target="_blank"
                                rel="noopener noreferrer"
                                className="inline-flex items-center gap-1 rounded-lg bg-amber-600 px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-amber-700"
                                title="Send WhatsApp Renewal Reminder"
                              >
                                <MessageSquare className="w-3 h-3" />
                                <span>Remind</span>
                              </a>
                            )}

                            {tenant.is_active && !isReadOnly && (
                              <>
                                <button
                                  type="button"
                                  onClick={() => openEditTenantModal(tenant)}
                                  className="inline-flex items-center gap-1 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-semibold text-slate-800 hover:bg-slate-50 cursor-pointer"
                                >
                                  <Pencil className="w-3 h-3 text-[#489E44]" />
                                  <span>Edit</span>
                                </button>
                                <button
                                  type="button"
                                  onClick={() => openMoveOutModal(tenant.id)}
                                  className="inline-flex items-center gap-1 rounded-lg bg-[#0f172a] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800 cursor-pointer"
                                >
                                  <LogOut className="w-3 h-3" />
                                  <span>Move-Out</span>
                                </button>
                              </>
                            )}
                          </div>
                        </td>
                      </tr>
                    );
                  })}
                </tbody>
              </table>
            </div>
          </div>
        ) : (
          <div className="space-y-5">
            {visibleProperties.map((property) => {
              const propTenants = visibleTenants.filter(
                (t) => t.property_id === property.property_id
              );
              if (propTenants.length === 0) return null;

              return (
                <section key={property.property_id} className="space-y-3">
                  <div className="flex items-center gap-2 px-1">
                    <Building2 className="w-4 h-4 text-[#489E44]" />
                    <h2 className="text-xs font-bold uppercase tracking-wider text-gray-500">
                      {property.property_name} ({propTenants.length})
                    </h2>
                  </div>

                  <div
                    className={
                      isDesktopLayout
                        ? 'grid grid-cols-1 md:grid-cols-2 xl:grid-cols-3 gap-4'
                        : 'space-y-3'
                    }
                  >
                    {propTenants.map((tenant) => {
                      const unit = units.find((u) => u.unit_id === tenant.unit_id);
                      const depositHeld =
                        tenant.lease_type === 'Lease'
                          ? tenant.lease_deposit
                          : tenant.security_deposit;

                      const tenureInfo = getTenureRemainingInfo(
                        tenant.lease_end_date ||
                          calculateLeaseEndDate(
                            tenant.move_in_date,
                            tenant.tenure_months || 11
                          )
                      );
                      const hasAgreement = Boolean(
                        tenant.agreement_file?.data_url ||
                          tenant.agreement_file?.server_url ||
                          tenant.agreement_url
                      );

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

                      const tenantWaReminderHref = `https://wa.me/${normalizeWhatsAppDigits(
                        tenant.whatsapp_phone
                      )}?text=${encodeURIComponent(
                        formatTenureReminderWhatsApp({
                          recipient: 'tenant',
                          tenant,
                          propertyName: property.property_name,
                          unitName: unit?.unit_name || tenant.unit_id,
                          remainingLabel: tenureInfo.label,
                          senderSignature,
                        })
                      )}`;

                      const ownerWaReminderHref = `https://wa.me/${normalizeWhatsAppDigits(
                        ownerWhatsappPhone || tenant.whatsapp_phone
                      )}?text=${encodeURIComponent(
                        formatTenureReminderWhatsApp({
                          recipient: 'owner',
                          tenant,
                          propertyName: property.property_name,
                          unitName: unit?.unit_name || tenant.unit_id,
                          remainingLabel: tenureInfo.label,
                          senderSignature,
                        })
                      )}`;

                      return (
                        <article
                          key={tenant.id}
                          className="relative overflow-hidden rounded-2xl border border-gray-100 bg-white p-4 shadow-xs space-y-3"
                        >
                          {/* Corner Ribbon */}
                          <div
                            className={`absolute top-3 -right-8 w-28 rotate-45 text-center text-[9px] font-extrabold tracking-wider py-0.5 text-white shadow-2xs pointer-events-none ${ribbonBg}`}
                          >
                            {ribbonLabel}
                          </div>

                          <div className="flex items-center gap-3 pr-8">
                            <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-full bg-emerald-100 text-[#3E8E41] font-bold text-xs">
                              {getInitials(tenant.full_name)}
                            </div>
                            <div className="min-w-0">
                              <h3 className="text-sm font-bold text-[#0f172a] truncate">
                                {tenant.full_name}
                              </h3>
                              <div className="text-[11px] text-gray-500 truncate">
                                {unit
                                  ? `${unit.unit_name} · ${unit.unit_type} (${unit.floor})`
                                  : tenant.unit_id}
                              </div>
                            </div>
                          </div>

                          {/* Tenure Expiring Soon Alert */}
                          {tenant.is_active && tenureInfo.isExpiringSoon && (
                            <div className="rounded-xl border border-amber-200 bg-amber-50 p-3 space-y-2">
                              <div className="flex items-start gap-2 text-xs text-amber-950">
                                <AlertTriangle className="w-4 h-4 text-amber-600 shrink-0 mt-0.5" />
                                <div>
                                  <div className="font-bold">
                                    Tenure Expiring · {tenureInfo.label}
                                  </div>
                                  <div className="text-[11px] text-amber-900">
                                    Ends {tenant.lease_end_date} ({tenant.tenure_months}m)
                                  </div>
                                </div>
                              </div>
                              {!isReadOnly && (
                                <div className="flex gap-2">
                                  <a
                                    href={tenantWaReminderHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#489E44] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-[#3E8E41]"
                                  >
                                    <MessageSquare className="w-3 h-3" />
                                    <span>Remind Tenant</span>
                                  </a>
                                  <a
                                    href={ownerWaReminderHref}
                                    target="_blank"
                                    rel="noopener noreferrer"
                                    className="flex-1 inline-flex items-center justify-center gap-1 rounded-xl bg-[#0f172a] px-2.5 py-1.5 text-[11px] font-semibold text-white hover:bg-slate-800"
                                  >
                                    <MessageSquare className="w-3 h-3 text-[#FACC15]" />
                                    <span>Alert Owner</span>
                                  </a>
                                </div>
                              )}
                            </div>
                          )}

                          <div className="rounded-xl bg-gray-50 p-3 space-y-1.5 text-xs text-gray-600">
                            <div className="flex justify-between gap-2">
                              <span>WhatsApp</span>
                              <span className="font-mono font-semibold text-[#0f172a]">
                                {tenant.whatsapp_phone}
                              </span>
                            </div>
                            {tenant.email && (
                              <div className="flex justify-between gap-2">
                                <span>Email</span>
                                <span className="font-mono text-[#0f172a] truncate">
                                  {tenant.email}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-2">
                              <span>Move-In → End</span>
                              <span className="font-mono text-[#0f172a]">
                                {tenant.move_in_date} → {tenant.lease_end_date}
                              </span>
                            </div>
                            {tenant.lease_type === 'Rental' ? (
                              <div className="flex justify-between gap-2">
                                <span>Rent / Deposit</span>
                                <span className="font-mono font-bold text-[#3E8E41]">
                                  {formatINR(tenant.monthly_rent)} / {formatINR(depositHeld)}
                                </span>
                              </div>
                            ) : (
                              <div className="flex justify-between gap-2">
                                <span>Lease Deposit (₹0 Rent)</span>
                                <span className="font-mono font-bold text-[#3E8E41]">
                                  {formatINR(depositHeld)}
                                </span>
                              </div>
                            )}
                            <div className="flex justify-between gap-2">
                              <span>Cleaning Fee · Water</span>
                              <span className="font-mono font-semibold text-[#0f172a]">
                                {formatINR(tenant.monthly_maintenance_charge)} · ₹{tenant.water_charge}/L
                              </span>
                            </div>
                            {unit && (
                              <div className="flex justify-between gap-2">
                                <span className="shrink-0">EB Meter</span>
                                <span className="font-mono font-semibold text-[#0f172a] text-right">
                                  {formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)}
                                </span>
                              </div>
                            )}
                            {resolveTenantCommonEbMode(tenant) !== 'shared' && (
                              <div className="flex justify-between gap-2">
                                <span>Common EB (Motor)</span>
                                <span className="font-mono font-semibold text-amber-700">
                                  {resolveTenantCommonEbMode(tenant) === 'exempt'
                                    ? 'Exempt (₹0)'
                                    : `Fixed ${formatINR(tenant.fixed_common_eb_amount || 0)}`}
                                </span>
                              </div>
                            )}
                            {!tenant.is_active &&
                              tenant.final_refundable_amount !== undefined && (
                                <div className="flex justify-between gap-2 pt-1 border-t border-gray-200 font-bold text-[#3E8E41]">
                                  <span>Final Refundable</span>
                                  <span className="font-mono">
                                    {formatINR(tenant.final_refundable_amount)}
                                  </span>
                                </div>
                              )}
                          </div>

                          <div className="space-y-2">
                            {hasAgreement ? (
                              <button
                                type="button"
                                onClick={() => setPreviewTenant(tenant)}
                                className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50/70 px-3 py-2 text-xs font-semibold text-[#3E8E41] hover:bg-emerald-100 cursor-pointer"
                              >
                                <FileText className="w-3.5 h-3.5 shrink-0" />
                                <span className="truncate">
                                  View Agreement ({tenant.agreement_file?.name || 'Document'})
                                </span>
                              </button>
                            ) : (
                              tenant.is_active &&
                              !isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => openEditTenantModal(tenant)}
                                  className="w-full inline-flex items-center justify-center gap-1.5 rounded-xl border border-dashed border-gray-300 bg-gray-50 px-3 py-2 text-[11px] font-semibold text-gray-500 hover:text-[#0f172a] cursor-pointer"
                                >
                                  <Upload className="w-3 h-3" />
                                  <span>Attach Lease Agreement</span>
                                </button>
                              )
                            )}

                            <div className="flex items-center gap-2">
                              <button
                                type="button"
                                onClick={() => setViewingTenant(tenant)}
                                className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                              >
                                <Eye className="w-3.5 h-3.5 text-[#489E44]" />
                                <span>View</span>
                              </button>
                              {tenant.is_active && !isReadOnly && (
                                <>
                                  <button
                                    type="button"
                                    onClick={() => openEditTenantModal(tenant)}
                                    className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                                  >
                                    <Pencil className="w-3.5 h-3.5 text-[#489E44]" />
                                    <span>Edit</span>
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() => openMoveOutModal(tenant.id)}
                                    className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-2 text-xs font-semibold text-white hover:bg-slate-800 cursor-pointer"
                                  >
                                    <LogOut className="w-3.5 h-3.5" />
                                    <span>Move-Out</span>
                                  </button>
                                </>
                              )}
                            </div>
                          </div>
                        </article>
                      );
                    })}
                  </div>
                </section>
              );
            })}
          </div>
        )}
      </div>

      {/* 3-Step Onboarding Wizard Modal */}
      {showOnboard && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl">
            <div className="flex items-center justify-between pb-3 border-b border-gray-100">
              <div>
                <div className="text-xs font-bold text-[#489E44]">
                  Step {step} of 3 · Onboarding Wizard
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5">
                  {step === 1
                    ? 'House, Unit & Tenant Info'
                    : step === 2
                      ? 'Lease Terms & Cleaning Fee'
                      : 'Water Meters & Agreement'}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setShowOnboard(false)}
                className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close onboarding wizard"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="mt-3 grid grid-cols-3 gap-2">
              {[1, 2, 3].map((n) => (
                <div
                  key={n}
                  className={`h-1.5 rounded-full ${
                    n <= step ? 'bg-[#489E44]' : 'bg-gray-200'
                  }`}
                />
              ))}
            </div>

            <form
              onSubmit={(e) => {
                e.preventDefault();
                if (step < 3) {
                  handleNextStep();
                }
              }}
              className="mt-4 space-y-3.5"
            >
              {step === 1 && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      1. Select House / Property *
                    </label>
                    <select
                      value={wizardPropertyId}
                      onChange={(e) => handleWizardPropertyChange(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-semibold text-[#0f172a] min-h-[42px]"
                    >
                      {properties.map((p) => (
                        <option key={p.property_id} value={p.property_id}>
                          {p.property_name}
                        </option>
                      ))}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      2. Select Vacant Unit *
                    </label>
                    <select
                      value={assignedUnitId}
                      onChange={(e) => {
                        const u = units.find((item) => item.unit_id === e.target.value);
                        setAssignedUnitId(e.target.value);
                        if (u) {
                          setInitWater1(String(u.last_water_reading_1 || 0));
                          setInitWater2(String(u.last_water_reading_2 || 0));
                        }
                      }}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-medium text-[#0f172a] min-h-[42px]"
                    >
                      {wizardVacantUnits.length === 0 ? (
                        <option value="">No vacant units in this house</option>
                      ) : (
                        wizardVacantUnits.map((u) => (
                          <option key={u.unit_id} value={u.unit_id}>
                            {getUnitOriginalName(u)} · {u.unit_type} ({u.floor})
                          </option>
                        ))
                      )}
                    </select>
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Tenant Full Name *
                    </label>
                    <input
                      type="text"
                      value={fullName}
                      onChange={(e) => setFullName(e.target.value)}
                      placeholder="e.g., Vikramaditya Rao"
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                    />
                  </div>

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Tenant Email Address
                    </label>
                    <input
                      type="email"
                      value={email}
                      onChange={(e) => setEmail(e.target.value)}
                      placeholder="tenant@example.com"
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        WhatsApp Phone *
                      </label>
                      <input
                        type="tel"
                        value={whatsappPhone}
                        onChange={(e) => setWhatsappPhone(e.target.value)}
                        placeholder="+919845000000"
                        className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Move-in Date *
                      </label>
                      <input
                        type="date"
                        value={moveInDate}
                        onChange={(e) => {
                          const nextDate = e.target.value;
                          setMoveInDate(nextDate);
                          setLeaseEndDate(
                            calculateLeaseEndDate(
                              nextDate,
                              yearsToMonths(Number(tenureYears) || 1)
                            )
                          );
                        }}
                        className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                      />
                    </div>
                  </div>
                </>
              )}

              {step === 2 && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                      Select Lease Type *
                    </label>
                    <div className="grid grid-cols-2 gap-1.5 p-1 rounded-xl bg-gray-100">
                      {(['Rental', 'Lease'] as const).map((type) => (
                        <button
                          key={type}
                          type="button"
                          onClick={() => {
                            setLeaseType(type);
                            if (type === 'Lease') {
                              setMonthlyRent('0');
                              setSecurityDeposit('0');
                            } else {
                              setLeaseDeposit('0');
                              if (monthlyRent === '0') setMonthlyRent('25000');
                              if (securityDeposit === '0') setSecurityDeposit('100000');
                            }
                          }}
                          className={`py-2 px-3 rounded-lg text-xs font-bold cursor-pointer ${
                            leaseType === type
                              ? 'bg-white text-[#0f172a] shadow-2xs'
                              : 'text-gray-600'
                          }`}
                        >
                          {type}
                        </button>
                      ))}
                    </div>
                  </div>

                  <div className="grid grid-cols-2 gap-3 rounded-xl bg-gray-50 p-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Lease Tenure (Years)
                      </label>
                      <input
                        type="number"
                        step="any"
                        min={0.1}
                        max={30}
                        value={tenureYears}
                        onChange={(e) => {
                          setTenureYears(e.target.value);
                          const yrs = Number(e.target.value);
                          if (Number.isFinite(yrs) && yrs > 0) {
                            setLeaseEndDate(
                              calculateLeaseEndDate(moveInDate, yearsToMonths(yrs))
                            );
                          }
                        }}
                        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                      />
                    </div>
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Lease End Date
                      </label>
                      <input
                        type="date"
                        value={leaseEndDate}
                        onChange={(e) => setLeaseEndDate(e.target.value)}
                        className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-mono text-[#0f172a]"
                      />
                    </div>
                  </div>

                  {leaseType === 'Rental' ? (
                    <div className="grid grid-cols-2 gap-3">
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Monthly Rent (INR) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={monthlyRent}
                          onChange={(e) => setMonthlyRent(e.target.value)}
                          className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                        />
                      </div>
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Security Deposit *
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={securityDeposit}
                          onChange={(e) => setSecurityDeposit(e.target.value)}
                          className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                        />
                      </div>
                    </div>
                  ) : (
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Lease Deposit (INR) *
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={leaseDeposit}
                        onChange={(e) => setLeaseDeposit(e.target.value)}
                        className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                      />
                    </div>
                  )}

                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Monthly Cleaning Fee (Fixed Tenant Maint, INR) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={monthlyMaintCharge}
                      onChange={(e) => setMonthlyMaintCharge(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                    />
                  </div>

                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
                    <label className="block text-xs font-semibold text-gray-700">
                      Common EB Mode (House Motor Split)
                    </label>
                    <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-gray-200/80">
                      {(
                        [
                          { id: 'shared', label: 'Shared' },
                          { id: 'fixed', label: 'Fixed Amount' },
                          { id: 'exempt', label: 'Exempt (No Charge)' },
                        ] as const
                      ).map((opt) => (
                        <button
                          key={opt.id}
                          type="button"
                          onClick={() => {
                            setCommonEbMode(opt.id);
                            if (opt.id !== 'fixed') {
                              setFixedCommonEbAmount('0');
                            }
                          }}
                          className={`py-2 px-1.5 rounded-lg text-[11px] font-bold cursor-pointer leading-tight transition-colors ${
                            commonEbMode === opt.id
                              ? 'bg-white text-[#3E8E41] shadow-2xs'
                              : 'text-gray-600 hover:text-[#0f172a]'
                          }`}
                        >
                          {opt.label}
                        </button>
                      ))}
                    </div>

                    {commonEbMode === 'fixed' && (
                      <div>
                        <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                          Fixed Common EB Amount (Rs.) *
                        </label>
                        <input
                          type="number"
                          min={0}
                          step="1"
                          value={fixedCommonEbAmount}
                          onChange={(e) => setFixedCommonEbAmount(e.target.value)}
                          className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                        />
                      </div>
                    )}
                  </div>
                </>
              )}

              {step === 3 && (
                <>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Water Charge Rate (INR per Liter) *
                    </label>
                    <input
                      type="number"
                      step="0.01"
                      min={0}
                      value={waterCharge}
                      onChange={(e) => setWaterCharge(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                    />
                  </div>

                  <div className="grid grid-cols-2 gap-3">
                    <div>
                      <label className="block text-xs font-semibold text-gray-700 mb-1">
                        Init Water #1 ({selectedUnitForOnboard?.water_rr_number})
                      </label>
                      <input
                        type="number"
                        min={0}
                        value={initWater1}
                        onChange={(e) => setInitWater1(e.target.value)}
                        className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-semibold text-[#0f172a]"
                      />
                    </div>

                    {selectedUnitForOnboard?.water_rr_number2 && (
                      <div>
                        <label className="block text-xs font-semibold text-gray-700 mb-1">
                          Init Water #2 ({selectedUnitForOnboard.water_rr_number2})
                        </label>
                        <input
                          type="number"
                          min={0}
                          value={initWater2}
                          onChange={(e) => setInitWater2(e.target.value)}
                          className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-semibold text-[#0f172a]"
                        />
                      </div>
                    )}
                  </div>

                  <div className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 space-y-2">
                    <label className="block text-xs font-bold text-[#0f172a]">
                      Lease Agreement (PDF, JPG, PNG)
                    </label>
                    <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-4 py-3 text-xs font-semibold text-[#489E44] hover:bg-emerald-50 cursor-pointer">
                      <Upload className="w-4 h-4" />
                      <span>
                        {agreementUploading
                          ? 'Uploading...'
                          : onboardAgreement
                            ? `Attached: ${onboardAgreement.name}`
                            : 'Choose Agreement File'}
                      </span>
                      <input
                        type="file"
                        accept=".pdf,application/pdf,image/jpeg,image/png"
                        className="hidden"
                        onChange={(e) => handleAgreementSelect(e, 'onboard')}
                        disabled={agreementUploading}
                      />
                    </label>
                    {onboardAgreement && (
                      <div className="flex items-center justify-between text-[11px] text-[#3E8E41] font-semibold">
                        <span>{onboardAgreement.name}</span>
                        <button
                          type="button"
                          onClick={() => setOnboardAgreement(null)}
                          className="text-rose-600 hover:underline cursor-pointer"
                        >
                          Remove
                        </button>
                      </div>
                    )}
                  </div>
                </>
              )}

              {onboardError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {safeUiText(onboardError)}
                </div>
              )}

              <div className="pt-2 flex items-center justify-between">
                {step > 1 ? (
                  <button
                    key="onboard-back-btn"
                    type="button"
                    onClick={() => {
                      setOnboardError(null);
                      setStep((s) => (s === 3 ? 2 : 1));
                    }}
                    className="inline-flex items-center gap-1 rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer"
                  >
                    <ArrowLeft className="w-4 h-4" />
                    <span>Back</span>
                  </button>
                ) : (
                  <div />
                )}

                {step < 3 ? (
                  <button
                    key="onboard-next-btn"
                    type="button"
                    onClick={handleNextStep}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#489E44] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer"
                  >
                    <span>Continue</span>
                    <ArrowRight className="w-4 h-4" />
                  </button>
                ) : (
                  <button
                    key="onboard-complete-btn"
                    type="button"
                    disabled={isSavingOnboard || agreementUploading}
                    onClick={() => void handleCompleteOnboarding()}
                    className="inline-flex items-center gap-1 rounded-xl bg-[#489E44] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer disabled:opacity-60"
                  >
                    <Check className="w-4 h-4" />
                    <span>
                      {isSavingOnboard ? 'Saving...' : 'Complete Onboarding'}
                    </span>
                  </button>
                )}
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Move-Out Deposit Deduction Settlement Modal */}
      {moveOutTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <div className="text-xs font-bold text-amber-600">
                  Move-Out Settlement
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5">
                  {moveOutTenant.full_name} · {moveOutProperty?.property_name}{' '}
                  {moveOutUnit ? `(${moveOutUnit.unit_name})` : ''}
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setMoveOutTenantId(null)}
                className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close move-out settlement"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <div className="rounded-xl bg-gray-50 p-3">
                <div className="text-[11px] text-gray-500">
                  Held {moveOutTenant.lease_type === 'Lease' ? 'Lease' : 'Security'} Deposit
                </div>
                <div className="text-lg font-bold text-[#0f172a] font-mono">
                  {formatINR(heldDeposit)}
                </div>
              </div>
              <div>
                <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                  Move-Out Date
                </label>
                <input
                  type="date"
                  value={moveOutDate}
                  onChange={(e) => setMoveOutDate(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-xs text-[#0f172a]"
                />
              </div>
            </div>

            <div className="space-y-2.5">
              <div className="text-xs font-bold text-[#0f172a]">
                Itemized Deductions
              </div>
              <div className="divide-y divide-gray-100 rounded-xl border border-gray-200 overflow-hidden">
                {deductions.length === 0 ? (
                  <div className="p-3 text-center text-xs text-gray-400">
                    No deductions added.
                  </div>
                ) : (
                  deductions.map((row) => (
                    <div
                      key={row.id}
                      className="flex items-center justify-between px-3 py-2 text-xs bg-white"
                    >
                      <span className="font-medium text-[#0f172a]">
                        {row.deduction_reason}
                      </span>
                      <div className="flex items-center gap-2">
                        <span className="font-mono font-semibold text-rose-600">
                          -{formatINR(row.amount)}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            setDeductions((prev) => prev.filter((d) => d.id !== row.id))
                          }
                          className="text-gray-400 hover:text-rose-600 cursor-pointer"
                          aria-label="Remove deduction"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
                        </button>
                      </div>
                    </div>
                  ))
                )}
              </div>

              <div className="flex gap-2">
                <input
                  type="text"
                  value={deductReason}
                  onChange={(e) => setDeductReason(e.target.value)}
                  placeholder="Reason"
                  className="flex-1 rounded-xl border border-gray-200 px-3 py-2 text-xs text-[#0f172a]"
                />
                <input
                  type="number"
                  min={0}
                  value={deductAmount}
                  onChange={(e) => setDeductAmount(e.target.value)}
                  placeholder="INR"
                  className="w-20 rounded-xl border border-gray-200 px-2.5 py-2 text-xs font-mono text-[#0f172a]"
                />
                <button
                  type="button"
                  onClick={handleAddDeduction}
                  className="rounded-xl bg-gray-100 px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-200 cursor-pointer"
                >
                  Add
                </button>
              </div>
            </div>

            <div className="rounded-xl bg-emerald-50 p-3.5 flex items-center justify-between">
              <div>
                <div className="text-xs font-semibold text-gray-600">
                  Final Refundable
                </div>
                <div className="text-[11px] text-gray-500 font-mono">
                  {formatINR(heldDeposit)} − {formatINR(totalDeductions)}
                </div>
              </div>
              <div className="text-xl font-bold text-[#3E8E41] font-mono">
                {formatINR(finalRefundableAmount)}
              </div>
            </div>

            {moveOutError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                {safeUiText(moveOutError)}
              </div>
            )}

            <div className="flex justify-end gap-2">
              <button
                type="button"
                disabled={isSavingMoveOut}
                onClick={() => setMoveOutTenantId(null)}
                className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer disabled:opacity-50"
              >
                Cancel
              </button>
              <button
                type="button"
                disabled={isSavingMoveOut}
                onClick={() => void handleConfirmMoveOut()}
                className="rounded-xl bg-[#489E44] px-4 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer disabled:opacity-60"
              >
                {isSavingMoveOut ? 'Saving...' : 'Confirm & Mark VACANT'}
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Edit Tenant Profile, Tenure, Agreement & Monthly Rates Modal */}
      {editingTenant && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <div className="text-xs font-bold text-[#489E44]">
                  Edit Profile &amp; Agreed Rates
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5">
                  {editingTenant.full_name} ({editingTenant.lease_type})
                </h3>
              </div>
              <button
                type="button"
                onClick={() => setEditingTenant(null)}
                className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close edit tenant modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveTenantEdit} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Full Name *
                  </label>
                  <input
                    type="text"
                    value={editFullName}
                    onChange={(e) => setEditFullName(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    WhatsApp *
                  </label>
                  <input
                    type="tel"
                    value={editWhatsapp}
                    onChange={(e) => setEditWhatsapp(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Email Address
                </label>
                <input
                  type="email"
                  value={editEmail}
                  onChange={(e) => setEditEmail(e.target.value)}
                  placeholder="tenant@example.com"
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a]"
                />
              </div>

              <div className="grid grid-cols-2 gap-3 rounded-xl bg-gray-50 p-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Lease Tenure (Years)
                  </label>
                  <input
                    type="number"
                    step="any"
                    min={0.1}
                    max={30}
                    value={editTenureYears}
                    onChange={(e) => {
                      setEditTenureYears(e.target.value);
                      const yrs = Number(e.target.value);
                      if (Number.isFinite(yrs) && yrs > 0) {
                        setEditLeaseEndDate(
                          calculateLeaseEndDate(
                            editingTenant.move_in_date,
                            yearsToMonths(yrs)
                          )
                        );
                      }
                    }}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Lease End Date
                  </label>
                  <input
                    type="date"
                    value={editLeaseEndDate}
                    onChange={(e) => setEditLeaseEndDate(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-mono text-[#0f172a]"
                  />
                </div>
              </div>

              <div>
                <label className="block text-xs font-bold text-[#0f172a] mb-1">
                  Monthly Cleaning Fee (Fixed, INR) *
                </label>
                <input
                  type="number"
                  min={0}
                  value={editMaintCharge}
                  onChange={(e) => setEditMaintCharge(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                />
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2.5">
                <label className="block text-xs font-bold text-[#0f172a]">
                  Common EB Mode (House Motor Split)
                </label>
                <div className="grid grid-cols-3 gap-1.5 p-1 rounded-xl bg-gray-200/80">
                  {(
                    [
                      { id: 'shared', label: 'Shared' },
                      { id: 'fixed', label: 'Fixed Amount' },
                      { id: 'exempt', label: 'Exempt (No Charge)' },
                    ] as const
                  ).map((opt) => (
                    <button
                      key={opt.id}
                      type="button"
                      onClick={() => {
                        setEditCommonEbMode(opt.id);
                        if (opt.id !== 'fixed') {
                          setEditFixedCommonEbAmount('0');
                        }
                      }}
                      className={`py-2 px-1.5 rounded-lg text-[11px] font-bold cursor-pointer leading-tight transition-colors ${
                        editCommonEbMode === opt.id
                          ? 'bg-white text-[#3E8E41] shadow-2xs'
                          : 'text-gray-600 hover:text-[#0f172a]'
                      }`}
                    >
                      {opt.label}
                    </button>
                  ))}
                </div>

                {editCommonEbMode === 'fixed' && (
                  <div>
                    <label className="block text-[11px] font-semibold text-gray-700 mb-1">
                      Fixed Common EB Amount (Rs.) *
                    </label>
                    <input
                      type="number"
                      min={0}
                      step="1"
                      value={editFixedCommonEbAmount}
                      onChange={(e) => setEditFixedCommonEbAmount(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 bg-white px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                    />
                  </div>
                )}
              </div>

              {editingTenant.lease_type === 'Rental' ? (
                <div className="grid grid-cols-2 gap-3">
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Monthly Rent (INR)
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={editMonthlyRent}
                      onChange={(e) => setEditMonthlyRent(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                    />
                  </div>
                  <div>
                    <label className="block text-xs font-semibold text-gray-700 mb-1">
                      Security Deposit
                    </label>
                    <input
                      type="number"
                      min={0}
                      value={editSecurityDeposit}
                      onChange={(e) => setEditSecurityDeposit(e.target.value)}
                      className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                    />
                  </div>
                </div>
              ) : (
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Lease Deposit (INR)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={editLeaseDeposit}
                    onChange={(e) => setEditLeaseDeposit(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                  />
                </div>
              )}

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Water Charge Rate (INR per Liter)
                </label>
                <input
                  type="number"
                  step="0.01"
                  min={0}
                  value={editWaterCharge}
                  onChange={(e) => setEditWaterCharge(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono font-bold text-[#0f172a]"
                />
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 space-y-2">
                <label className="block text-xs font-bold text-[#0f172a]">
                  Lease Agreement (PDF, JPG, PNG)
                </label>
                <label className="flex items-center justify-center gap-2 rounded-xl border border-dashed border-gray-300 bg-white px-3 py-2.5 text-xs font-semibold text-[#489E44] hover:bg-emerald-50 cursor-pointer">
                  <Upload className="w-4 h-4" />
                  <span>
                    {agreementUploading
                      ? 'Uploading...'
                      : editAgreement
                        ? `Replace: ${editAgreement.name}`
                        : 'Upload Agreement'}
                  </span>
                  <input
                    type="file"
                    accept=".pdf,application/pdf,image/jpeg,image/png"
                    className="hidden"
                    onChange={(e) => handleAgreementSelect(e, 'edit')}
                    disabled={agreementUploading}
                  />
                </label>
                {editAgreement && (
                  <div className="flex items-center justify-between text-[11px] text-[#3E8E41] font-semibold">
                    <span>{editAgreement.name}</span>
                    <button
                      type="button"
                      onClick={() => setEditAgreement(null)}
                      className="text-rose-600 hover:underline cursor-pointer"
                    >
                      Remove
                    </button>
                  </div>
                )}
              </div>

              {editError && (
                <div className="rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {safeUiText(editError)}
                </div>
              )}

              <div className="flex justify-end gap-2 pt-1">
                <button
                  type="button"
                  disabled={isSavingEdit}
                  onClick={() => setEditingTenant(null)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#489E44] px-5 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41] cursor-pointer disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingEdit ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Lease Agreement Document Preview Modal */}
      {previewTenant && previewFileSrc && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/65 backdrop-blur-xs p-2 sm:p-4"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-[95vw] max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-4 sm:p-6 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <div className="text-xs font-bold text-[#489E44]">
                  Lease / Rental Agreement Viewer
                </div>
                <h3 className="text-base font-bold text-[#0f172a] mt-0.5">
                  {previewTenant.full_name} —{' '}
                  {previewTenant.agreement_file?.name || 'Lease Agreement'}
                </h3>
              </div>
              <div className="flex items-center gap-2">
                <a
                  href={previewFileSrc}
                  download={previewTenant.agreement_file?.name || 'lease-agreement'}
                  className="inline-flex items-center gap-1 rounded-xl bg-[#489E44] px-3 py-2 text-xs font-semibold text-white hover:bg-[#3E8E41]"
                >
                  <Download className="w-3.5 h-3.5" />
                  <span>Download</span>
                </a>
                <button
                  type="button"
                  onClick={() => setPreviewTenant(null)}
                  className="p-2 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                  aria-label="Close agreement viewer"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>
            </div>

            {previewIsPdf ? (
              <iframe
                src={previewFileSrc}
                title={`Agreement for ${previewTenant.full_name}`}
                className="w-full h-[65vh] rounded-xl border border-gray-200 bg-gray-50"
              />
            ) : (
              <div className="rounded-xl border border-gray-200 bg-gray-50 p-3 flex items-center justify-center">
                <img
                  src={previewFileSrc}
                  alt={`Agreement for ${previewTenant.full_name}`}
                  className="max-h-[65vh] rounded-lg object-contain"
                />
              </div>
            )}
          </div>
        </div>
      )}

      {/* Quick View Tenant Details Modal */}
      {viewingTenant && (() => {
        const property = properties.find(
          (p) => p.property_id === viewingTenant.property_id
        );
        const unit = units.find((u) => u.unit_id === viewingTenant.unit_id);
        const endDate =
          viewingTenant.lease_end_date ||
          calculateLeaseEndDate(
            viewingTenant.move_in_date,
            viewingTenant.tenure_months || 11
          );
        const tenureInfo = getTenureRemainingInfo(endDate);
        const unpaidTotal = invoices
          .filter(
            (inv) =>
              inv.tenant_id === viewingTenant.id &&
              inv.payment_status !== 'Paid & Closed'
          )
          .reduce((sum, inv) => sum + getInvoiceBreakdown(inv).pendingBalance, 0);
        const hasAgreement = Boolean(
          viewingTenant.agreement_file?.data_url ||
            viewingTenant.agreement_file?.server_url ||
            viewingTenant.agreement_url
        );

        return (
          <div
            className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-3"
            role="dialog"
            aria-modal="true"
            aria-labelledby="view-tenant-modal-title"
          >
            <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
              <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
                <div className="flex items-center gap-3 min-w-0">
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-emerald-100 text-[#3E8E41] font-bold text-sm">
                    {getInitials(viewingTenant.full_name)}
                  </div>
                  <div className="min-w-0">
                    <h3
                      id="view-tenant-modal-title"
                      className="text-base font-bold text-[#0f172a] truncate"
                    >
                      {viewingTenant.full_name}
                    </h3>
                    <div className="text-xs text-gray-500 truncate">
                      {property?.property_name || viewingTenant.property_id} ·{' '}
                      {unit ? `${unit.unit_name} (${unit.floor})` : viewingTenant.unit_id}
                    </div>
                  </div>
                </div>
                <button
                  type="button"
                  onClick={() => setViewingTenant(null)}
                  className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                  aria-label="Close tenant details"
                >
                  <X className="w-5 h-5" />
                </button>
              </div>

              <div className="rounded-xl border border-gray-200 bg-gray-50/70 p-3.5 space-y-2 text-xs">
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Status</span>
                  <span className="font-bold text-[#3E8E41]">
                    {viewingTenant.is_active ? 'Active Tenant' : 'Moved Out'}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Agreement Type</span>
                  <span className="font-bold text-[#0f172a]">
                    {viewingTenant.lease_type}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">WhatsApp Phone</span>
                  <span className="font-mono font-semibold text-[#0f172a]">
                    {viewingTenant.whatsapp_phone}
                  </span>
                </div>
                {viewingTenant.email && (
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-500">Email</span>
                    <span className="font-mono text-[#0f172a] truncate">
                      {viewingTenant.email}
                    </span>
                  </div>
                )}
                {viewingTenant.lease_type === 'Rental' ? (
                  <>
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-500">Monthly Rent</span>
                      <span className="font-mono font-bold text-[#3E8E41]">
                        {formatINR(viewingTenant.monthly_rent)}
                      </span>
                    </div>
                    <div className="flex justify-between gap-2">
                      <span className="text-gray-500">Security Deposit</span>
                      <span className="font-mono font-semibold text-[#0f172a]">
                        {formatINR(viewingTenant.security_deposit)}
                      </span>
                    </div>
                  </>
                ) : (
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-500">Lease Deposit</span>
                    <span className="font-mono font-bold text-[#3E8E41]">
                      {formatINR(viewingTenant.lease_deposit)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Cleaning / Water Rate</span>
                  <span className="font-mono font-semibold text-[#0f172a]">
                    {formatINR(viewingTenant.monthly_maintenance_charge)} · ₹
                    {viewingTenant.water_charge}/L
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Move-In → Lease End</span>
                  <span className="font-mono text-[#0f172a]">
                    {viewingTenant.move_in_date} → {endDate}
                  </span>
                </div>
                <div className="flex justify-between gap-2">
                  <span className="text-gray-500">Tenure Remaining</span>
                  <span className="font-semibold text-[#0f172a]">
                    {viewingTenant.is_active ? tenureInfo.label : 'Moved Out'}
                  </span>
                </div>
                {unit && (
                  <div className="flex justify-between gap-2">
                    <span className="text-gray-500">EB Meter</span>
                    <span className="font-mono text-[#0f172a] text-right">
                      {formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)}
                    </span>
                  </div>
                )}
                <div className="flex justify-between gap-2 pt-1.5 border-t border-gray-200">
                  <span className="text-gray-600 font-semibold">Pending Invoice Balance</span>
                  <span
                    className={`font-mono font-extrabold ${
                      unpaidTotal > 0 ? 'text-rose-700' : 'text-[#3E8E41]'
                    }`}
                  >
                    {formatINR(unpaidTotal)}
                  </span>
                </div>
              </div>

              <div className="flex flex-wrap items-center justify-end gap-2 pt-1">
                {hasAgreement && (
                  <button
                    type="button"
                    onClick={() => {
                      const t = viewingTenant;
                      setViewingTenant(null);
                      setPreviewTenant(t);
                    }}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-emerald-200 bg-emerald-50 px-3 py-2 text-xs font-bold text-[#3E8E41] hover:bg-emerald-100 cursor-pointer"
                  >
                    <FileText className="w-3.5 h-3.5" />
                    <span>Agreement</span>
                  </button>
                )}
                {viewingTenant.is_active && !isReadOnly && (
                  <>
                    <button
                      type="button"
                      onClick={() => {
                        const t = viewingTenant;
                        setViewingTenant(null);
                        openEditTenantModal(t);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer"
                    >
                      <Pencil className="w-3.5 h-3.5 text-[#489E44]" />
                      <span>Edit</span>
                    </button>
                    <button
                      type="button"
                      onClick={() => {
                        const id = viewingTenant.id;
                        setViewingTenant(null);
                        openMoveOutModal(id);
                      }}
                      className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-2 text-xs font-bold text-white hover:bg-slate-800 cursor-pointer"
                    >
                      <LogOut className="w-3.5 h-3.5" />
                      <span>Move-Out</span>
                    </button>
                  </>
                )}
                <button
                  type="button"
                  onClick={() => setViewingTenant(null)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 hover:bg-gray-50 cursor-pointer"
                >
                  Close
                </button>
              </div>
            </div>
          </div>
        );
      })()}
    </div>
  );
};
