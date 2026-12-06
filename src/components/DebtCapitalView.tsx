import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarClock,
  Coins,
  HandCoins,
  KeyRound,
  Landmark,
  PiggyBank,
  Plus,
  Repeat,
  ShieldCheck,
  Trash2,
  X,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  ChitFundRecord,
  ExpenseRecord,
  FamilyCapitalEntryType,
  FamilyCapitalRecord,
  FundPurposeCategory,
  GoldLoanRecord,
  InvoiceRecord,
  LeaseAllocationRecord,
  PropertyHouse,
  TenantRecord,
  Unit,
  WealthOwner,
  WealthStatus,
} from '../types/estate';
import {
  formatBillingMonthLabel,
  formatCompactINR,
  formatINR,
  getInvoiceBreakdown,
} from '../utils/billingEngine';

interface DebtCapitalViewProps {
  properties: PropertyHouse[];
  units: Unit[];
  tenants: TenantRecord[];
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  billingMonth: string;
  goldLoans: GoldLoanRecord[];
  chitFunds: ChitFundRecord[];
  familyCapital: FamilyCapitalRecord[];
  leaseAllocations: LeaseAllocationRecord[];
  onBack: () => void;
  onSaveGoldLoan: (loan: GoldLoanRecord) => Promise<boolean> | boolean;
  onDeleteGoldLoan: (loanId: string) => Promise<boolean> | boolean;
  onSaveChitFund: (chit: ChitFundRecord) => Promise<boolean> | boolean;
  onDeleteChitFund: (chitId: string) => Promise<boolean> | boolean;
  onSaveFamilyCapital: (record: FamilyCapitalRecord) => Promise<boolean> | boolean;
  onDeleteFamilyCapital: (itemId: string) => Promise<boolean> | boolean;
  onSaveLeaseAllocation: (allocation: LeaseAllocationRecord) => Promise<boolean> | boolean;
  onAddExpense?: (expense: ExpenseRecord) => Promise<boolean> | boolean;
  isReadOnly?: boolean;
  createdByLabel?: string;
}

type LedgerTab = 'loans' | 'chits' | 'leases' | 'capital';
type OwnerFilter = 'ALL' | WealthOwner;
type PurposeFilter = 'ALL' | FundPurposeCategory;

const OWNERS: WealthOwner[] = ['Common', 'Mom', 'Karthik'];
const PURPOSE_CATEGORIES: FundPurposeCategory[] = [
  'Property Construction',
  'Debt / Lease Settlement',
  'Investment / Savings',
  'Medical / Emergency',
  'Personal / Other',
];

function getOwnerChipClasses(owner: WealthOwner): string {
  switch (owner) {
    case 'Mom':
      return 'bg-amber-50 text-amber-800 border-amber-200/80';
    case 'Karthik':
      return 'bg-emerald-50 text-[#0F5132] border-emerald-200/80';
    case 'Common':
    default:
      return 'bg-sky-50 text-sky-800 border-sky-200/80';
  }
}

function getPurposeVisual(purpose: FundPurposeCategory): {
  barColor: string;
  dotColor: string;
  chipClasses: string;
  shortLabel: string;
} {
  switch (purpose) {
    case 'Property Construction':
      return {
        barColor: '#0F5132',
        dotColor: 'bg-[#0F5132]',
        chipClasses: 'bg-emerald-50 text-[#0F5132]',
        shortLabel: 'Construction',
      };
    case 'Debt / Lease Settlement':
      return {
        barColor: '#0284C7',
        dotColor: 'bg-[#0284C7]',
        chipClasses: 'bg-sky-50 text-sky-700',
        shortLabel: 'Debt Settle',
      };
    case 'Investment / Savings':
      return {
        barColor: '#16A34A',
        dotColor: 'bg-[#16A34A]',
        chipClasses: 'bg-green-50 text-emerald-700',
        shortLabel: 'Investments',
      };
    case 'Medical / Emergency':
      return {
        barColor: '#B45309',
        dotColor: 'bg-[#B45309]',
        chipClasses: 'bg-amber-50 text-amber-800',
        shortLabel: 'Medical',
      };
    case 'Personal / Other':
    default:
      return {
        barColor: '#64748B',
        dotColor: 'bg-slate-500',
        chipClasses: 'bg-slate-100 text-slate-700',
        shortLabel: 'Personal',
      };
  }
}

function getDaysUntil(isoDate: string | null | undefined): number | null {
  if (!isoDate) return null;
  const clean = String(isoDate).trim().slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return null;
  const target = new Date(parts[0], parts[1] - 1, parts[2]);
  const now = new Date();
  const today = new Date(now.getFullYear(), now.getMonth(), now.getDate());
  return Math.round((target.getTime() - today.getTime()) / (1000 * 60 * 60 * 24));
}

function formatDisplayDate(isoDate: string | null | undefined): string {
  if (!isoDate) return '—';
  const clean = String(isoDate).trim().slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) return clean;
  const d = new Date(parts[0], parts[1] - 1, parts[2]);
  return d.toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function addOneMonthIso(isoDate: string): string {
  const clean = String(isoDate || '').slice(0, 10);
  const parts = clean.split('-').map(Number);
  if (parts.length !== 3 || parts.some((n) => !Number.isFinite(n))) {
    const d = new Date();
    d.setMonth(d.getMonth() + 1);
    return d.toISOString().slice(0, 10);
  }
  const [y, m, day] = parts;
  const nextMonthFirst = new Date(y, m, 1);
  const maxDay = new Date(
    nextMonthFirst.getFullYear(),
    nextMonthFirst.getMonth() + 1,
    0
  ).getDate();
  const clampedDay = Math.min(day, maxDay);
  const target = new Date(
    nextMonthFirst.getFullYear(),
    nextMonthFirst.getMonth(),
    clampedDay
  );
  return `${target.getFullYear()}-${String(target.getMonth() + 1).padStart(
    2,
    '0'
  )}-${String(target.getDate()).padStart(2, '0')}`;
}

function makeUid(prefix: string): string {
  return `${prefix}-${Date.now().toString(36)}-${Math.random()
    .toString(36)
    .slice(2, 6)}`;
}

interface EnrichedLeaseRow {
  tenant: TenantRecord;
  houseName: string;
  unitLabel: string;
  depositAmount: number;
  owner: WealthOwner;
  purpose_category: FundPurposeCategory;
  purpose_note: string;
  status: WealthStatus;
  daysLeft: number | null;
}

export const DebtCapitalView: React.FC<DebtCapitalViewProps> = ({
  properties,
  units,
  tenants,
  invoices,
  expenses,
  billingMonth,
  goldLoans,
  chitFunds,
  familyCapital,
  leaseAllocations,
  onBack,
  onSaveGoldLoan,
  onDeleteGoldLoan,
  onSaveChitFund,
  onDeleteChitFund,
  onSaveFamilyCapital,
  onDeleteFamilyCapital,
  onSaveLeaseAllocation,
  onAddExpense,
  isReadOnly = false,
  createdByLabel = 'Owner',
}) => {
  const { isDesktopLayout } = useLayoutMode();

  const [ownerFilter, setOwnerFilter] = useState<OwnerFilter>('ALL');
  const [purposeFilter, setPurposeFilter] = useState<PurposeFilter>('ALL');
  const [statusFilter, setStatusFilter] = useState<WealthStatus>('Active');
  const [activeTab, setActiveTab] = useState<LedgerTab>('loans');

  // Mobile "+ Add" picker sheet
  const [showAddPicker, setShowAddPicker] = useState(false);

  // Gold Loan Add / Edit / Part-Pay modal state
  const [goldLoanModal, setGoldLoanModal] = useState<{
    mode: 'add' | 'edit';
    record: GoldLoanRecord;
    partPayAmount: string;
  } | null>(null);
  const [confirmDeleteLoanId, setConfirmDeleteLoanId] = useState<string | null>(null);

  // Log Gold Loan Interest modal state
  const [interestModalLoan, setInterestModalLoan] = useState<GoldLoanRecord | null>(
    null
  );
  const [interestPayDate, setInterestPayDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [interestPayAmount, setInterestPayAmount] = useState<string>('');
  const [interestNewRenewalDate, setInterestNewRenewalDate] = useState<string>('');
  const [recordInterestAsExpense, setRecordInterestAsExpense] = useState<boolean>(true);
  const [interestExpenseHouseId, setInterestExpenseHouseId] = useState<string>('OTHER');

  // Chit Fund Add / Edit modal state
  const [chitModal, setChitModal] = useState<{
    mode: 'add' | 'edit';
    record: ChitFundRecord;
  } | null>(null);
  const [confirmDeleteChitId, setConfirmDeleteChitId] = useState<string | null>(null);

  // Pay Chit Installment modal state
  const [payChitTarget, setPayChitTarget] = useState<ChitFundRecord | null>(null);
  const [chitPayCash, setChitPayCash] = useState<string>('');
  const [chitPayDividend, setChitPayDividend] = useState<string>('0');
  const [chitPayDate, setChitPayDate] = useState<string>(
    new Date().toISOString().slice(0, 10)
  );
  const [chitAdvanceDueDate, setChitAdvanceDueDate] = useState<boolean>(true);
  const [recordChitAsExpense, setRecordChitAsExpense] = useState<boolean>(false);

  // Family Capital Add / Update / Settle modal state
  const [capitalModal, setCapitalModal] = useState<{
    mode: 'add' | 'edit';
    record: FamilyCapitalRecord;
    repayAmount: string;
  } | null>(null);
  const [confirmDeleteCapId, setConfirmDeleteCapId] = useState<string | null>(null);

  // Lease Allocation modal state
  const [leaseModalTarget, setLeaseModalTarget] = useState<EnrichedLeaseRow | null>(
    null
  );
  const [leaseEditOwner, setLeaseEditOwner] = useState<WealthOwner>('Common');
  const [leaseEditPurpose, setLeaseEditPurpose] = useState<FundPurposeCategory>(
    'Property Construction'
  );
  const [leaseEditNote, setLeaseEditNote] = useState<string>('');

  const [isSubmitting, setIsSubmitting] = useState<boolean>(false);
  const [modalError, setModalError] = useState<string | null>(null);

  const propertyById = useMemo(
    () => new Map(properties.map((p) => [p.property_id, p])),
    [properties]
  );
  const unitById = useMemo(() => new Map(units.map((u) => [u.unit_id, u])), [units]);
  const allocationByTenantId = useMemo(
    () => new Map(leaseAllocations.map((a) => [a.tenant_id, a])),
    [leaseAllocations]
  );

  // Live Lease Liabilities derived from Tenants with lease_type === 'Lease'
  const enrichedLeases = useMemo<EnrichedLeaseRow[]>(() => {
    return tenants
      .filter((t) => t.lease_type === 'Lease')
      .map((t) => {
        const unit = unitById.get(t.unit_id);
        const house = propertyById.get(unit?.property_id || t.property_id);
        const alloc = allocationByTenantId.get(t.id);
        const depositAmount = t.lease_deposit || t.security_deposit || 0;
        const status: WealthStatus = t.is_active ? 'Active' : 'Settled';
        return {
          tenant: t,
          houseName: house?.property_name || 'House',
          unitLabel: unit ? `${unit.unit_name}` : 'Unit',
          depositAmount,
          owner: alloc?.owner || 'Common',
          purpose_category: alloc?.purpose_category || 'Property Construction',
          purpose_note:
            alloc?.purpose_note ||
            `${house?.property_name || 'Property'} Lease Deposit`,
          status,
          daysLeft: getDaysUntil(t.lease_end_date),
        };
      })
      .sort((a, b) => {
        if (a.status !== b.status) return a.status === 'Active' ? -1 : 1;
        return (a.daysLeft ?? 9999) - (b.daysLeft ?? 9999);
      });
  }, [tenants, unitById, propertyById, allocationByTenantId]);

  const matchesFilters = (owner: WealthOwner, purpose: FundPurposeCategory) => {
    if (ownerFilter !== 'ALL' && owner !== ownerFilter) return false;
    if (purposeFilter !== 'ALL' && purpose !== purposeFilter) return false;
    return true;
  };

  // Active items matching Owner + Purpose filters (for KPIs, Exposure & Deployment, Watchlist)
  const activeFilteredGoldLoans = useMemo(
    () =>
      goldLoans.filter(
        (g) =>
          g.status === 'Active' && matchesFilters(g.owner, g.purpose_category)
      ),
    [goldLoans, ownerFilter, purposeFilter]
  );

  const activeFilteredChitFunds = useMemo(
    () =>
      chitFunds.filter(
        (c) =>
          c.status === 'Active' && matchesFilters(c.owner, c.purpose_category)
      ),
    [chitFunds, ownerFilter, purposeFilter]
  );

  const activeFilteredLeases = useMemo(
    () =>
      enrichedLeases.filter(
        (l) =>
          l.status === 'Active' && matchesFilters(l.owner, l.purpose_category)
      ),
    [enrichedLeases, ownerFilter, purposeFilter]
  );

  const activeFilteredFamilyCapital = useMemo(
    () =>
      familyCapital.filter(
        (f) =>
          f.status === 'Active' && matchesFilters(f.owner, f.purpose_category)
      ),
    [familyCapital, ownerFilter, purposeFilter]
  );

  // Tab lists filtered by Owner + Purpose + Status toggle
  const visibleGoldLoans = useMemo(
    () =>
      goldLoans
        .filter(
          (g) =>
            g.status === statusFilter &&
            matchesFilters(g.owner, g.purpose_category)
        )
        .sort((a, b) => a.renewal_date.localeCompare(b.renewal_date)),
    [goldLoans, statusFilter, ownerFilter, purposeFilter]
  );

  const visibleChitFunds = useMemo(
    () =>
      chitFunds
        .filter(
          (c) =>
            c.status === statusFilter &&
            matchesFilters(c.owner, c.purpose_category)
        )
        .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date)),
    [chitFunds, statusFilter, ownerFilter, purposeFilter]
  );

  const visibleLeases = useMemo(
    () =>
      enrichedLeases.filter(
        (l) =>
          l.status === statusFilter &&
          matchesFilters(l.owner, l.purpose_category)
      ),
    [enrichedLeases, statusFilter, ownerFilter, purposeFilter]
  );

  const visibleFamilyCapital = useMemo(
    () =>
      familyCapital
        .filter(
          (f) =>
            f.status === statusFilter &&
            matchesFilters(f.owner, f.purpose_category)
        )
        .sort((a, b) => b.entry_date.localeCompare(a.entry_date)),
    [familyCapital, statusFilter, ownerFilter, purposeFilter]
  );

  // Live Rental Net Surplus for the selected billingMonth
  const monthlyRentalNetSurplus = useMemo(() => {
    const income = invoices
      .filter((inv) => inv.billing_month === billingMonth)
      .reduce((sum, inv) => sum + getInvoiceBreakdown(inv).totalAmount, 0);
    const expense = expenses
      .filter((exp) => exp.month === billingMonth)
      .reduce((sum, exp) => sum + (exp.amount || 0), 0);
    return income - expense;
  }, [invoices, expenses, billingMonth]);

  // Top 4 KPIs
  const kpiSummary = useMemo(() => {
    const goldDebt = activeFilteredGoldLoans.reduce(
      (sum, g) => sum + (g.principal_amount || 0),
      0
    );
    const prizedChits = activeFilteredChitFunds.filter((c) => c.is_prized);
    const prizedChitLiability = prizedChits.reduce(
      (sum, c) =>
        sum +
        Math.max(0, (c.total_months || 0) - (c.paid_months || 0)) *
          (c.monthly_installment || 0),
      0
    );
    const borrowings = activeFilteredFamilyCapital.filter(
      (f) => f.entry_type === 'Personal Borrowing'
    );
    const borrowingLiability = borrowings.reduce(
      (sum, f) => sum + (f.remaining_amount || 0),
      0
    );
    const totalDebt = goldDebt + prizedChitLiability + borrowingLiability;

    const leaseLiability = activeFilteredLeases.reduce(
      (sum, l) => sum + l.depositAmount,
      0
    );

    const unprizedChits = activeFilteredChitFunds.filter((c) => !c.is_prized);
    const unprizedChitSavings = unprizedChits.reduce(
      (sum, c) => sum + (c.total_paid || 0),
      0
    );
    const capitalPutIn = activeFilteredFamilyCapital
      .filter((f) => f.entry_type === 'Capital Put In')
      .reduce((sum, f) => sum + (f.remaining_amount || 0), 0);
    const totalInvestmentsAndSavings = unprizedChitSavings + capitalPutIn;

    const totalChitDividend = chitFunds
      .filter((c) => matchesFilters(c.owner, c.purpose_category))
      .reduce((sum, c) => sum + (c.dividend_earned || 0), 0);

    const monthlyInterest = activeFilteredGoldLoans.reduce(
      (sum, g) => sum + (g.monthly_interest || 0),
      0
    );
    const monthlyChitInstallments = activeFilteredChitFunds.reduce(
      (sum, c) => sum + (c.monthly_installment || 0),
      0
    );
    const monthlyOutflow = monthlyInterest + monthlyChitInstallments;

    return {
      totalDebt,
      goldLoanCount: activeFilteredGoldLoans.length,
      prizedChitCount: prizedChits.length,
      borrowingCount: borrowings.length,
      leaseLiability,
      leasedUnitCount: activeFilteredLeases.length,
      totalInvestmentsAndSavings,
      totalChitDividend,
      monthlyOutflow,
    };
  }, [
    activeFilteredGoldLoans,
    activeFilteredChitFunds,
    activeFilteredFamilyCapital,
    activeFilteredLeases,
    chitFunds,
    ownerFilter,
    purposeFilter,
  ]);

  // Exposure by Owner & Fund Deployment (scoped by active purposeFilter across all 3 owners; deployment scoped by ownerFilter too)
  const analyticsData = useMemo(() => {
    const ownerTotals: Record<WealthOwner, number> = {
      Common: 0,
      Mom: 0,
      Karthik: 0,
    };
    let momHasActiveGoldLoan = false;

    const matchPurposeOnly = (purpose: FundPurposeCategory) =>
      purposeFilter === 'ALL' || purpose === purposeFilter;

    goldLoans.forEach((g) => {
      if (g.status !== 'Active' || !matchPurposeOnly(g.purpose_category)) return;
      ownerTotals[g.owner] += g.principal_amount || 0;
      if (g.owner === 'Mom') momHasActiveGoldLoan = true;
    });

    chitFunds.forEach((c) => {
      if (c.status !== 'Active' || !c.is_prized || !matchPurposeOnly(c.purpose_category)) {
        return;
      }
      const rem =
        Math.max(0, (c.total_months || 0) - (c.paid_months || 0)) *
        (c.monthly_installment || 0);
      ownerTotals[c.owner] += rem;
    });

    familyCapital.forEach((f) => {
      if (
        f.status !== 'Active' ||
        f.entry_type !== 'Personal Borrowing' ||
        !matchPurposeOnly(f.purpose_category)
      ) {
        return;
      }
      ownerTotals[f.owner] += f.remaining_amount || 0;
    });

    enrichedLeases.forEach((l) => {
      if (l.status !== 'Active' || !matchPurposeOnly(l.purpose_category)) return;
      ownerTotals[l.owner] += l.depositAmount;
    });

    const totalAllOwnersExposure =
      ownerTotals.Common + ownerTotals.Mom + ownerTotals.Karthik;

    // Deployment breakdown across active obligations matching BOTH ownerFilter and purposeFilter
    const purposeTotals = new Map<FundPurposeCategory, number>();
    PURPOSE_CATEGORIES.forEach((cat) => purposeTotals.set(cat, 0));

    const addPurposeAmt = (cat: FundPurposeCategory, amt: number) => {
      if (amt <= 0) return;
      purposeTotals.set(cat, (purposeTotals.get(cat) || 0) + amt);
    };

    activeFilteredGoldLoans.forEach((g) =>
      addPurposeAmt(g.purpose_category, g.principal_amount || 0)
    );
    activeFilteredChitFunds
      .filter((c) => c.is_prized)
      .forEach((c) =>
        addPurposeAmt(
          c.purpose_category,
          Math.max(0, (c.total_months || 0) - (c.paid_months || 0)) *
            (c.monthly_installment || 0)
        )
      );
    activeFilteredFamilyCapital
      .filter((f) => f.entry_type === 'Personal Borrowing')
      .forEach((f) =>
        addPurposeAmt(f.purpose_category, f.remaining_amount || 0)
      );
    activeFilteredLeases.forEach((l) =>
      addPurposeAmt(l.purpose_category, l.depositAmount)
    );

    const deploymentRows = PURPOSE_CATEGORIES.map((cat) => ({
      category: cat,
      amount: purposeTotals.get(cat) || 0,
      ...getPurposeVisual(cat),
    })).filter((r) => r.amount > 0);

    const totalDeployed = deploymentRows.reduce((s, r) => s + r.amount, 0);

    return {
      ownerTotals,
      totalAllOwnersExposure,
      momHasActiveGoldLoan,
      deploymentRows,
      totalDeployed,
    };
  }, [
    goldLoans,
    chitFunds,
    familyCapital,
    enrichedLeases,
    purposeFilter,
    activeFilteredGoldLoans,
    activeFilteredChitFunds,
    activeFilteredFamilyCapital,
    activeFilteredLeases,
  ]);

  // Renewals & Lease Settlement Watchlist
  const watchlist = useMemo(() => {
    const expiringLeases = activeFilteredLeases
      .filter((l) => l.daysLeft !== null && l.daysLeft <= 90)
      .sort((a, b) => (a.daysLeft ?? 999) - (b.daysLeft ?? 999))
      .slice(0, 2);

    const upcomingLoans = [...activeFilteredGoldLoans]
      .sort((a, b) => a.renewal_date.localeCompare(b.renewal_date))
      .slice(0, 2);

    const upcomingChits = [...activeFilteredChitFunds]
      .sort((a, b) => a.next_due_date.localeCompare(b.next_due_date))
      .slice(0, 2);

    return {
      expiringLeases,
      upcomingLoans,
      upcomingChits,
      isEmpty:
        expiringLeases.length === 0 &&
        upcomingLoans.length === 0 &&
        upcomingChits.length === 0,
    };
  }, [activeFilteredLeases, activeFilteredGoldLoans, activeFilteredChitFunds]);

  // Modal Openers
  const openAddGoldLoanModal = () => {
    setModalError(null);
    setConfirmDeleteLoanId(null);
    const todayPlusYear = new Date();
    todayPlusYear.setFullYear(todayPlusYear.getFullYear() + 1);
    setGoldLoanModal({
      mode: 'add',
      partPayAmount: '',
      record: {
        id: makeUid('GL'),
        lender_name: '',
        account_number: '',
        owner: ownerFilter === 'ALL' ? 'Mom' : ownerFilter,
        purpose_category:
          purposeFilter === 'ALL' ? 'Property Construction' : purposeFilter,
        purpose_note: '',
        gold_weight_grams: 0,
        initial_principal: 0,
        principal_amount: 0,
        interest_rate_pct: 9.5,
        monthly_interest: 0,
        renewal_date: todayPlusYear.toISOString().slice(0, 10),
        status: 'Active',
        last_interest_paid_date: null,
      },
    });
  };

  const openEditGoldLoanModal = (loan: GoldLoanRecord) => {
    setModalError(null);
    setConfirmDeleteLoanId(null);
    setGoldLoanModal({
      mode: 'edit',
      partPayAmount: '',
      record: { ...loan },
    });
  };

  const openInterestModal = (loan: GoldLoanRecord) => {
    setModalError(null);
    setInterestModalLoan(loan);
    setInterestPayDate(new Date().toISOString().slice(0, 10));
    setInterestPayAmount(String(loan.monthly_interest || 0));
    setInterestNewRenewalDate(loan.renewal_date || '');
    setRecordInterestAsExpense(true);
    setInterestExpenseHouseId('OTHER');
  };

  const openAddChitModal = () => {
    setModalError(null);
    setConfirmDeleteChitId(null);
    const nextDue = new Date();
    nextDue.setDate(10);
    if (nextDue.getTime() < Date.now()) {
      nextDue.setMonth(nextDue.getMonth() + 1);
    }
    setChitModal({
      mode: 'add',
      record: {
        id: makeUid('CH'),
        chit_name: '',
        account_number: '',
        organizer: '',
        owner: ownerFilter === 'ALL' ? 'Common' : ownerFilter,
        purpose_category:
          purposeFilter === 'ALL' ? 'Investment / Savings' : purposeFilter,
        purpose_note: '',
        total_value: 500000,
        monthly_installment: 25000,
        total_months: 20,
        paid_months: 0,
        total_paid: 0,
        dividend_earned: 0,
        is_prized: false,
        prized_amount: 0,
        next_due_date: nextDue.toISOString().slice(0, 10),
        status: 'Active',
      },
    });
  };

  const openEditChitModal = (chit: ChitFundRecord) => {
    setModalError(null);
    setConfirmDeleteChitId(null);
    setChitModal({
      mode: 'edit',
      record: { ...chit },
    });
  };

  const openPayChitModal = (chit: ChitFundRecord) => {
    setModalError(null);
    setPayChitTarget(chit);
    setChitPayCash(String(chit.monthly_installment || 0));
    setChitPayDividend('0');
    setChitPayDate(new Date().toISOString().slice(0, 10));
    setChitAdvanceDueDate(true);
    setRecordChitAsExpense(false);
  };

  const openAddCapitalModal = () => {
    setModalError(null);
    setConfirmDeleteCapId(null);
    setCapitalModal({
      mode: 'add',
      repayAmount: '',
      record: {
        id: makeUid('CAP'),
        person_or_source: '',
        entry_type: 'Capital Put In',
        owner: ownerFilter === 'ALL' ? 'Karthik' : ownerFilter,
        purpose_category:
          purposeFilter === 'ALL' ? 'Property Construction' : purposeFilter,
        purpose_note: '',
        total_amount: 0,
        remaining_amount: 0,
        entry_date: new Date().toISOString().slice(0, 10),
        interest_rate_pct: 0,
        status: 'Active',
      },
    });
  };

  const openEditCapitalModal = (cap: FamilyCapitalRecord) => {
    setModalError(null);
    setConfirmDeleteCapId(null);
    setCapitalModal({
      mode: 'edit',
      repayAmount: '',
      record: { ...cap },
    });
  };

  const openLeasePurposeModal = (row: EnrichedLeaseRow) => {
    setModalError(null);
    setLeaseModalTarget(row);
    setLeaseEditOwner(row.owner);
    setLeaseEditPurpose(row.purpose_category);
    setLeaseEditNote(row.purpose_note);
  };

  // Modal Submit Handlers
  const handleSaveGoldLoanSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!goldLoanModal) return;
    setModalError(null);

    const rec = goldLoanModal.record;
    if (!rec.lender_name.trim()) {
      setModalError('Enter lender / bank name (e.g., Muthoot Finance).');
      return;
    }

    const partPay = Math.max(0, Number(goldLoanModal.partPayAmount) || 0);
    const nextPrincipal = Math.max(0, Math.round(rec.principal_amount - partPay));
    const nextInitial = Math.max(
      nextPrincipal,
      Math.round(rec.initial_principal || rec.principal_amount)
    );
    const nextMonthlyInterest =
      partPay > 0 && rec.interest_rate_pct > 0
        ? Math.round((nextPrincipal * (rec.interest_rate_pct / 100)) / 12)
        : Math.max(0, Math.round(rec.monthly_interest));
    const nextStatus: WealthStatus =
      nextPrincipal === 0 ? 'Settled' : rec.status;

    setIsSubmitting(true);
    try {
      const ok = await onSaveGoldLoan({
        ...rec,
        lender_name: rec.lender_name.trim(),
        account_number: rec.account_number.trim(),
        purpose_note: rec.purpose_note.trim(),
        initial_principal: nextInitial,
        principal_amount: nextPrincipal,
        monthly_interest: nextMonthlyInterest,
        status: nextStatus,
      });
      if (ok === false) {
        setModalError('Failed saving gold loan. Please retry.');
        return;
      }
      setGoldLoanModal(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeleteGoldLoan = async (loanId: string) => {
    setIsSubmitting(true);
    try {
      const ok = await onDeleteGoldLoan(loanId);
      if (ok !== false) {
        setGoldLoanModal(null);
        setConfirmDeleteLoanId(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleLogInterestSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!interestModalLoan) return;
    setModalError(null);

    const amt = Math.round(Number(interestPayAmount) || 0);
    if (amt <= 0) {
      setModalError('Enter an interest payment amount greater than ₹0.');
      return;
    }

    setIsSubmitting(true);
    try {
      const updatedLoan: GoldLoanRecord = {
        ...interestModalLoan,
        last_interest_paid_date: interestPayDate,
        renewal_date: interestNewRenewalDate || interestModalLoan.renewal_date,
      };
      const savedLoan = await onSaveGoldLoan(updatedLoan);
      if (savedLoan === false) {
        setModalError('Failed updating gold loan record.');
        return;
      }

      if (recordInterestAsExpense && onAddExpense) {
        const chosenHouse = propertyById.get(interestExpenseHouseId);
        const payDateClean = interestPayDate || new Date().toISOString().slice(0, 10);
        const acctTag = interestModalLoan.account_number
          ? ` (${interestModalLoan.account_number})`
          : '';
        await onAddExpense({
          id: makeUid('EXP'),
          date: payDateClean,
          month: payDateClean.slice(0, 7),
          house_id: chosenHouse ? chosenHouse.property_id : 'OTHER',
          house_name: chosenHouse ? chosenHouse.property_name : 'General / Other',
          category: 'Other',
          description: `Gold Loan Interest — ${interestModalLoan.lender_name}${acctTag} [${interestModalLoan.owner}]`,
          amount: amt,
          created_by: createdByLabel,
        });
      }

      setInterestModalLoan(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveChitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!chitModal) return;
    setModalError(null);

    const rec = chitModal.record;
    if (!rec.chit_name.trim()) {
      setModalError('Enter chit fund name (e.g., Shriram Chits #CH-104).');
      return;
    }
    if (rec.total_months < 1) {
      setModalError('Total months must be at least 1.');
      return;
    }

    setIsSubmitting(true);
    try {
      const ok = await onSaveChitFund({
        ...rec,
        chit_name: rec.chit_name.trim(),
        account_number: rec.account_number.trim(),
        organizer: rec.organizer.trim(),
        purpose_note: rec.purpose_note.trim(),
        paid_months: Math.min(rec.total_months, Math.max(0, Math.round(rec.paid_months))),
        status: rec.paid_months >= rec.total_months ? 'Settled' : rec.status,
      });
      if (ok === false) {
        setModalError('Failed saving chit fund. Please retry.');
        return;
      }
      setChitModal(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeleteChit = async (chitId: string) => {
    setIsSubmitting(true);
    try {
      const ok = await onDeleteChitFund(chitId);
      if (ok !== false) {
        setChitModal(null);
        setConfirmDeleteChitId(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handlePayChitSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!payChitTarget) return;
    setModalError(null);

    const cash = Math.max(0, Math.round(Number(chitPayCash) || 0));
    const dividend = Math.max(0, Math.round(Number(chitPayDividend) || 0));
    if (cash <= 0 && dividend <= 0) {
      setModalError('Enter the installment cash paid amount.');
      return;
    }

    const nextPaidMonths = Math.min(
      payChitTarget.total_months,
      payChitTarget.paid_months + 1
    );
    const nextStatus: WealthStatus =
      nextPaidMonths >= payChitTarget.total_months ? 'Settled' : payChitTarget.status;
    const nextDue = chitAdvanceDueDate
      ? addOneMonthIso(payChitTarget.next_due_date)
      : payChitTarget.next_due_date;

    setIsSubmitting(true);
    try {
      const ok = await onSaveChitFund({
        ...payChitTarget,
        paid_months: nextPaidMonths,
        total_paid: Math.round((payChitTarget.total_paid || 0) + cash),
        dividend_earned: Math.round((payChitTarget.dividend_earned || 0) + dividend),
        next_due_date: nextDue,
        status: nextStatus,
      });
      if (ok === false) {
        setModalError('Failed recording chit installment.');
        return;
      }

      if (recordChitAsExpense && onAddExpense && cash > 0) {
        const payDateClean = chitPayDate || new Date().toISOString().slice(0, 10);
        await onAddExpense({
          id: makeUid('EXP'),
          date: payDateClean,
          month: payDateClean.slice(0, 7),
          house_id: 'OTHER',
          house_name: 'General / Other',
          category: 'Other',
          description: `Chit Installment #${nextPaidMonths}/${payChitTarget.total_months} — ${payChitTarget.chit_name} [${payChitTarget.owner}]`,
          amount: cash,
          created_by: createdByLabel,
        });
      }

      setPayChitTarget(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveCapitalSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!capitalModal) return;
    setModalError(null);

    const rec = capitalModal.record;
    if (!rec.person_or_source.trim()) {
      setModalError('Enter person or capital source name.');
      return;
    }

    const repay = Math.max(0, Math.round(Number(capitalModal.repayAmount) || 0));
    const baseTotal = Math.max(0, Math.round(rec.total_amount));
    const baseRemaining =
      capitalModal.mode === 'add' && rec.remaining_amount === 0
        ? baseTotal
        : Math.max(0, Math.round(rec.remaining_amount));
    const nextRemaining = Math.max(0, baseRemaining - repay);
    const nextStatus: WealthStatus = nextRemaining === 0 ? 'Settled' : rec.status;

    setIsSubmitting(true);
    try {
      const ok = await onSaveFamilyCapital({
        ...rec,
        person_or_source: rec.person_or_source.trim(),
        purpose_note: rec.purpose_note.trim(),
        total_amount: Math.max(baseTotal, nextRemaining),
        remaining_amount: nextRemaining,
        status: nextStatus,
      });
      if (ok === false) {
        setModalError('Failed saving capital record. Please retry.');
        return;
      }
      setCapitalModal(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleConfirmDeleteCapital = async (itemId: string) => {
    setIsSubmitting(true);
    try {
      const ok = await onDeleteFamilyCapital(itemId);
      if (ok !== false) {
        setCapitalModal(null);
        setConfirmDeleteCapId(null);
      }
    } finally {
      setIsSubmitting(false);
    }
  };

  const handleSaveLeaseAllocationSubmit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!leaseModalTarget) return;
    setModalError(null);

    setIsSubmitting(true);
    try {
      const ok = await onSaveLeaseAllocation({
        tenant_id: leaseModalTarget.tenant.id,
        owner: leaseEditOwner,
        purpose_category: leaseEditPurpose,
        purpose_note: leaseEditNote.trim(),
      });
      if (ok === false) {
        setModalError('Failed saving lease allocation. Please retry.');
        return;
      }
      setLeaseModalTarget(null);
    } finally {
      setIsSubmitting(false);
    }
  };

  const ownerSubLabel =
    ownerFilter === 'ALL' ? 'All Owners' : `${ownerFilter}`;
  const purposeSubLabel =
    purposeFilter === 'ALL' ? 'All Purposes' : purposeFilter;

  return (
    <div className={isDesktopLayout ? 'space-y-5' : 'pb-24'}>
      {isDesktopLayout ? (
        <>
          {/* DESKTOP HEADER & FILTERS */}
          <div className="space-y-3">
            <div className="flex flex-wrap items-start justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                  Capital, Debt &amp; Investments
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Track loans, chits, lease liabilities, and how capital is deployed.
                </p>
              </div>

              {!isReadOnly && (
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={openAddChitModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5 text-slate-600" />
                    <span>Add Chit</span>
                  </button>

                  <button
                    type="button"
                    onClick={openAddCapitalModal}
                    className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5 text-slate-600" />
                    <span>Add Capital</span>
                  </button>

                  <button
                    type="button"
                    onClick={openAddGoldLoanModal}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Gold Loan</span>
                  </button>
                </div>
              )}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-3">
              {/* Owner Pills */}
              <div className="flex flex-wrap items-center gap-1.5">
                {(['ALL', ...OWNERS] as OwnerFilter[]).map((owner) => {
                  const isActive = ownerFilter === owner;
                  return (
                    <button
                      key={owner}
                      type="button"
                      onClick={() => setOwnerFilter(owner)}
                      className={`px-3.5 py-1.5 rounded-full text-xs font-bold border whitespace-nowrap cursor-pointer transition-colors ${
                        isActive
                          ? 'bg-[#0F5132] text-white border-[#0F5132]'
                          : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                      }`}
                    >
                      {owner === 'ALL' ? 'All Owners' : owner}
                    </button>
                  );
                })}
              </div>

              {/* Purpose Dropdown */}
              <div className="flex items-center gap-2">
                <label
                  htmlFor="desktop-purpose-filter"
                  className="text-xs font-semibold text-slate-500 whitespace-nowrap"
                >
                  Purpose:
                </label>
                <select
                  id="desktop-purpose-filter"
                  value={purposeFilter}
                  onChange={(e) => setPurposeFilter(e.target.value as PurposeFilter)}
                  className="rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-xs font-semibold text-slate-800 cursor-pointer min-w-[175px]"
                >
                  <option value="ALL">All Purposes</option>
                  {PURPOSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>
            </div>
          </div>

          {/* DESKTOP TOP 4 KPI CARDS */}
          <div className="grid grid-cols-1 sm:grid-cols-2 xl:grid-cols-4 gap-4">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Total Debt &amp; Obligations
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-rose-50 text-rose-600">
                  <Landmark className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold text-slate-900 font-mono tabular-nums">
                {formatINR(kpiSummary.totalDebt)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                {kpiSummary.goldLoanCount} gold loan
                {kpiSummary.goldLoanCount === 1 ? '' : 's'} ·{' '}
                {kpiSummary.prizedChitCount} prized chit · {kpiSummary.borrowingCount}{' '}
                borrowing
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Lease Deposit Liability
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-sky-50 text-sky-600">
                  <KeyRound className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold text-slate-900 font-mono tabular-nums">
                {formatINR(kpiSummary.leaseLiability)}
              </div>
              <div className="mt-1 text-[11px] text-slate-500">
                Refundable across {kpiSummary.leasedUnitCount} leased unit
                {kpiSummary.leasedUnitCount === 1 ? '' : 's'}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Investments &amp; Chit Savings
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-emerald-50 text-[#0F5132]">
                  <PiggyBank className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold text-slate-900 font-mono tabular-nums">
                {formatINR(kpiSummary.totalInvestmentsAndSavings)}
              </div>
              <div className="mt-1 text-[11px] font-semibold text-[#0F5132] font-mono tabular-nums">
                {formatINR(kpiSummary.totalChitDividend)} chit dividend earned
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <span className="text-xs font-semibold text-slate-600">
                  Monthly Debt Outflow
                </span>
                <span className="flex h-8 w-8 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <CalendarClock className="w-4 h-4" />
                </span>
              </div>
              <div className="mt-2.5 text-2xl font-extrabold text-slate-900 font-mono tabular-nums">
                {formatINR(kpiSummary.monthlyOutflow)}
                <span className="text-sm font-bold text-slate-500">/mo</span>
              </div>
              <div className="mt-1 text-[11px] text-slate-500 font-mono tabular-nums">
                {kpiSummary.monthlyOutflow > 0 && monthlyRentalNetSurplus > 0
                  ? `Covered ${(monthlyRentalNetSurplus / kpiSummary.monthlyOutflow).toFixed(
                      1
                    )}x by ${formatBillingMonthLabel(billingMonth)} net`
                  : `Net Rental Surplus: ${
                      monthlyRentalNetSurplus < 0 ? '-' : ''
                    }${formatINR(Math.abs(monthlyRentalNetSurplus))}`}
              </div>
            </div>
          </div>

          {/* DESKTOP MIDDLE ANALYTICS ROW */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left Card: Exposure by Owner & Fund Deployment */}
            <section className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs space-y-5">
              <div className="space-y-4">
                <div className="flex items-center justify-between gap-2">
                  <h3 className="text-sm font-extrabold text-slate-900">
                    Exposure by Owner &amp; Fund Deployment
                  </h3>
                  <span className="text-xs font-bold text-slate-700 font-mono tabular-nums">
                    Total: {formatINR(analyticsData.totalAllOwnersExposure)}
                  </span>
                </div>

                {/* Owner Bars */}
                <div className="space-y-3.5">
                  {/* Common */}
                  <div
                    className={`space-y-1.5 transition-opacity ${
                      ownerFilter !== 'ALL' && ownerFilter !== 'Common'
                        ? 'opacity-45'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 min-w-0">
                        <span className="rounded-md bg-sky-50 px-2 py-0.5 text-[11px] font-bold text-sky-800">
                          Common / Property Pool
                        </span>
                        <span className="text-[11px] text-slate-500 truncate">
                          Leases + Joint Debt
                        </span>
                      </div>
                      <span className="font-mono tabular-nums font-extrabold text-slate-900 shrink-0">
                        {formatINR(analyticsData.ownerTotals.Common)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0284C7] transition-all"
                        style={{
                          width: `${
                            analyticsData.totalAllOwnersExposure > 0
                              ? (analyticsData.ownerTotals.Common /
                                  analyticsData.totalAllOwnersExposure) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Mom */}
                  <div
                    className={`space-y-1.5 transition-opacity ${
                      ownerFilter !== 'ALL' && ownerFilter !== 'Mom' ? 'opacity-45' : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <div className="flex items-center gap-2 flex-wrap min-w-0">
                        <span className="rounded-md bg-amber-50 px-2 py-0.5 text-[11px] font-bold text-amber-800">
                          Mom&apos;s Exposure
                        </span>
                        {analyticsData.momHasActiveGoldLoan && (
                          <span className="inline-flex items-center gap-1 rounded-md bg-amber-100/90 px-2 py-0.5 text-[10px] font-extrabold text-amber-900">
                            <AlertTriangle className="w-3 h-3" />
                            <span>Priority: Release Gold First</span>
                          </span>
                        )}
                      </div>
                      <span className="font-mono tabular-nums font-extrabold text-slate-900 shrink-0">
                        {formatINR(analyticsData.ownerTotals.Mom)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#B45309] transition-all"
                        style={{
                          width: `${
                            analyticsData.totalAllOwnersExposure > 0
                              ? (analyticsData.ownerTotals.Mom /
                                  analyticsData.totalAllOwnersExposure) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>

                  {/* Karthik */}
                  <div
                    className={`space-y-1.5 transition-opacity ${
                      ownerFilter !== 'ALL' && ownerFilter !== 'Karthik'
                        ? 'opacity-45'
                        : ''
                    }`}
                  >
                    <div className="flex items-center justify-between gap-2 text-xs">
                      <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-bold text-[#0F5132]">
                        Karthik&apos;s Exposure
                      </span>
                      <span className="font-mono tabular-nums font-extrabold text-slate-900 shrink-0">
                        {formatINR(analyticsData.ownerTotals.Karthik)}
                      </span>
                    </div>
                    <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                      <div
                        className="h-full rounded-full bg-[#0F5132] transition-all"
                        style={{
                          width: `${
                            analyticsData.totalAllOwnersExposure > 0
                              ? (analyticsData.ownerTotals.Karthik /
                                  analyticsData.totalAllOwnersExposure) *
                                100
                              : 0
                          }%`,
                        }}
                      />
                    </div>
                  </div>
                </div>
              </div>

              {/* Where Funds Were Deployed */}
              <div className="pt-4 border-t border-slate-100 space-y-3">
                <div className="flex items-center justify-between gap-2">
                  <span className="text-xs font-extrabold text-slate-900">
                    Where Funds Were Deployed
                  </span>
                  <span className="text-[11px] text-slate-400">
                    Across active debt &amp; lease obligations
                  </span>
                </div>

                {analyticsData.totalDeployed > 0 ? (
                  <>
                    <div className="h-3 w-full rounded-full bg-slate-100 overflow-hidden flex gap-0.5">
                      {analyticsData.deploymentRows.map((seg) => (
                        <div
                          key={seg.category}
                          title={`${seg.category}: ${formatINR(seg.amount)}`}
                          style={{
                            width: `${(seg.amount / analyticsData.totalDeployed) * 100}%`,
                            backgroundColor: seg.barColor,
                          }}
                          className="h-full transition-all"
                        />
                      ))}
                    </div>
                    <div className="grid grid-cols-1 sm:grid-cols-2 gap-2">
                      {analyticsData.deploymentRows.map((seg) => (
                        <div
                          key={seg.category}
                          className="flex items-center justify-between gap-2 rounded-xl border border-slate-100 bg-slate-50/60 px-3 py-2 text-xs"
                        >
                          <span className="flex items-center gap-2 min-w-0">
                            <span
                              className={`h-2 w-2 rounded-full shrink-0 ${seg.dotColor}`}
                            />
                            <span className="text-slate-700 truncate font-medium">
                              {seg.category}
                            </span>
                          </span>
                          <span className="font-mono tabular-nums font-bold text-slate-900 shrink-0">
                            {formatINR(seg.amount)}
                          </span>
                        </div>
                      ))}
                    </div>
                  </>
                ) : (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 px-3 py-3 text-xs text-slate-500">
                    No active obligations under this filter yet.
                  </div>
                )}
              </div>
            </section>

            {/* Right Card: Renewals & Lease Settlement Watchlist */}
            <section className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs space-y-3">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Renewals &amp; Lease Settlement Watchlist
                </h3>
                <p className="text-xs text-slate-500 mt-0.5">
                  Upcoming lease refunds, gold loan renewals, and chit dues.
                </p>

                <div className="mt-4 space-y-2.5">
                  {watchlist.isEmpty ? (
                    <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/60 p-6 text-center space-y-2">
                      <ShieldCheck className="w-6 h-6 text-[#0F5132] mx-auto" />
                      <div className="text-xs font-semibold text-slate-700">
                        No upcoming renewals or expiring leases in queue.
                      </div>
                      {!isReadOnly && (
                        <div className="flex flex-wrap justify-center gap-2 pt-1">
                          <button
                            type="button"
                            onClick={openAddGoldLoanModal}
                            className="rounded-lg bg-[#0F5132] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#0B3D26] cursor-pointer"
                          >
                            + Add Gold Loan
                          </button>
                          <button
                            type="button"
                            onClick={openAddChitModal}
                            className="rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                          >
                            + Add Chit
                          </button>
                        </div>
                      )}
                    </div>
                  ) : (
                    <>
                      {watchlist.expiringLeases.map((lease) => {
                        const d = lease.daysLeft ?? 0;
                        const isExpired = d < 0;
                        return (
                          <div
                            key={lease.tenant.id}
                            className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    isExpired
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {isExpired
                                    ? `Expired ${Math.abs(d)}d ago`
                                    : `Expiring in ${d}d`}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900 truncate">
                                  {lease.tenant.full_name}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-1 truncate">
                                {lease.houseName} · {lease.unitLabel} (Lease)
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-xs font-extrabold font-mono tabular-nums text-slate-900">
                                {formatINR(lease.depositAmount)}
                              </span>
                              <button
                                type="button"
                                onClick={() => {
                                  setActiveTab('leases');
                                  if (!isReadOnly) openLeasePurposeModal(lease);
                                }}
                                className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                              >
                                Plan Settle
                              </button>
                            </div>
                          </div>
                        );
                      })}

                      {watchlist.upcomingLoans.map((loan) => {
                        const d = getDaysUntil(loan.renewal_date);
                        const isOverdue = d !== null && d < 0;
                        return (
                          <div
                            key={loan.id}
                            className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    isOverdue
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-amber-100 text-amber-800'
                                  }`}
                                >
                                  {d === null
                                    ? 'Renewal Due'
                                    : isOverdue
                                      ? `Overdue ${Math.abs(d)}d`
                                      : `Renewal in ${d}d`}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900 truncate">
                                  {loan.lender_name}
                                  {loan.account_number ? ` ${loan.account_number}` : ''}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-1 truncate">
                                {loan.owner} · {loan.gold_weight_grams}g Gold Loan
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-xs font-extrabold font-mono tabular-nums text-slate-900">
                                {formatINR(loan.principal_amount)}
                              </span>
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => openEditGoldLoanModal(loan)}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-100 cursor-pointer whitespace-nowrap"
                                >
                                  Renew
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}

                      {watchlist.upcomingChits.map((chit) => {
                        const d = getDaysUntil(chit.next_due_date);
                        const isOverdue = d !== null && d < 0;
                        return (
                          <div
                            key={chit.id}
                            className="rounded-xl border border-slate-200/80 bg-slate-50/50 p-3 flex items-center justify-between gap-2.5"
                          >
                            <div className="min-w-0">
                              <div className="flex items-center gap-1.5 flex-wrap">
                                <span
                                  className={`rounded-md px-1.5 py-0.5 text-[10px] font-bold ${
                                    isOverdue
                                      ? 'bg-rose-100 text-rose-800'
                                      : 'bg-rose-50 text-rose-700'
                                  }`}
                                >
                                  {d === null
                                    ? 'Due'
                                    : isOverdue
                                      ? `Overdue ${Math.abs(d)}d`
                                      : `Due in ${d}d`}
                                </span>
                                <span className="text-xs font-extrabold text-slate-900 truncate">
                                  {chit.chit_name}
                                  {chit.account_number ? ` ${chit.account_number}` : ''}
                                </span>
                              </div>
                              <div className="text-[11px] text-slate-500 mt-1 truncate">
                                {chit.owner} · Monthly Installment
                              </div>
                            </div>
                            <div className="flex items-center gap-2.5 shrink-0">
                              <span className="text-xs font-extrabold font-mono tabular-nums text-slate-900">
                                {formatINR(chit.monthly_installment)}
                              </span>
                              {!isReadOnly && (
                                <button
                                  type="button"
                                  onClick={() => openPayChitModal(chit)}
                                  className="rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] px-3 py-1.5 text-[11px] font-bold text-white cursor-pointer whitespace-nowrap"
                                >
                                  Pay
                                </button>
                              )}
                            </div>
                          </div>
                        );
                      })}
                    </>
                  )}
                </div>
              </div>
            </section>
          </div>

          {/* DESKTOP BOTTOM 4-TAB MANAGEMENT LEDGER */}
          <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-2xs">
            {/* Tabs + Active/Settled Toggle */}
            <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 pb-3">
              <div className="flex flex-wrap items-center gap-5">
                <button
                  type="button"
                  onClick={() => setActiveTab('loans')}
                  className={`pb-2 -mb-[13px] text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'loans'
                      ? 'border-[#0F5132] text-[#0F5132]'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  Gold Loans ({visibleGoldLoans.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('chits')}
                  className={`pb-2 -mb-[13px] text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'chits'
                      ? 'border-[#0F5132] text-[#0F5132]'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  Chit Funds ({visibleChitFunds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('leases')}
                  className={`pb-2 -mb-[13px] text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'leases'
                      ? 'border-[#0F5132] text-[#0F5132]'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  House Leases ({visibleLeases.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('capital')}
                  className={`pb-2 -mb-[13px] text-xs font-bold border-b-2 transition-colors cursor-pointer whitespace-nowrap ${
                    activeTab === 'capital'
                      ? 'border-[#0F5132] text-[#0F5132]'
                      : 'border-transparent text-slate-500 hover:text-slate-900'
                  }`}
                >
                  Family Capital ({visibleFamilyCapital.length})
                </button>
              </div>

              <div
                className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5"
                role="group"
                aria-label="Ledger Status Filter"
              >
                {(['Active', 'Settled'] as WealthStatus[]).map((st) => (
                  <button
                    key={st}
                    type="button"
                    onClick={() => setStatusFilter(st)}
                    className={`px-3 py-1 rounded-lg text-[11px] font-bold cursor-pointer transition-colors ${
                      statusFilter === st
                        ? 'bg-white text-slate-900 shadow-2xs'
                        : 'text-slate-500 hover:text-slate-900'
                    }`}
                  >
                    {st}
                  </button>
                ))}
              </div>
            </div>

            {/* Tab 1: Gold Loans Table */}
            {activeTab === 'loans' && (
              <>
                {visibleGoldLoans.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center space-y-2.5">
                    <Coins className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} gold loans under this filter.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddGoldLoanModal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D26] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Gold Loan</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[880px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 pr-3">Lender &amp; Account</th>
                          <th className="py-2.5 px-3">Owner</th>
                          <th className="py-2.5 px-3">Purpose &amp; Note</th>
                          <th className="py-2.5 px-3">Gold Weight</th>
                          <th className="py-2.5 px-3">Remaining / Initial Principal</th>
                          <th className="py-2.5 px-3">Monthly Interest</th>
                          <th className="py-2.5 px-3">Renewal Date</th>
                          <th className="py-2.5 pl-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleGoldLoans.map((loan) => {
                          const baseInit = Math.max(
                            loan.initial_principal || 0,
                            loan.principal_amount || 0,
                            1
                          );
                          const pctRemaining = Math.min(
                            100,
                            Math.round((loan.principal_amount / baseInit) * 100)
                          );
                          return (
                            <tr
                              key={loan.id}
                              className="hover:bg-slate-50/70 transition-colors align-middle"
                            >
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <div className="font-bold text-slate-900">
                                  {loan.lender_name}
                                </div>
                                <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                  {loan.account_number || 'No Acct #'}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${getOwnerChipClasses(
                                    loan.owner
                                  )}`}
                                >
                                  {loan.owner}
                                </span>
                              </td>
                              <td className="py-3.5 px-3 max-w-[230px]">
                                <div className="font-bold text-slate-900">
                                  {loan.purpose_category}
                                </div>
                                {loan.purpose_note && (
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {loan.purpose_note}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 font-mono tabular-nums font-bold text-slate-900 whitespace-nowrap">
                                {loan.gold_weight_grams}g
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <div className="font-mono tabular-nums">
                                  <span className="font-extrabold text-slate-900">
                                    {formatINR(loan.principal_amount)}
                                  </span>{' '}
                                  <span className="text-slate-400">
                                    / {formatINR(loan.initial_principal)}
                                  </span>
                                </div>
                                <div className="mt-1.5 h-1.5 w-28 rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-[#0F5132]"
                                    style={{ width: `${pctRemaining}%` }}
                                  />
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-extrabold text-slate-900">
                                  {formatINR(loan.monthly_interest)}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  @ {loan.interest_rate_pct}% p.a.
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-semibold text-amber-700">
                                  {formatDisplayDate(loan.renewal_date)}
                                </div>
                                {loan.last_interest_paid_date && (
                                  <div className="text-[10px] text-slate-400 mt-0.5">
                                    Int. paid {formatDisplayDate(loan.last_interest_paid_date)}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                {isReadOnly ? (
                                  <span className="text-[11px] text-slate-400">
                                    Read-Only
                                  </span>
                                ) : (
                                  <div className="inline-flex flex-col items-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openInterestModal(loan)}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 text-[11px] font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
                                    >
                                      Log Interest
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditGoldLoanModal(loan)}
                                      className="rounded-lg bg-emerald-50 px-2.5 py-1 text-[11px] font-bold text-[#0F5132] hover:bg-emerald-100 cursor-pointer"
                                    >
                                      Part-Pay / Edit
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 2: Chit Funds Table */}
            {activeTab === 'chits' && (
              <>
                {visibleChitFunds.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center space-y-2.5">
                    <Repeat className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} chit funds under this filter.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddChitModal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D26] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Chit Fund</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[900px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 pr-3">Chit Fund &amp; Organizer</th>
                          <th className="py-2.5 px-3">Owner &amp; Type</th>
                          <th className="py-2.5 px-3">Purpose &amp; Note</th>
                          <th className="py-2.5 px-3">Progress</th>
                          <th className="py-2.5 px-3">Paid / Dividend</th>
                          <th className="py-2.5 px-3">Installment</th>
                          <th className="py-2.5 px-3">Next Due</th>
                          <th className="py-2.5 pl-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleChitFunds.map((chit) => {
                          const pct = Math.min(
                            100,
                            Math.round(
                              (chit.paid_months / Math.max(1, chit.total_months)) * 100
                            )
                          );
                          return (
                            <tr
                              key={chit.id}
                              className="hover:bg-slate-50/70 transition-colors align-middle"
                            >
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <div className="font-bold text-slate-900">
                                  {chit.chit_name}
                                </div>
                                <div className="text-[11px] text-slate-400 mt-0.5">
                                  {chit.account_number ? `${chit.account_number} · ` : ''}
                                  {chit.organizer || `Value ${formatCompactINR(chit.total_value)}`}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap space-y-1">
                                <div>
                                  <span
                                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${getOwnerChipClasses(
                                      chit.owner
                                    )}`}
                                  >
                                    {chit.owner}
                                  </span>
                                </div>
                                <div>
                                  <span
                                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                      chit.is_prized
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-emerald-50 text-[#0F5132]'
                                    }`}
                                  >
                                    {chit.is_prized
                                      ? 'Prized (Liability)'
                                      : 'Unprized (Asset)'}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-3 max-w-[210px]">
                                <div className="font-bold text-slate-900">
                                  {chit.purpose_category}
                                </div>
                                {chit.purpose_note && (
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {chit.purpose_note}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <div className="font-mono tabular-nums font-bold text-slate-900">
                                  {chit.paid_months} / {chit.total_months} months
                                </div>
                                <div className="mt-1.5 h-1.5 w-28 rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className="h-full rounded-full bg-[#0F5132]"
                                    style={{ width: `${pct}%` }}
                                  />
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-extrabold text-slate-900">
                                  {formatINR(chit.total_paid)}
                                </div>
                                <div className="text-[11px] text-[#0F5132] font-semibold mt-0.5">
                                  +{formatINR(chit.dividend_earned)} div.
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-extrabold text-slate-900">
                                  {formatINR(chit.monthly_installment)}
                                </div>
                                <div className="text-[10px] text-slate-400">
                                  Pool {formatCompactINR(chit.total_value)}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums text-amber-700 font-semibold">
                                {formatDisplayDate(chit.next_due_date)}
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                {isReadOnly ? (
                                  <span className="text-[11px] text-slate-400">
                                    Read-Only
                                  </span>
                                ) : (
                                  <div className="inline-flex items-center justify-end gap-1.5">
                                    <button
                                      type="button"
                                      onClick={() => openPayChitModal(chit)}
                                      className="rounded-lg bg-[#0F5132] hover:bg-[#0B3D26] px-2.5 py-1.5 text-[11px] font-bold text-white cursor-pointer"
                                    >
                                      Pay Installment
                                    </button>
                                    <button
                                      type="button"
                                      onClick={() => openEditChitModal(chit)}
                                      className="rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-[11px] font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                                    >
                                      Edit
                                    </button>
                                  </div>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 3: House Leases (Synced Live from Tenants) */}
            {activeTab === 'leases' && (
              <>
                {visibleLeases.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center space-y-2">
                    <KeyRound className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} house lease tenants match this filter.
                    </div>
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 pr-3">Tenant &amp; Unit</th>
                          <th className="py-2.5 px-3">Owner</th>
                          <th className="py-2.5 px-3">Where Deposit Was Deployed</th>
                          <th className="py-2.5 px-3 text-right">Lease Deposit</th>
                          <th className="py-2.5 px-3">Lease End</th>
                          <th className="py-2.5 pl-3 text-right">Action</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleLeases.map((lease) => {
                          const d = lease.daysLeft;
                          return (
                            <tr
                              key={lease.tenant.id}
                              className="hover:bg-slate-50/70 transition-colors align-middle"
                            >
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <div className="font-bold text-slate-900">
                                  {lease.tenant.full_name}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5">
                                  {lease.houseName} · {lease.unitLabel}
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <span
                                  className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${getOwnerChipClasses(
                                    lease.owner
                                  )}`}
                                >
                                  {lease.owner}
                                </span>
                              </td>
                              <td className="py-3.5 px-3 max-w-[260px]">
                                <div className="font-bold text-slate-900">
                                  {lease.purpose_category}
                                </div>
                                {lease.purpose_note && (
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {lease.purpose_note}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 text-right font-mono tabular-nums font-extrabold text-slate-900 whitespace-nowrap">
                                {formatINR(lease.depositAmount)}
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums">
                                <div className="font-semibold text-slate-800">
                                  {formatDisplayDate(lease.tenant.lease_end_date)}
                                </div>
                                {d !== null && lease.status === 'Active' && (
                                  <div
                                    className={`text-[10px] font-bold mt-0.5 ${
                                      d < 0
                                        ? 'text-rose-600'
                                        : d <= 90
                                          ? 'text-amber-700'
                                          : 'text-slate-400'
                                    }`}
                                  >
                                    {d < 0
                                      ? `Expired ${Math.abs(d)}d ago`
                                      : `${d} days left`}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                {isReadOnly ? (
                                  <span className="text-[11px] text-slate-400">
                                    Read-Only
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openLeasePurposeModal(lease)}
                                    className="rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-[#0F5132] hover:bg-emerald-100 cursor-pointer"
                                  >
                                    Tag Purpose
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}

            {/* Tab 4: Family Capital */}
            {activeTab === 'capital' && (
              <>
                {visibleFamilyCapital.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/50 p-8 text-center space-y-2.5">
                    <HandCoins className="w-7 h-7 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} family capital or borrowing entries.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddCapitalModal}
                        className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B3D26] cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Capital / Borrowing</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="overflow-x-auto">
                    <table className="w-full min-w-[820px] text-left border-collapse text-xs">
                      <thead>
                        <tr className="border-b border-slate-200 text-[10px] font-bold uppercase tracking-wider text-slate-400">
                          <th className="py-2.5 pr-3">Person / Source</th>
                          <th className="py-2.5 px-3">Type &amp; Owner</th>
                          <th className="py-2.5 px-3">Purpose &amp; Note</th>
                          <th className="py-2.5 px-3">Remaining / Total</th>
                          <th className="py-2.5 px-3">Entry Date</th>
                          <th className="py-2.5 pl-3 text-right">Actions</th>
                        </tr>
                      </thead>
                      <tbody className="divide-y divide-slate-100">
                        {visibleFamilyCapital.map((cap) => {
                          const baseTotal = Math.max(
                            cap.total_amount || 0,
                            cap.remaining_amount || 0,
                            1
                          );
                          const pctRem = Math.min(
                            100,
                            Math.round((cap.remaining_amount / baseTotal) * 100)
                          );
                          const isBorrowing = cap.entry_type === 'Personal Borrowing';
                          return (
                            <tr
                              key={cap.id}
                              className="hover:bg-slate-50/70 transition-colors align-middle"
                            >
                              <td className="py-3.5 pr-3 whitespace-nowrap">
                                <div className="font-bold text-slate-900">
                                  {cap.person_or_source}
                                </div>
                                {cap.interest_rate_pct ? (
                                  <div className="text-[11px] font-mono text-slate-400 mt-0.5">
                                    {cap.interest_rate_pct}% p.a.
                                  </div>
                                ) : null}
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap space-y-1">
                                <div>
                                  <span
                                    className={`inline-flex items-center rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                      isBorrowing
                                        ? 'bg-rose-50 text-rose-700'
                                        : 'bg-emerald-50 text-[#0F5132]'
                                    }`}
                                  >
                                    {cap.entry_type}
                                  </span>
                                </div>
                                <div>
                                  <span
                                    className={`inline-flex items-center rounded-md border px-2 py-0.5 text-[11px] font-bold ${getOwnerChipClasses(
                                      cap.owner
                                    )}`}
                                  >
                                    {cap.owner}
                                  </span>
                                </div>
                              </td>
                              <td className="py-3.5 px-3 max-w-[230px]">
                                <div className="font-bold text-slate-900">
                                  {cap.purpose_category}
                                </div>
                                {cap.purpose_note && (
                                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                                    {cap.purpose_note}
                                  </div>
                                )}
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap">
                                <div className="font-mono tabular-nums">
                                  <span className="font-extrabold text-slate-900">
                                    {formatINR(cap.remaining_amount)}
                                  </span>{' '}
                                  <span className="text-slate-400">
                                    / {formatINR(cap.total_amount)}
                                  </span>
                                </div>
                                <div className="mt-1.5 h-1.5 w-28 rounded-full bg-slate-100 overflow-hidden">
                                  <div
                                    className={`h-full rounded-full ${
                                      isBorrowing ? 'bg-rose-500' : 'bg-[#0F5132]'
                                    }`}
                                    style={{ width: `${pctRem}%` }}
                                  />
                                </div>
                              </td>
                              <td className="py-3.5 px-3 whitespace-nowrap font-mono tabular-nums text-slate-600">
                                {formatDisplayDate(cap.entry_date)}
                              </td>
                              <td className="py-3.5 pl-3 text-right whitespace-nowrap">
                                {isReadOnly ? (
                                  <span className="text-[11px] text-slate-400">
                                    Read-Only
                                  </span>
                                ) : (
                                  <button
                                    type="button"
                                    onClick={() => openEditCapitalModal(cap)}
                                    className="rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-[#0F5132] hover:bg-emerald-100 cursor-pointer"
                                  >
                                    Update / Settle
                                  </button>
                                )}
                              </td>
                            </tr>
                          );
                        })}
                      </tbody>
                    </table>
                  </div>
                )}
              </>
            )}
          </section>
        </>
      ) : (
        /* MOBILE VIEW (Matching image_d6a8ba69.png) */
        <>
          <header className="bg-gradient-to-b from-[#0F5132] to-[#0B3D26] text-white px-4 pt-4 pb-6">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2.5 min-w-0">
                <button
                  type="button"
                  onClick={onBack}
                  className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25 cursor-pointer"
                  aria-label="Back to Master Dashboard"
                >
                  <ArrowLeft className="w-4 h-4" />
                </button>
                <div className="min-w-0">
                  <h1 className="text-base font-extrabold tracking-tight text-white truncate">
                    Capital &amp; Debt
                  </h1>
                  <div className="text-[11px] text-emerald-100/90 truncate">
                    {ownerSubLabel} · {purposeSubLabel}
                  </div>
                </div>
              </div>

              {!isReadOnly && (
                <button
                  type="button"
                  onClick={() => setShowAddPicker(true)}
                  className="inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#0F5132] shadow-xs hover:bg-emerald-50 cursor-pointer shrink-0 whitespace-nowrap min-h-[34px]"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add</span>
                </button>
              )}
            </div>

            {/* 2x2 White KPI Cards */}
            <div className="grid grid-cols-2 gap-2.5 mt-4">
              <div className="rounded-2xl bg-white p-3.5 text-slate-900 shadow-sm min-w-0">
                <div className="text-[11px] font-medium text-slate-500">
                  Total Debt
                </div>
                <div className="mt-1 text-xl font-extrabold font-mono tabular-nums text-slate-900 truncate">
                  {formatCompactINR(kpiSummary.totalDebt)}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                  {kpiSummary.goldLoanCount} loans · {kpiSummary.prizedChitCount} chit
                </div>
              </div>

              <div className="rounded-2xl bg-white p-3.5 text-slate-900 shadow-sm min-w-0">
                <div className="text-[11px] font-medium text-slate-500">
                  Lease Liability
                </div>
                <div className="mt-1 text-xl font-extrabold font-mono tabular-nums text-slate-900 truncate">
                  {formatCompactINR(kpiSummary.leaseLiability)}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                  {kpiSummary.leasedUnitCount} leased unit
                  {kpiSummary.leasedUnitCount === 1 ? '' : 's'}
                </div>
              </div>

              <div className="rounded-2xl bg-white p-3.5 text-slate-900 shadow-sm min-w-0">
                <div className="text-[11px] font-medium text-slate-500">
                  Chit Savings
                </div>
                <div className="mt-1 text-xl font-extrabold font-mono tabular-nums text-[#0F5132] truncate">
                  {formatCompactINR(kpiSummary.totalInvestmentsAndSavings)}
                </div>
                <div className="mt-0.5 text-[11px] text-[#0F5132] font-mono tabular-nums truncate">
                  {formatCompactINR(kpiSummary.totalChitDividend)} div.
                </div>
              </div>

              <div className="rounded-2xl bg-white p-3.5 text-slate-900 shadow-sm min-w-0">
                <div className="text-[11px] font-medium text-slate-500">
                  Monthly Outflow
                </div>
                <div className="mt-1 text-xl font-extrabold font-mono tabular-nums text-slate-900 truncate">
                  {formatCompactINR(kpiSummary.monthlyOutflow)}
                </div>
                <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                  Interest + Chits
                </div>
              </div>
            </div>
          </header>

          <div className="px-3.5 pt-4 space-y-4">
            {/* Owner Pills */}
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              {(['ALL', ...OWNERS] as OwnerFilter[]).map((owner) => (
                <button
                  key={owner}
                  type="button"
                  onClick={() => setOwnerFilter(owner)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer ${
                    ownerFilter === owner
                      ? 'bg-[#0F5132] text-white border-[#0F5132]'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {owner === 'ALL' ? 'All' : owner}
                </button>
              ))}
            </div>

            {/* Owner & Purpose Split Card */}
            <section className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3 shadow-2xs">
              <div className="flex items-center justify-between gap-2">
                <h2 className="text-xs font-extrabold text-slate-900">
                  Owner &amp; Purpose Split
                </h2>
                <span className="text-xs font-mono tabular-nums font-bold text-slate-600">
                  {formatCompactINR(analyticsData.totalAllOwnersExposure)} Total
                </span>
              </div>

              <div className="grid grid-cols-3 gap-2">
                <button
                  type="button"
                  onClick={() =>
                    setOwnerFilter(ownerFilter === 'Common' ? 'ALL' : 'Common')
                  }
                  className={`rounded-xl border p-2.5 text-left cursor-pointer ${
                    ownerFilter === 'Common'
                      ? 'border-sky-400 bg-sky-50/60'
                      : 'border-slate-100 bg-slate-50/70'
                  }`}
                >
                  <div className="text-[11px] text-slate-500 font-medium">Common</div>
                  <div className="mt-1 text-sm font-extrabold font-mono tabular-nums text-slate-900">
                    {formatCompactINR(analyticsData.ownerTotals.Common)}
                  </div>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setOwnerFilter(ownerFilter === 'Mom' ? 'ALL' : 'Mom')
                  }
                  className={`rounded-xl border p-2.5 text-left cursor-pointer ${
                    analyticsData.momHasActiveGoldLoan
                      ? 'border-amber-200 bg-amber-50/90'
                      : 'border-slate-100 bg-slate-50/70'
                  }`}
                >
                  <div className="text-[11px] text-amber-900 font-semibold">Mom</div>
                  <div className="mt-1 text-sm font-extrabold font-mono tabular-nums text-amber-900">
                    {formatCompactINR(analyticsData.ownerTotals.Mom)}
                  </div>
                  {analyticsData.momHasActiveGoldLoan && (
                    <div className="mt-0.5 text-[10px] font-bold text-amber-800 truncate">
                      Gold Priority
                    </div>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setOwnerFilter(ownerFilter === 'Karthik' ? 'ALL' : 'Karthik')
                  }
                  className={`rounded-xl border p-2.5 text-left cursor-pointer ${
                    ownerFilter === 'Karthik'
                      ? 'border-emerald-400 bg-emerald-50/60'
                      : 'border-slate-100 bg-slate-50/70'
                  }`}
                >
                  <div className="text-[11px] text-slate-500 font-medium">Karthik</div>
                  <div className="mt-1 text-sm font-extrabold font-mono tabular-nums text-slate-900">
                    {formatCompactINR(analyticsData.ownerTotals.Karthik)}
                  </div>
                </button>
              </div>

              {/* Purpose Quick Filter Chips */}
              <div className="flex items-center gap-1.5 overflow-x-auto pt-1 pb-0.5">
                {PURPOSE_CATEGORIES.slice(0, 4).map((cat) => {
                  const vis = getPurposeVisual(cat);
                  const active = purposeFilter === cat;
                  return (
                    <button
                      key={cat}
                      type="button"
                      onClick={() => setPurposeFilter(active ? 'ALL' : cat)}
                      className={`rounded-lg px-2.5 py-1 text-[10px] font-bold whitespace-nowrap shrink-0 cursor-pointer border transition-colors ${
                        active
                          ? 'border-[#0F5132] bg-[#0F5132] text-white'
                          : `${vis.chipClasses} border-transparent`
                      }`}
                    >
                      {vis.shortLabel}
                    </button>
                  );
                })}
                {purposeFilter !== 'ALL' && (
                  <button
                    type="button"
                    onClick={() => setPurposeFilter('ALL')}
                    className="rounded-lg bg-slate-200 px-2 py-1 text-[10px] font-bold text-slate-700 whitespace-nowrap shrink-0 cursor-pointer"
                  >
                    Clear
                  </button>
                )}
              </div>
            </section>

            {/* Mobile 4-Tab Bar + Active/Settled Toggle */}
            <div className="space-y-2.5">
              <div className="grid grid-cols-4 gap-1 rounded-2xl bg-slate-100 p-1">
                <button
                  type="button"
                  onClick={() => setActiveTab('loans')}
                  className={`rounded-xl py-2 px-1 text-[11px] font-bold truncate cursor-pointer ${
                    activeTab === 'loans'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Loans ({visibleGoldLoans.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('chits')}
                  className={`rounded-xl py-2 px-1 text-[11px] font-bold truncate cursor-pointer ${
                    activeTab === 'chits'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Chits ({visibleChitFunds.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('leases')}
                  className={`rounded-xl py-2 px-1 text-[11px] font-bold truncate cursor-pointer ${
                    activeTab === 'leases'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Leases ({visibleLeases.length})
                </button>
                <button
                  type="button"
                  onClick={() => setActiveTab('capital')}
                  className={`rounded-xl py-2 px-1 text-[11px] font-bold truncate cursor-pointer ${
                    activeTab === 'capital'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500'
                  }`}
                >
                  Capital ({visibleFamilyCapital.length})
                </button>
              </div>

              <div className="flex items-center justify-between px-0.5">
                <span className="text-[11px] font-semibold text-slate-500">
                  Showing {statusFilter.toLowerCase()} records
                </span>
                <div className="inline-flex rounded-lg border border-slate-200 bg-white p-0.5">
                  {(['Active', 'Settled'] as WealthStatus[]).map((st) => (
                    <button
                      key={st}
                      type="button"
                      onClick={() => setStatusFilter(st)}
                      className={`px-2.5 py-0.5 rounded-md text-[10px] font-bold cursor-pointer ${
                        statusFilter === st
                          ? 'bg-[#0F5132] text-white'
                          : 'text-slate-500'
                      }`}
                    >
                      {st}
                    </button>
                  ))}
                </div>
              </div>
            </div>

            {/* Mobile Card Lists */}
            {activeTab === 'loans' && (
              <div className="space-y-3">
                {visibleGoldLoans.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center space-y-2">
                    <Coins className="w-6 h-6 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} gold loans found.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddGoldLoanModal}
                        className="rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        + Add Gold Loan
                      </button>
                    )}
                  </div>
                ) : (
                  visibleGoldLoans.map((loan) => {
                    const pVis = getPurposeVisual(loan.purpose_category);
                    return (
                      <div
                        key={loan.id}
                        className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-slate-900">
                              {loan.lender_name}
                            </div>
                            <div className="text-[11px] font-mono text-slate-500 mt-0.5">
                              {loan.account_number || 'No Acct #'} ·{' '}
                              {loan.gold_weight_grams}g
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 flex-wrap justify-end shrink-0">
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getOwnerChipClasses(
                                loan.owner
                              )}`}
                            >
                              {loan.owner}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${pVis.chipClasses}`}
                            >
                              {loan.purpose_category}
                            </span>
                          </div>
                        </div>

                        <div className="flex items-end justify-between gap-2 pt-1">
                          <div>
                            <div className="text-[11px] text-slate-500">
                              Remaining Principal
                            </div>
                            <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                              {formatINR(loan.principal_amount)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[11px] text-slate-500">
                              Monthly Interest
                            </div>
                            <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                              {formatINR(loan.monthly_interest)}
                            </div>
                          </div>
                        </div>

                        {!isReadOnly && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => openInterestModal(loan)}
                              className="rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer"
                            >
                              Log Interest
                            </button>
                            <button
                              type="button"
                              onClick={() => openEditGoldLoanModal(loan)}
                              className="rounded-xl bg-emerald-50 py-2.5 text-xs font-bold text-[#0F5132] hover:bg-emerald-100 cursor-pointer"
                            >
                              Update / Part-Pay
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'chits' && (
              <div className="space-y-3">
                {visibleChitFunds.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center space-y-2">
                    <Repeat className="w-6 h-6 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} chit funds found.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddChitModal}
                        className="rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        + Add Chit
                      </button>
                    )}
                  </div>
                ) : (
                  visibleChitFunds.map((chit) => {
                    const pct = Math.min(
                      100,
                      Math.round(
                        (chit.paid_months / Math.max(1, chit.total_months)) * 100
                      )
                    );
                    return (
                      <div
                        key={chit.id}
                        className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3 shadow-2xs"
                      >
                        <div className="flex items-start justify-between gap-2">
                          <div className="min-w-0">
                            <div className="text-sm font-extrabold text-slate-900">
                              {chit.chit_name}
                            </div>
                            <div className="text-[11px] text-slate-500 mt-0.5">
                              {chit.organizer || 'Chit Fund'} · Due{' '}
                              {formatDisplayDate(chit.next_due_date)}
                            </div>
                          </div>
                          <div className="flex items-center gap-1.5 shrink-0">
                            <span
                              className={`rounded-md border px-2 py-0.5 text-[10px] font-bold ${getOwnerChipClasses(
                                chit.owner
                              )}`}
                            >
                              {chit.owner}
                            </span>
                            <span
                              className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                                chit.is_prized
                                  ? 'bg-rose-50 text-rose-700'
                                  : 'bg-emerald-50 text-[#0F5132]'
                              }`}
                            >
                              {chit.is_prized ? 'Prized' : 'Unprized'}
                            </span>
                          </div>
                        </div>

                        <div className="space-y-1">
                          <div className="flex items-center justify-between text-[11px]">
                            <span className="text-slate-500">
                              Progress: {chit.paid_months}/{chit.total_months} months
                            </span>
                            <span className="font-mono font-bold text-[#0F5132]">
                              +{formatINR(chit.dividend_earned)} div.
                            </span>
                          </div>
                          <div className="h-1.5 w-full rounded-full bg-slate-100 overflow-hidden">
                            <div
                              className="h-full rounded-full bg-[#0F5132]"
                              style={{ width: `${pct}%` }}
                            />
                          </div>
                        </div>

                        <div className="flex items-end justify-between gap-2">
                          <div>
                            <div className="text-[11px] text-slate-500">Total Paid</div>
                            <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                              {formatINR(chit.total_paid)}
                            </div>
                          </div>
                          <div className="text-right">
                            <div className="text-[11px] text-slate-500">
                              Installment
                            </div>
                            <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                              {formatINR(chit.monthly_installment)}
                            </div>
                          </div>
                        </div>

                        {!isReadOnly && (
                          <div className="grid grid-cols-2 gap-2 pt-1">
                            <button
                              type="button"
                              onClick={() => openEditChitModal(chit)}
                              className="rounded-xl border border-slate-200 bg-white py-2.5 text-xs font-bold text-slate-800 cursor-pointer"
                            >
                              Edit / Update
                            </button>
                            <button
                              type="button"
                              onClick={() => openPayChitModal(chit)}
                              className="rounded-xl bg-[#0F5132] py-2.5 text-xs font-bold text-white cursor-pointer"
                            >
                              Pay Installment
                            </button>
                          </div>
                        )}
                      </div>
                    );
                  })
                )}
              </div>
            )}

            {activeTab === 'leases' && (
              <div className="space-y-3">
                {visibleLeases.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center text-xs font-semibold text-slate-600">
                    No {statusFilter.toLowerCase()} lease units match this filter.
                  </div>
                ) : (
                  visibleLeases.map((lease) => (
                    <div
                      key={lease.tenant.id}
                      className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-2.5 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900">
                            {lease.tenant.full_name}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {lease.houseName} · {lease.unitLabel}
                          </div>
                        </div>
                        <span
                          className={`rounded-md border px-2 py-0.5 text-[10px] font-bold shrink-0 ${getOwnerChipClasses(
                            lease.owner
                          )}`}
                        >
                          {lease.owner}
                        </span>
                      </div>

                      <div className="flex items-end justify-between gap-2">
                        <div>
                          <div className="text-[11px] text-slate-500">
                            Lease Deposit Held
                          </div>
                          <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                            {formatINR(lease.depositAmount)}
                          </div>
                        </div>
                        <div className="text-right">
                          <div className="text-[11px] text-slate-500">Lease End</div>
                          <div className="text-xs font-bold font-mono text-slate-800">
                            {formatDisplayDate(lease.tenant.lease_end_date)}
                          </div>
                        </div>
                      </div>

                      <div className="flex items-center justify-between gap-2 pt-1 border-t border-slate-100">
                        <span className="text-[11px] font-semibold text-slate-600 truncate">
                          {lease.purpose_category}
                        </span>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => openLeasePurposeModal(lease)}
                            className="rounded-lg bg-emerald-50 px-3 py-1.5 text-[11px] font-bold text-[#0F5132] shrink-0 cursor-pointer"
                          >
                            Tag Purpose
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}

            {activeTab === 'capital' && (
              <div className="space-y-3">
                {visibleFamilyCapital.length === 0 ? (
                  <div className="rounded-2xl border border-dashed border-slate-200 bg-white p-6 text-center space-y-2">
                    <HandCoins className="w-6 h-6 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No {statusFilter.toLowerCase()} family capital entries.
                    </div>
                    {!isReadOnly && statusFilter === 'Active' && (
                      <button
                        type="button"
                        onClick={openAddCapitalModal}
                        className="rounded-xl bg-[#0F5132] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        + Add Capital
                      </button>
                    )}
                  </div>
                ) : (
                  visibleFamilyCapital.map((cap) => (
                    <div
                      key={cap.id}
                      className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-2.5 shadow-2xs"
                    >
                      <div className="flex items-start justify-between gap-2">
                        <div className="min-w-0">
                          <div className="text-sm font-extrabold text-slate-900">
                            {cap.person_or_source}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5">
                            {cap.purpose_category} · {formatDisplayDate(cap.entry_date)}
                          </div>
                        </div>
                        <span
                          className={`rounded-md px-2 py-0.5 text-[10px] font-bold shrink-0 ${
                            cap.entry_type === 'Personal Borrowing'
                              ? 'bg-rose-50 text-rose-700'
                              : 'bg-emerald-50 text-[#0F5132]'
                          }`}
                        >
                          {cap.entry_type}
                        </span>
                      </div>

                      <div className="flex items-end justify-between gap-2">
                        <div>
                          <div className="text-[11px] text-slate-500">
                            Remaining Balance
                          </div>
                          <div className="text-base font-extrabold font-mono tabular-nums text-slate-900">
                            {formatINR(cap.remaining_amount)}{' '}
                            <span className="text-xs font-normal text-slate-400">
                              / {formatINR(cap.total_amount)}
                            </span>
                          </div>
                        </div>
                        {!isReadOnly && (
                          <button
                            type="button"
                            onClick={() => openEditCapitalModal(cap)}
                            className="rounded-xl bg-emerald-50 px-3 py-2 text-xs font-bold text-[#0F5132] cursor-pointer"
                          >
                            Update / Settle
                          </button>
                        )}
                      </div>
                    </div>
                  ))
                )}
              </div>
            )}
          </div>
        </>
      )}

      {/* ===================================================================== */}
      {/* MODALS                                                                */}
      {/* ===================================================================== */}

      {/* Mobile Add Picker Modal */}
      {showAddPicker && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-end sm:items-center justify-center p-0 sm:p-4"
          onClick={() => setShowAddPicker(false)}
        >
          <div
            className="w-full max-w-md rounded-t-3xl sm:rounded-3xl bg-white p-5 space-y-3 shadow-2xl"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between">
              <h3 className="text-sm font-extrabold text-slate-900">
                Add Debt or Capital Entry
              </h3>
              <button
                type="button"
                onClick={() => setShowAddPicker(false)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>
            <div className="space-y-2">
              <button
                type="button"
                onClick={() => {
                  setShowAddPicker(false);
                  openAddGoldLoanModal();
                }}
                className="w-full flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-left hover:bg-emerald-50/50 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-amber-50 text-amber-700">
                    <Coins className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">
                      Add Gold Loan
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Track pledged gold weight, principal &amp; interest
                    </div>
                  </div>
                </div>
                <Plus className="w-4 h-4 text-[#0F5132]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAddPicker(false);
                  openAddChitModal();
                }}
                className="w-full flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-left hover:bg-emerald-50/50 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-emerald-50 text-[#0F5132]">
                    <Repeat className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">
                      Add Chit Fund
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Track monthly chit installments &amp; dividend
                    </div>
                  </div>
                </div>
                <Plus className="w-4 h-4 text-[#0F5132]" />
              </button>

              <button
                type="button"
                onClick={() => {
                  setShowAddPicker(false);
                  openAddCapitalModal();
                }}
                className="w-full flex items-center justify-between rounded-2xl border border-slate-200 bg-white p-3.5 text-left hover:bg-emerald-50/50 cursor-pointer"
              >
                <div className="flex items-center gap-3">
                  <span className="flex h-9 w-9 items-center justify-center rounded-xl bg-sky-50 text-sky-700">
                    <HandCoins className="w-4 h-4" />
                  </span>
                  <div>
                    <div className="text-xs font-extrabold text-slate-900">
                      Add Family Capital / Borrowing
                    </div>
                    <div className="text-[11px] text-slate-500">
                      Track family savings deployed or personal loans
                    </div>
                  </div>
                </div>
                <Plus className="w-4 h-4 text-[#0F5132]" />
              </button>
            </div>
          </div>
        </div>
      )}

      {/* Gold Loan Add / Part-Pay / Edit Modal */}
      {goldLoanModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setGoldLoanModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl bg-white p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900">
                {goldLoanModal.mode === 'add'
                  ? 'Add Gold Loan'
                  : 'Update / Part-Pay Gold Loan'}
              </h3>
              <button
                type="button"
                onClick={() => setGoldLoanModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveGoldLoanSubmit(e)} className="space-y-3.5">
              {goldLoanModal.mode === 'edit' && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0F5132]">
                      Quick Principal Part-Payment (₹)
                    </span>
                    <span className="font-mono text-slate-600">
                      Current: {formatINR(goldLoanModal.record.principal_amount)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={goldLoanModal.record.principal_amount}
                    value={goldLoanModal.partPayAmount}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        partPayAmount: e.target.value,
                      })
                    }
                    placeholder="Enter principal repaid today (e.g., 50000)"
                    className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-mono text-slate-900"
                  />
                  {Number(goldLoanModal.partPayAmount) > 0 && (
                    <div className="text-[11px] font-semibold text-[#0F5132]">
                      New Remaining Principal:{' '}
                      {formatINR(
                        Math.max(
                          0,
                          goldLoanModal.record.principal_amount -
                            (Number(goldLoanModal.partPayAmount) || 0)
                        )
                      )}{' '}
                      (auto-closes if ₹0)
                    </div>
                  )}
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Lender / Bank Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={goldLoanModal.record.lender_name}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          lender_name: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g., Muthoot Finance"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Loan / Account Number
                  </label>
                  <input
                    type="text"
                    value={goldLoanModal.record.account_number}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          account_number: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g., #GL-8841"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Owner
                  </label>
                  <select
                    value={goldLoanModal.record.owner}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          owner: e.target.value as WealthOwner,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {OWNERS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Where Funds Were Used
                  </label>
                  <select
                    value={goldLoanModal.record.purpose_category}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          purpose_category: e.target.value as FundPurposeCategory,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {PURPOSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Purpose Note
                </label>
                <input
                  type="text"
                  value={goldLoanModal.record.purpose_note}
                  onChange={(e) =>
                    setGoldLoanModal({
                      ...goldLoanModal,
                      record: {
                        ...goldLoanModal.record,
                        purpose_note: e.target.value,
                      },
                    })
                  }
                  placeholder="e.g., Settled Unit 102 Lease or S.R. 3rd Floor Slab"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Gold Weight (g)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    value={goldLoanModal.record.gold_weight_grams || ''}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          gold_weight_grams: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Initial Principal (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={goldLoanModal.record.initial_principal || ''}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      const prevRec = goldLoanModal.record;
                      const nextPrincipal =
                        goldLoanModal.mode === 'add' ? val : prevRec.principal_amount;
                      const autoMonthly = Math.round(
                        (nextPrincipal * ((prevRec.interest_rate_pct || 0) / 100)) / 12
                      );
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...prevRec,
                          initial_principal: val,
                          principal_amount: nextPrincipal,
                          monthly_interest:
                            goldLoanModal.mode === 'add'
                              ? autoMonthly
                              : prevRec.monthly_interest,
                        },
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Remaining (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={goldLoanModal.record.principal_amount || ''}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      const rate = goldLoanModal.record.interest_rate_pct || 0;
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          principal_amount: val,
                          monthly_interest: Math.round((val * (rate / 100)) / 12),
                        },
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Interest (% p.a.)
                  </label>
                  <input
                    type="number"
                    step="0.1"
                    min={0}
                    value={goldLoanModal.record.interest_rate_pct || ''}
                    onChange={(e) => {
                      const rate = Number(e.target.value) || 0;
                      const principal = goldLoanModal.record.principal_amount || 0;
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          interest_rate_pct: rate,
                          monthly_interest: Math.round((principal * (rate / 100)) / 12),
                        },
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Monthly Interest (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={goldLoanModal.record.monthly_interest || ''}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          monthly_interest: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Renewal Date
                  </label>
                  <input
                    type="date"
                    value={goldLoanModal.record.renewal_date}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          renewal_date: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {goldLoanModal.mode === 'edit' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Loan Status
                  </label>
                  <select
                    value={goldLoanModal.record.status}
                    onChange={(e) =>
                      setGoldLoanModal({
                        ...goldLoanModal,
                        record: {
                          ...goldLoanModal.record,
                          status: e.target.value as WealthStatus,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="Active">Active</option>
                    <option value="Settled">Closed &amp; Settled (Gold Released)</option>
                  </select>
                </div>
              )}

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                {goldLoanModal.mode === 'edit' ? (
                  confirmDeleteLoanId === goldLoanModal.record.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          void handleConfirmDeleteGoldLoan(goldLoanModal.record.id)
                        }
                        className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteLoanId(null)}
                        className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteLoanId(goldLoanModal.record.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setGoldLoanModal(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 hover:bg-slate-50 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {isSubmitting ? 'Saving...' : 'Save Gold Loan'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Log Gold Loan Interest Modal */}
      {interestModalLoan && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setInterestModalLoan(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Log Gold Loan Interest
                </h3>
                <p className="text-xs text-slate-500">
                  {interestModalLoan.lender_name}{' '}
                  {interestModalLoan.account_number
                    ? `(${interestModalLoan.account_number})`
                    : ''}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setInterestModalLoan(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleLogInterestSubmit(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Interest Paid (₹)
                  </label>
                  <input
                    type="number"
                    min={1}
                    required
                    value={interestPayAmount}
                    onChange={(e) => setInterestPayAmount(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Payment Date
                  </label>
                  <input
                    type="date"
                    required
                    value={interestPayDate}
                    onChange={(e) => setInterestPayDate(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Next Renewal Date
                </label>
                <input
                  type="date"
                  value={interestNewRenewalDate}
                  onChange={(e) => setInterestNewRenewalDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>

              {onAddExpense && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3 space-y-2">
                  <label className="flex items-center gap-2 text-xs font-bold text-[#0F5132] cursor-pointer">
                    <input
                      type="checkbox"
                      checked={recordInterestAsExpense}
                      onChange={(e) => setRecordInterestAsExpense(e.target.checked)}
                      className="rounded border-emerald-400 text-[#0F5132]"
                    />
                    <span>Record in Expenses &amp; P&amp;L ledger</span>
                  </label>

                  {recordInterestAsExpense && (
                    <div>
                      <label className="block text-[10px] font-semibold text-slate-600 mb-1">
                        Allocate P&amp;L Expense To
                      </label>
                      <select
                        value={interestExpenseHouseId}
                        onChange={(e) => setInterestExpenseHouseId(e.target.value)}
                        className="w-full rounded-xl border border-emerald-200 bg-white px-2.5 py-1.5 text-xs"
                      >
                        <option value="OTHER">General / Other</option>
                        {properties.map((p) => (
                          <option key={p.property_id} value={p.property_id}>
                            {p.property_name}
                          </option>
                        ))}
                      </select>
                    </div>
                  )}
                </div>
              )}

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setInterestModalLoan(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Saving...' : 'Confirm Interest Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Chit Fund Add / Edit Modal */}
      {chitModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setChitModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl bg-white p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900">
                {chitModal.mode === 'add' ? 'Add Chit Fund' : 'Edit Chit Fund'}
              </h3>
              <button
                type="button"
                onClick={() => setChitModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveChitSubmit(e)} className="space-y-3.5">
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Chit Name *
                  </label>
                  <input
                    type="text"
                    required
                    value={chitModal.record.chit_name}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: { ...chitModal.record, chit_name: e.target.value },
                      })
                    }
                    placeholder="e.g., Shriram Chits 5L"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Chit / Group #
                  </label>
                  <input
                    type="text"
                    value={chitModal.record.account_number}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          account_number: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g., #CH-104"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Organizer
                  </label>
                  <input
                    type="text"
                    value={chitModal.record.organizer}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: { ...chitModal.record, organizer: e.target.value },
                      })
                    }
                    placeholder="e.g., Shriram / Family"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Owner
                  </label>
                  <select
                    value={chitModal.record.owner}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          owner: e.target.value as WealthOwner,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {OWNERS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Chit Status
                  </label>
                  <select
                    value={chitModal.record.is_prized ? 'prized' : 'unprized'}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          is_prized: e.target.value === 'prized',
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="unprized">Unprized (Savings Asset)</option>
                    <option value="prized">Prized / Lifted (Liability)</option>
                  </select>
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Purpose Category
                  </label>
                  <select
                    value={chitModal.record.purpose_category}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          purpose_category: e.target.value as FundPurposeCategory,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {PURPOSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Purpose Note
                  </label>
                  <input
                    type="text"
                    value={chitModal.record.purpose_note}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: { ...chitModal.record, purpose_note: e.target.value },
                      })
                    }
                    placeholder="Where lifted amount was used or goal"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Total Chit Value (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitModal.record.total_value || ''}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          total_value: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Monthly Installment (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitModal.record.monthly_installment || ''}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          monthly_installment: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Next Due Date
                  </label>
                  <input
                    type="date"
                    value={chitModal.record.next_due_date}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          next_due_date: e.target.value,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div className="grid grid-cols-4 gap-2.5">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Total Mos.
                  </label>
                  <input
                    type="number"
                    min={1}
                    value={chitModal.record.total_months || ''}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          total_months: Math.max(1, Number(e.target.value) || 1),
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Paid Mos.
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitModal.record.paid_months}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          paid_months: Math.max(0, Number(e.target.value) || 0),
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Paid (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitModal.record.total_paid || ''}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          total_paid: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Dividend (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitModal.record.dividend_earned || ''}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          dividend_earned: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {chitModal.mode === 'edit' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Ledger Status
                  </label>
                  <select
                    value={chitModal.record.status}
                    onChange={(e) =>
                      setChitModal({
                        ...chitModal,
                        record: {
                          ...chitModal.record,
                          status: e.target.value as WealthStatus,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="Active">Active</option>
                    <option value="Settled">Closed &amp; Settled</option>
                  </select>
                </div>
              )}

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                {chitModal.mode === 'edit' ? (
                  confirmDeleteChitId === chitModal.record.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          void handleConfirmDeleteChit(chitModal.record.id)
                        }
                        className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteChitId(null)}
                        className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteChitId(chitModal.record.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setChitModal(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {isSubmitting ? 'Saving...' : 'Save Chit Fund'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Pay Chit Installment Modal */}
      {payChitTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setPayChitTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Pay Chit Installment
                </h3>
                <p className="text-xs text-slate-500">
                  {payChitTarget.chit_name} · Month{' '}
                  {Math.min(payChitTarget.total_months, payChitTarget.paid_months + 1)} of{' '}
                  {payChitTarget.total_months}
                </p>
              </div>
              <button
                type="button"
                onClick={() => setPayChitTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handlePayChitSubmit(e)} className="space-y-3.5">
              <div className="grid grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Cash Paid (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={chitPayCash}
                    onChange={(e) => setChitPayCash(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono font-bold"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Dividend Earned (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={chitPayDividend}
                    onChange={(e) => setChitPayDividend(e.target.value)}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Payment Date
                </label>
                <input
                  type="date"
                  value={chitPayDate}
                  onChange={(e) => setChitPayDate(e.target.value)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                />
              </div>

              <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                <input
                  type="checkbox"
                  checked={chitAdvanceDueDate}
                  onChange={(e) => setChitAdvanceDueDate(e.target.checked)}
                />
                <span>Advance next due date (+1 month)</span>
              </label>

              {onAddExpense && (
                <label className="flex items-center gap-2 text-xs font-semibold text-slate-700 cursor-pointer">
                  <input
                    type="checkbox"
                    checked={recordChitAsExpense}
                    onChange={(e) => setRecordChitAsExpense(e.target.checked)}
                  />
                  <span>Also record outflow in Expenses &amp; P&amp;L</span>
                </label>
              )}

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setPayChitTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Recording...' : 'Record Payment'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Family Capital Add / Update / Settle Modal */}
      {capitalModal && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setCapitalModal(null)}
        >
          <div
            className="w-full max-w-lg rounded-3xl bg-white p-5 sm:p-6 shadow-2xl max-h-[90vh] overflow-y-auto space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <h3 className="text-base font-extrabold text-slate-900">
                {capitalModal.mode === 'add'
                  ? 'Add Family Capital / Borrowing'
                  : 'Update / Settle Capital Entry'}
              </h3>
              <button
                type="button"
                onClick={() => setCapitalModal(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form onSubmit={(e) => void handleSaveCapitalSubmit(e)} className="space-y-3.5">
              {capitalModal.mode === 'edit' && (
                <div className="rounded-2xl border border-emerald-200 bg-emerald-50/60 p-3.5 space-y-2">
                  <div className="flex items-center justify-between text-xs">
                    <span className="font-bold text-[#0F5132]">
                      Partial Repayment / Settlement (₹)
                    </span>
                    <span className="font-mono text-slate-600">
                      Remaining: {formatINR(capitalModal.record.remaining_amount)}
                    </span>
                  </div>
                  <input
                    type="number"
                    min={0}
                    max={capitalModal.record.remaining_amount}
                    value={capitalModal.repayAmount}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        repayAmount: e.target.value,
                      })
                    }
                    placeholder="Enter repaid / settled amount today"
                    className="w-full rounded-xl border border-emerald-200 bg-white px-3 py-2 text-xs font-mono"
                  />
                </div>
              )}

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Entry Type
                  </label>
                  <select
                    value={capitalModal.record.entry_type}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          entry_type: e.target.value as FamilyCapitalEntryType,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="Capital Put In">Capital Put In (Savings / FD)</option>
                    <option value="Personal Borrowing">
                      Personal Borrowing (Liability)
                    </option>
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Person / Source *
                  </label>
                  <input
                    type="text"
                    required
                    value={capitalModal.record.person_or_source}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          person_or_source: e.target.value,
                        },
                      })
                    }
                    placeholder="e.g., Uncle Ramesh / Family FD"
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                  />
                </div>
              </div>

              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Owner
                  </label>
                  <select
                    value={capitalModal.record.owner}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          owner: e.target.value as WealthOwner,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {OWNERS.map((o) => (
                      <option key={o} value={o}>
                        {o}
                      </option>
                    ))}
                  </select>
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Purpose Category
                  </label>
                  <select
                    value={capitalModal.record.purpose_category}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          purpose_category: e.target.value as FundPurposeCategory,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    {PURPOSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Purpose Note
                </label>
                <input
                  type="text"
                  value={capitalModal.record.purpose_note}
                  onChange={(e) =>
                    setCapitalModal({
                      ...capitalModal,
                      record: { ...capitalModal.record, purpose_note: e.target.value },
                    })
                  }
                  placeholder="How these funds were used or saved"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              <div className="grid grid-cols-3 gap-3">
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Total Amount (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    required
                    value={capitalModal.record.total_amount || ''}
                    onChange={(e) => {
                      const val = Number(e.target.value) || 0;
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          total_amount: val,
                          remaining_amount:
                            capitalModal.mode === 'add'
                              ? val
                              : capitalModal.record.remaining_amount,
                        },
                      });
                    }}
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Remaining (₹)
                  </label>
                  <input
                    type="number"
                    min={0}
                    value={capitalModal.record.remaining_amount || ''}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          remaining_amount: Number(e.target.value) || 0,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Entry Date
                  </label>
                  <input
                    type="date"
                    value={capitalModal.record.entry_date}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: { ...capitalModal.record, entry_date: e.target.value },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-mono"
                  />
                </div>
              </div>

              {capitalModal.mode === 'edit' && (
                <div>
                  <label className="block text-[11px] font-bold text-slate-600 mb-1">
                    Status
                  </label>
                  <select
                    value={capitalModal.record.status}
                    onChange={(e) =>
                      setCapitalModal({
                        ...capitalModal,
                        record: {
                          ...capitalModal.record,
                          status: e.target.value as WealthStatus,
                        },
                      })
                    }
                    className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                  >
                    <option value="Active">Active</option>
                    <option value="Settled">Closed &amp; Settled</option>
                  </select>
                </div>
              )}

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex flex-wrap items-center justify-between gap-2 pt-2 border-t border-slate-100">
                {capitalModal.mode === 'edit' ? (
                  confirmDeleteCapId === capitalModal.record.id ? (
                    <div className="inline-flex items-center gap-1.5">
                      <button
                        type="button"
                        disabled={isSubmitting}
                        onClick={() =>
                          void handleConfirmDeleteCapital(capitalModal.record.id)
                        }
                        className="rounded-xl bg-rose-600 px-3 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        Confirm Delete
                      </button>
                      <button
                        type="button"
                        onClick={() => setConfirmDeleteCapId(null)}
                        className="rounded-xl border border-slate-200 px-2.5 py-2 text-xs font-semibold text-slate-600 cursor-pointer"
                      >
                        Cancel
                      </button>
                    </div>
                  ) : (
                    <button
                      type="button"
                      onClick={() => setConfirmDeleteCapId(capitalModal.record.id)}
                      className="inline-flex items-center gap-1 rounded-xl border border-rose-200 px-3 py-2 text-xs font-bold text-rose-600 hover:bg-rose-50 cursor-pointer"
                    >
                      <Trash2 className="w-3.5 h-3.5" />
                      <span>Delete</span>
                    </button>
                  )
                ) : (
                  <span />
                )}

                <div className="flex items-center gap-2">
                  <button
                    type="button"
                    onClick={() => setCapitalModal(null)}
                    className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                  >
                    Cancel
                  </button>
                  <button
                    type="submit"
                    disabled={isSubmitting}
                    className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                  >
                    {isSubmitting ? 'Saving...' : 'Save Entry'}
                  </button>
                </div>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Tag House Lease Purpose Modal */}
      {leaseModalTarget && (
        <div
          className="fixed inset-0 z-50 bg-black/50 backdrop-blur-xs flex items-center justify-center p-4"
          onClick={() => setLeaseModalTarget(null)}
        >
          <div
            className="w-full max-w-md rounded-3xl bg-white p-5 sm:p-6 shadow-2xl space-y-4"
            onClick={(e) => e.stopPropagation()}
          >
            <div className="flex items-center justify-between gap-2">
              <div>
                <h3 className="text-base font-extrabold text-slate-900">
                  Tag Lease Deposit Allocation
                </h3>
                <p className="text-xs text-slate-500">
                  {leaseModalTarget.tenant.full_name} · {leaseModalTarget.houseName} (
                  {formatINR(leaseModalTarget.depositAmount)})
                </p>
              </div>
              <button
                type="button"
                onClick={() => setLeaseModalTarget(null)}
                className="p-1.5 rounded-lg text-slate-400 hover:bg-slate-100 cursor-pointer"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <form
              onSubmit={(e) => void handleSaveLeaseAllocationSubmit(e)}
              className="space-y-3.5"
            >
              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Responsible Owner / Pool
                </label>
                <select
                  value={leaseEditOwner}
                  onChange={(e) => setLeaseEditOwner(e.target.value as WealthOwner)}
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                >
                  {OWNERS.map((o) => (
                    <option key={o} value={o}>
                      {o}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Where Lease Deposit Was Deployed
                </label>
                <select
                  value={leaseEditPurpose}
                  onChange={(e) =>
                    setLeaseEditPurpose(e.target.value as FundPurposeCategory)
                  }
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs font-semibold"
                >
                  {PURPOSE_CATEGORIES.map((cat) => (
                    <option key={cat} value={cat}>
                      {cat}
                    </option>
                  ))}
                </select>
              </div>

              <div>
                <label className="block text-[11px] font-bold text-slate-600 mb-1">
                  Deployment / Settlement Note
                </label>
                <input
                  type="text"
                  value={leaseEditNote}
                  onChange={(e) => setLeaseEditNote(e.target.value)}
                  placeholder="e.g., Used for 3rd Floor slab or plan gold release to refund"
                  className="w-full rounded-xl border border-slate-200 px-3 py-2 text-xs"
                />
              </div>

              {modalError && (
                <div className="rounded-xl bg-rose-50 px-3 py-2 text-xs font-semibold text-rose-700">
                  {modalError}
                </div>
              )}

              <div className="flex items-center justify-end gap-2 pt-2">
                <button
                  type="button"
                  onClick={() => setLeaseModalTarget(null)}
                  className="rounded-xl border border-slate-200 px-4 py-2 text-xs font-bold text-slate-700 cursor-pointer"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSubmitting}
                  className="rounded-xl bg-[#0F5132] hover:bg-[#0B3D26] px-4 py-2 text-xs font-bold text-white cursor-pointer disabled:opacity-60"
                >
                  {isSubmitting ? 'Saving...' : 'Save Allocation'}
                </button>
              </div>
            </form>
          </div>
        </div>
      )}
    </div>
  );
};
