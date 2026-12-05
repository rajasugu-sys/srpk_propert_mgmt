import React, { useMemo, useState } from 'react';
import {
  ArrowLeft,
  Check,
  Copy,
  FileDown,
  IndianRupee,
  Landmark,
  LayoutGrid,
  MessageSquare,
  Paintbrush,
  Pencil,
  Plus,
  Receipt,
  Search,
  Share2,
  ShieldCheck,
  Table2,
  Trash2,
  TrendingDown,
  TrendingUp,
  Wallet,
  Wrench,
  X,
  Zap,
} from 'lucide-react';
import { useLayoutMode } from '../context/LayoutModeContext';
import {
  ExpenseCategory,
  ExpenseRecord,
  InvoiceRecord,
  PropertyHouse,
} from '../types/estate';
import {
  formatBillingMonthLabel,
  formatCompactINR,
  formatINR,
  formatWhatsAppPnLReport,
  getInvoiceBreakdown,
  getRecentBillingMonthOptions,
  normalizeWhatsAppDigits,
} from '../utils/billingEngine';
import { exportExpensesSummaryPdf } from '../utils/expensePdfExport';
import { safeUiText } from '../utils/errorFormat';

const EXPENSES_VIEW_MODE_KEY = 'srpk_expenses_view_mode_v1';
type ExpenseViewMode = 'card' | 'table';
type MobilePnlTab = 'by_house' | 'income_split' | 'ledger';

interface ExpensesViewProps {
  properties: PropertyHouse[];
  invoices: InvoiceRecord[];
  expenses: ExpenseRecord[];
  billingMonth: string;
  ownerWhatsappPhone: string;
  onBack: () => void;
  onChangeBillingMonth: (month: string) => void;
  onOpenAddExpenses: () => void;
  onUpdateExpense: (expense: ExpenseRecord) => Promise<boolean> | boolean | void;
  onDeleteExpense: (expenseId: string) => Promise<boolean> | boolean | void;
  isReadOnly?: boolean;
  senderSignature?: string;
}

const EXPENSE_CATEGORIES: ExpenseCategory[] = [
  'Plumbing / Repairs',
  'Painting & Maintenance',
  'Property Tax & Municipal',
  'Common Area EB / Water',
  'Cleaning & Security',
  'Other',
];

function getCategoryVisual(category: ExpenseCategory): {
  icon: React.ComponentType<{ className?: string }>;
  badgeClass: string;
} {
  switch (category) {
    case 'Plumbing / Repairs':
      return { icon: Wrench, badgeClass: 'bg-sky-50 text-sky-700' };
    case 'Painting & Maintenance':
      return { icon: Paintbrush, badgeClass: 'bg-amber-50 text-amber-700' };
    case 'Property Tax & Municipal':
      return { icon: Landmark, badgeClass: 'bg-purple-50 text-purple-700' };
    case 'Common Area EB / Water':
      return { icon: Zap, badgeClass: 'bg-yellow-50 text-amber-700' };
    case 'Cleaning & Security':
      return { icon: ShieldCheck, badgeClass: 'bg-emerald-50 text-[#15803D]' };
    case 'Other':
    default:
      return { icon: Receipt, badgeClass: 'bg-gray-100 text-gray-700' };
  }
}

function getHousePillClasses(houseId: string, index: number): string {
  if (houseId === 'OTHER') return 'bg-amber-50 text-amber-800 border-amber-200';
  const palettes = [
    'bg-emerald-50 text-[#15803D] border-emerald-200',
    'bg-sky-50 text-sky-800 border-sky-200',
    'bg-indigo-50 text-indigo-800 border-indigo-200',
    'bg-teal-50 text-teal-800 border-teal-200',
  ];
  return palettes[index % palettes.length];
}

function formatPropertyListSentence(properties: PropertyHouse[]): string {
  const names = properties.map((p) => p.property_name.trim()).filter(Boolean);
  if (names.length === 0) return 'your portfolio';
  if (names.length === 1) return names[0];
  if (names.length === 2) return `${names[0]} and ${names[1]}`;
  return `${names.slice(0, -1).join(', ')}, and ${names[names.length - 1]}`;
}

function getShortHouseLabel(name: string): string {
  const cleaned = name
    .replace(/\bResidency\b/gi, '')
    .replace(/\bBlr\b/gi, '')
    .trim();
  return cleaned || name;
}

export const ExpensesView: React.FC<ExpensesViewProps> = ({
  properties,
  invoices,
  expenses,
  billingMonth,
  ownerWhatsappPhone,
  onBack,
  onChangeBillingMonth,
  onOpenAddExpenses,
  onUpdateExpense,
  onDeleteExpense,
  isReadOnly = false,
  senderSignature = 'SRKP Rental Management',
}) => {
  const { isDesktopLayout } = useLayoutMode();
  const [houseFilter, setHouseFilter] = useState<string>('ALL');
  const [searchQuery, setSearchQuery] = useState<string>('');
  const [mobileTab, setMobileTab] = useState<MobilePnlTab>('by_house');
  const [viewMode, setViewMode] = useState<ExpenseViewMode>(() => {
    try {
      const saved = localStorage.getItem(EXPENSES_VIEW_MODE_KEY);
      if (saved === 'table' || saved === 'card') return saved;
      return isDesktopLayout ? 'table' : 'card';
    } catch {
      return isDesktopLayout ? 'table' : 'card';
    }
  });

  const handleChangeViewMode = (mode: ExpenseViewMode) => {
    setViewMode(mode);
    try {
      localStorage.setItem(EXPENSES_VIEW_MODE_KEY, mode);
    } catch {
      // Ignore storage write issues
    }
  };

  const [confirmDeleteId, setConfirmDeleteId] = useState<string | null>(null);
  const [deletingId, setDeletingId] = useState<string | null>(null);
  const [showShareModal, setShowShareModal] = useState<boolean>(false);
  const [copiedReport, setCopiedReport] = useState<boolean>(false);

  // Edit expense modal state
  const [editingExpense, setEditingExpense] = useState<ExpenseRecord | null>(null);
  const [editHouseId, setEditHouseId] = useState<string>('OTHER');
  const [editDate, setEditDate] = useState<string>('');
  const [editCategory, setEditCategory] =
    useState<ExpenseCategory>('Plumbing / Repairs');
  const [editDescription, setEditDescription] = useState<string>('');
  const [editAmount, setEditAmount] = useState<string>('');
  const [isSavingEdit, setIsSavingEdit] = useState<boolean>(false);
  const [editError, setEditError] = useState<string | null>(null);

  const monthOptions = useMemo(() => {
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

  const monthInvoices = useMemo(
    () => invoices.filter((inv) => inv.billing_month === billingMonth),
    [invoices, billingMonth]
  );

  const monthExpenses = useMemo(
    () =>
      expenses
        .filter((exp) => exp.month === billingMonth)
        .sort((a, b) => b.date.localeCompare(a.date)),
    [expenses, billingMonth]
  );

  // Summary KPIs & Income Composition dynamically scoped to selected houseFilter
  const scopedSummary = useMemo(() => {
    const filteredInv =
      houseFilter === 'ALL'
        ? monthInvoices
        : houseFilter === 'OTHER'
          ? []
          : monthInvoices.filter((inv) => inv.property_id === houseFilter);

    let totalIncome = 0;
    let totalCollected = 0;
    let totalPending = 0;
    let pendingInvoiceCount = 0;
    let baseRentTotal = 0;
    let waterAndMaintTotal = 0;

    filteredInv.forEach((inv) => {
      const b = getInvoiceBreakdown(inv);
      const effectivePaid = Math.min(b.totalAmount, b.paidAmount);
      const pending = Math.max(0, b.totalAmount - effectivePaid);
      totalIncome += b.totalAmount;
      totalCollected += effectivePaid;
      totalPending += pending;
      if (pending > 0) pendingInvoiceCount += 1;
      baseRentTotal += b.rent;
      waterAndMaintTotal +=
        b.water + b.cleaning + b.motor + b.others + b.lastMonthBalance;
    });

    const filteredExp =
      houseFilter === 'ALL'
        ? monthExpenses
        : monthExpenses.filter((exp) => exp.house_id === houseFilter);

    const totalExpense = filteredExp.reduce((sum, exp) => sum + (exp.amount || 0), 0);
    const netBalance = totalIncome - totalExpense;
    const marginPct =
      totalIncome > 0
        ? Math.round((netBalance / totalIncome) * 100)
        : totalExpense > 0
          ? -100
          : 0;

    const rentPctValue =
      totalIncome > 0 ? (baseRentTotal / totalIncome) * 100 : 0;
    const otherPctValue =
      totalIncome > 0 ? (waterAndMaintTotal / totalIncome) * 100 : 0;

    return {
      totalIncome,
      totalCollected,
      totalPending,
      pendingInvoiceCount,
      baseRentTotal,
      waterAndMaintTotal,
      rentPctValue,
      otherPctValue,
      totalExpense,
      netBalance,
      marginPct,
      expenseCount: filteredExp.length,
    };
  }, [monthInvoices, monthExpenses, houseFilter]);

  // House-wise P&L breakdown across all houses + General / Other for selected month
  const housePnlTable = useMemo(() => {
    const rows = properties
      .map((p) => {
        const propInvoices = monthInvoices.filter(
          (inv) => inv.property_id === p.property_id
        );
        let income = 0;
        let collected = 0;
        propInvoices.forEach((inv) => {
          const b = getInvoiceBreakdown(inv);
          income += b.totalAmount;
          collected += Math.min(b.totalAmount, b.paidAmount);
        });
        const expense = monthExpenses
          .filter((exp) => exp.house_id === p.property_id)
          .reduce((sum, exp) => sum + (exp.amount || 0), 0);
        return {
          houseId: p.property_id,
          houseName: p.property_name,
          shortName: getShortHouseLabel(p.property_name),
          income,
          collected,
          expense,
          net: income - expense,
        };
      })
      .sort((a, b) => {
        if (b.income !== a.income) return b.income - a.income;
        return a.houseName.localeCompare(b.houseName);
      });

    const otherExpense = monthExpenses
      .filter((exp) => exp.house_id === 'OTHER')
      .reduce((sum, exp) => sum + (exp.amount || 0), 0);

    const portfolioIncome = rows.reduce((s, r) => s + r.income, 0);
    const portfolioCollected = rows.reduce((s, r) => s + r.collected, 0);
    const portfolioExpense =
      rows.reduce((s, r) => s + r.expense, 0) + otherExpense;

    return {
      rows,
      otherExpense,
      portfolioIncome,
      portfolioCollected,
      portfolioExpense,
      portfolioNet: portfolioIncome - portfolioExpense,
    };
  }, [properties, monthInvoices, monthExpenses]);

  // Overall month P&L for Share Report modal
  const fullMonthPnL = useMemo(() => {
    return {
      month: billingMonth,
      totalIncome: housePnlTable.portfolioIncome,
      houseExpenses: housePnlTable.rows.map((h) => ({
        houseName: h.houseName,
        amount: h.expense,
      })),
      otherExpenses: housePnlTable.otherExpense,
      totalExpenses: housePnlTable.portfolioExpense,
      netBalance: housePnlTable.portfolioNet,
    };
  }, [billingMonth, housePnlTable]);

  const pnlReportText = useMemo(
    () => formatWhatsAppPnLReport({ ...fullMonthPnL, senderSignature }),
    [fullMonthPnL, senderSignature]
  );

  // Filtered & searched transactions list
  const visibleTransactions = useMemo(() => {
    const q = searchQuery.trim().toLowerCase();
    return monthExpenses.filter((exp) => {
      if (houseFilter !== 'ALL' && exp.house_id !== houseFilter) return false;
      if (!q) return true;
      return (
        exp.description.toLowerCase().includes(q) ||
        exp.category.toLowerCase().includes(q) ||
        exp.house_name.toLowerCase().includes(q)
      );
    });
  }, [monthExpenses, houseFilter, searchQuery]);

  const openEditModal = (exp: ExpenseRecord) => {
    setEditingExpense(exp);
    setEditHouseId(exp.house_id);
    setEditDate(exp.date);
    setEditCategory(exp.category);
    setEditDescription(exp.description);
    setEditAmount(String(exp.amount));
    setEditError(null);
  };

  const handleSaveEdit = async (e: React.FormEvent) => {
    e.preventDefault();
    if (!editingExpense) return;
    setEditError(null);

    const desc = editDescription.trim();
    const amt = Number(editAmount);
    if (!desc) {
      setEditError('Please enter a description.');
      return;
    }
    if (!Number.isFinite(amt) || amt <= 0) {
      setEditError('Enter a valid expense amount greater than ₹0.');
      return;
    }

    const chosenHouse = properties.find((p) => p.property_id === editHouseId);
    const nextDate = editDate || editingExpense.date;
    const nextMonth = nextDate.length >= 7 ? nextDate.slice(0, 7) : editingExpense.month;

    setIsSavingEdit(true);
    try {
      const ok = await onUpdateExpense({
        ...editingExpense,
        house_id: chosenHouse ? chosenHouse.property_id : 'OTHER',
        house_name: chosenHouse ? chosenHouse.property_name : 'General / Other',
        date: nextDate,
        month: nextMonth,
        category: editCategory,
        description: desc,
        amount: Math.round(amt),
      });
      if (ok === false) {
        setEditError('Failed updating expense in Supabase. Please retry.');
        return;
      }
      setEditingExpense(null);
    } finally {
      setIsSavingEdit(false);
    }
  };

  const handleCopyReport = async () => {
    try {
      await navigator.clipboard.writeText(pnlReportText);
      setCopiedReport(true);
      setTimeout(() => setCopiedReport(false), 2000);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleExportPdf = () => {
    const selectedHouseName =
      houseFilter === 'ALL'
        ? 'All Houses & General'
        : houseFilter === 'OTHER'
          ? 'General / Other'
          : properties.find((p) => p.property_id === houseFilter)?.property_name ||
            houseFilter;
    const summaryParts = [
      `Period: ${monthLabel}`,
      `House: ${selectedHouseName}`,
      searchQuery.trim() ? `Search: "${searchQuery.trim()}"` : null,
    ].filter(Boolean);

    exportExpensesSummaryPdf({
      expenses: visibleTransactions,
      filterSummary: summaryParts.join('  |  '),
      fileName: `SRKP-Expenses-${billingMonth}.pdf`,
    });
  };

  const isNegativeNet = scopedSummary.netBalance < 0;
  const activeMobileHouseLabel =
    houseFilter === 'ALL'
      ? `All Houses (${properties.length})`
      : houseFilter === 'OTHER'
        ? 'General / Other'
        : properties.find((p) => p.property_id === houseFilter)?.property_name ||
          'Selected House';

  const mobileVisibleHouseRows = useMemo(() => {
    if (houseFilter === 'ALL') return housePnlTable.rows;
    if (houseFilter === 'OTHER') return [];
    return housePnlTable.rows.filter((r) => r.houseId === houseFilter);
  }, [houseFilter, housePnlTable.rows]);

  return (
    <div className={isDesktopLayout ? 'space-y-5' : ''}>
      {isDesktopLayout ? (
        <div className="space-y-5">
          {/* Desktop Header Section */}
          <div>
            <button
              type="button"
              onClick={onBack}
              className="inline-flex items-center gap-1.5 text-xs font-bold text-[#0F763E] hover:underline cursor-pointer mb-1.5"
            >
              <ArrowLeft className="w-3.5 h-3.5" />
              <span>Back to Master Dashboard</span>
            </button>

            <div className="flex flex-wrap items-center justify-between gap-4">
              <div>
                <h2 className="text-xl font-extrabold tracking-tight text-slate-900">
                  Profit &amp; Loss Detail — {monthLabel}
                </h2>
                <p className="text-xs text-slate-500 mt-0.5">
                  Income vs. operating expenses across{' '}
                  {formatPropertyListSentence(properties)}
                </p>
              </div>

              <div className="flex flex-wrap items-center gap-2.5">
                <button
                  type="button"
                  onClick={() => setShowShareModal(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3.5 py-2 text-xs font-bold text-slate-800 hover:bg-slate-50 cursor-pointer whitespace-nowrap shadow-2xs"
                >
                  <Share2 className="w-3.5 h-3.5 text-slate-600" />
                  <span>Share P&amp;L Report</span>
                </button>

                {!isReadOnly && (
                  <button
                    type="button"
                    onClick={onOpenAddExpenses}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F763E] hover:bg-[#0B5D30] px-4 py-2 text-xs font-bold text-white cursor-pointer whitespace-nowrap shadow-2xs"
                  >
                    <Plus className="w-3.5 h-3.5" />
                    <span>Add Expense</span>
                  </button>
                )}
              </div>
            </div>
          </div>

          {/* Desktop Top 3 KPI Cards */}
          <div className="grid grid-cols-1 md:grid-cols-3 gap-4">
            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 flex items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#15803D]">
                  <IndianRupee className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-700">Total Income</div>
                  <div className="text-[11px] text-slate-500 font-mono tabular-nums truncate mt-0.5">
                    {houseFilter === 'OTHER'
                      ? 'General filter (no rental income)'
                      : `Collected: ${formatINR(scopedSummary.totalCollected)}`}
                  </div>
                </div>
              </div>
              <div className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums shrink-0">
                {formatINR(scopedSummary.totalIncome)}
              </div>
            </div>

            <div className="rounded-2xl border border-slate-200/90 bg-white p-4 flex items-center justify-between gap-3 shadow-2xs">
              <div className="flex items-center gap-3 min-w-0">
                <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-amber-50 text-amber-600">
                  <Wallet className="w-5 h-5" />
                </div>
                <div className="min-w-0">
                  <div className="text-xs font-bold text-slate-700">Total Expense</div>
                  <div className="text-[11px] text-slate-500 truncate mt-0.5">
                    {scopedSummary.expenseCount} recorded item
                    {scopedSummary.expenseCount === 1 ? '' : 's'}
                  </div>
                </div>
              </div>
              <div className="text-2xl font-extrabold text-slate-900 font-mono tabular-nums shrink-0">
                {formatINR(scopedSummary.totalExpense)}
              </div>
            </div>

            <div
              className={`rounded-2xl p-4 flex items-center justify-between gap-3 border shadow-2xs ${
                isNegativeNet
                  ? 'bg-rose-50/70 border-rose-300'
                  : 'bg-emerald-50/60 border-emerald-500/70'
              }`}
            >
              <div className="flex items-center gap-3 min-w-0">
                <div
                  className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${
                    isNegativeNet
                      ? 'bg-rose-600 text-white'
                      : 'bg-[#0F763E] text-white'
                  }`}
                >
                  {isNegativeNet ? (
                    <TrendingDown className="w-5 h-5" />
                  ) : (
                    <TrendingUp className="w-5 h-5" />
                  )}
                </div>
                <div className="min-w-0">
                  <div
                    className={`text-xs font-bold ${
                      isNegativeNet ? 'text-rose-800' : 'text-[#0F763E]'
                    }`}
                  >
                    Net Balance
                  </div>
                  <div
                    className={`text-[11px] truncate mt-0.5 ${
                      isNegativeNet ? 'text-rose-700' : 'text-[#15803D]'
                    }`}
                  >
                    {isNegativeNet ? 'Expenses exceed income' : 'Income minus expenses'}
                  </div>
                </div>
              </div>
              <div
                className={`text-2xl font-extrabold font-mono tabular-nums shrink-0 ${
                  isNegativeNet ? 'text-rose-700' : 'text-[#0F763E]'
                }`}
              >
                {isNegativeNet ? '-' : ''}
                {formatINR(Math.abs(scopedSummary.netBalance))}
              </div>
            </div>
          </div>

          {/* Middle Analytics Row (~60% Left / ~40% Right) */}
          <div className="grid grid-cols-1 lg:grid-cols-12 gap-5 items-stretch">
            {/* Left Card: House-Wise P&L Breakdown */}
            <section className="lg:col-span-7 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
              <div>
                <div className="flex flex-wrap items-start justify-between gap-2 mb-4">
                  <div>
                    <h3 className="text-sm font-extrabold text-slate-900">
                      House-Wise P&amp;L Breakdown
                    </h3>
                    <p className="text-xs text-slate-500 mt-0.5">
                      Billed income, collections, expenses, and net balance per property
                    </p>
                  </div>
                  <span className="rounded-md bg-slate-100 px-2.5 py-1 text-[11px] font-bold text-slate-700 whitespace-nowrap shrink-0">
                    {monthLabel}
                  </span>
                </div>

                <div className="rounded-xl border border-slate-100 bg-slate-50/40 overflow-x-auto">
                  <table className="w-full text-left border-collapse text-xs">
                    <thead>
                      <tr className="border-b border-slate-200/80 text-[11px] font-semibold text-slate-500">
                        <th className="py-2.5 px-3.5">Property</th>
                        <th className="py-2.5 px-3 text-right">Income</th>
                        <th className="py-2.5 px-3 text-right">Collected</th>
                        <th className="py-2.5 px-3 text-right">Expense</th>
                        <th className="py-2.5 px-3.5 text-right">Net</th>
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-slate-100 bg-white">
                      {housePnlTable.rows.map((row) => {
                        const isSelected = houseFilter === row.houseId;
                        return (
                          <tr
                            key={row.houseId}
                            onClick={() =>
                              setHouseFilter(isSelected ? 'ALL' : row.houseId)
                            }
                            className={`cursor-pointer transition-colors ${
                              isSelected
                                ? 'bg-emerald-50/60'
                                : 'hover:bg-slate-50/80'
                            }`}
                          >
                            <td className="py-3 px-3.5 font-bold text-slate-900 whitespace-nowrap">
                              {row.houseName}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums font-medium text-slate-800 whitespace-nowrap">
                              {formatINR(row.income)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                              {formatINR(row.collected)}
                            </td>
                            <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                              {formatINR(row.expense)}
                            </td>
                            <td
                              className={`py-3 px-3.5 text-right font-mono tabular-nums font-bold whitespace-nowrap ${
                                row.net >= 0 ? 'text-[#0F763E]' : 'text-rose-600'
                              }`}
                            >
                              {row.net < 0 ? '-' : ''}
                              {formatINR(Math.abs(row.net))}
                            </td>
                          </tr>
                        );
                      })}

                      <tr
                        onClick={() =>
                          setHouseFilter(houseFilter === 'OTHER' ? 'ALL' : 'OTHER')
                        }
                        className={`cursor-pointer transition-colors ${
                          houseFilter === 'OTHER'
                            ? 'bg-emerald-50/60'
                            : 'hover:bg-slate-50/80'
                        }`}
                      >
                        <td className="py-3 px-3.5 font-medium text-slate-600 whitespace-nowrap">
                          General / Other
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          ₹0
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-500 whitespace-nowrap">
                          ₹0
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-600 whitespace-nowrap">
                          {formatINR(housePnlTable.otherExpense)}
                        </td>
                        <td
                          className={`py-3 px-3.5 text-right font-mono tabular-nums font-semibold whitespace-nowrap ${
                            housePnlTable.otherExpense > 0
                              ? 'text-rose-600'
                              : 'text-slate-700'
                          }`}
                        >
                          {housePnlTable.otherExpense > 0 ? '-' : ''}
                          {formatINR(housePnlTable.otherExpense)}
                        </td>
                      </tr>
                    </tbody>
                    <tfoot>
                      <tr className="border-t border-slate-200 bg-slate-50/70 font-extrabold text-xs">
                        <td className="py-3 px-3.5 text-slate-900 whitespace-nowrap">
                          Total Portfolio
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-900 whitespace-nowrap">
                          {formatINR(housePnlTable.portfolioIncome)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatINR(housePnlTable.portfolioCollected)}
                        </td>
                        <td className="py-3 px-3 text-right font-mono tabular-nums text-slate-800 whitespace-nowrap">
                          {formatINR(housePnlTable.portfolioExpense)}
                        </td>
                        <td
                          className={`py-3 px-3.5 text-right font-mono tabular-nums whitespace-nowrap ${
                            housePnlTable.portfolioNet >= 0
                              ? 'text-[#0F763E]'
                              : 'text-rose-600'
                          }`}
                        >
                          {housePnlTable.portfolioNet < 0 ? '-' : ''}
                          {formatINR(Math.abs(housePnlTable.portfolioNet))}
                        </td>
                      </tr>
                    </tfoot>
                  </table>
                </div>
              </div>
            </section>

            {/* Right Card: Income Composition */}
            <section className="lg:col-span-5 rounded-2xl border border-slate-200/90 bg-white p-5 flex flex-col justify-between shadow-2xs">
              <div>
                <h3 className="text-sm font-extrabold text-slate-900">
                  Income Composition
                </h3>
                <p className="text-xs text-slate-500 mt-0.5 font-mono tabular-nums">
                  Breakdown of {formatINR(scopedSummary.totalIncome)} billed in{' '}
                  {monthLabel}
                </p>
              </div>

              <div className="my-6 space-y-5">
                {/* Base Rent */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-800">Base Rent</span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatINR(scopedSummary.baseRentTotal)} (
                      {scopedSummary.rentPctValue.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#16A34A] transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(0, scopedSummary.rentPctValue))}%`,
                      }}
                    />
                  </div>
                </div>

                {/* Water & Maintenance */}
                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-800">
                      Water &amp; Maintenance
                    </span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatINR(scopedSummary.waterAndMaintTotal)} (
                      {scopedSummary.otherPctValue.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0284C7] transition-all"
                      style={{
                        width: `${Math.min(100, Math.max(0, scopedSummary.otherPctValue))}%`,
                      }}
                    />
                  </div>
                </div>
              </div>

              <div className="pt-3.5 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                <span className="text-slate-500">Pending collection</span>
                <span
                  className={`font-mono tabular-nums font-bold ${
                    scopedSummary.totalPending > 0
                      ? 'text-[#DC2626]'
                      : 'text-[#0F763E]'
                  }`}
                >
                  {formatINR(scopedSummary.totalPending)} (
                  {scopedSummary.pendingInvoiceCount} invoice
                  {scopedSummary.pendingInvoiceCount === 1 ? '' : 's'})
                </span>
              </div>
            </section>
          </div>
        </div>
      ) : (
        /* Mobile Deep Forest Green Top Hero Header */
        <header className="bg-gradient-to-b from-[#0C5E2D] to-[#0B4F26] text-white px-4 pt-4 pb-8">
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-2.5 min-w-0">
              <button
                type="button"
                onClick={onBack}
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white hover:bg-white/25 transition-colors cursor-pointer"
                aria-label="Back to Master Dashboard"
              >
                <ArrowLeft className="w-4 h-4" />
              </button>

              <div className="min-w-0">
                <h1 className="text-base font-extrabold tracking-tight text-white truncate">
                  Profit &amp; Loss Detail
                </h1>
                <div className="flex items-center gap-1 text-[11px] text-emerald-100/90 mt-0.5 truncate">
                  <select
                    aria-label="Select Financial Summary Month"
                    value={billingMonth}
                    onChange={(e) => onChangeBillingMonth(e.target.value)}
                    className="bg-transparent font-medium text-emerald-50 cursor-pointer focus:outline-none"
                  >
                    {monthOptions.map((m) => (
                      <option key={m} value={m} className="text-slate-900">
                        {formatBillingMonthLabel(m)}
                      </option>
                    ))}
                  </select>
                  <span aria-hidden="true">·</span>
                  <span className="truncate">{activeMobileHouseLabel}</span>
                </div>
              </div>
            </div>

            {!isReadOnly && (
              <button
                type="button"
                onClick={onOpenAddExpenses}
                className="inline-flex items-center gap-1 rounded-full bg-white px-3.5 py-1.5 text-xs font-extrabold text-[#0C5E2D] shadow-xs hover:bg-emerald-50 cursor-pointer shrink-0 whitespace-nowrap min-h-[34px]"
              >
                <Plus className="w-3.5 h-3.5" />
                <span>Expense</span>
              </button>
            )}
          </div>

          {/* 3 Compact White KPI Cards */}
          <div className="grid grid-cols-3 gap-2 mt-4">
            <div className="rounded-2xl bg-white p-3 text-slate-900 shadow-sm min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Income</div>
              <div className="mt-1 text-base font-extrabold font-mono tabular-nums text-slate-900 truncate">
                {formatINR(scopedSummary.totalIncome)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 font-mono tabular-nums truncate">
                {formatCompactINR(scopedSummary.totalCollected)} coll.
              </div>
            </div>

            <div className="rounded-2xl bg-white p-3 text-slate-900 shadow-sm min-w-0">
              <div className="text-[11px] font-medium text-slate-500">Expense</div>
              <div className="mt-1 text-base font-extrabold font-mono tabular-nums text-slate-900 truncate">
                {formatINR(scopedSummary.totalExpense)}
              </div>
              <div className="mt-0.5 text-[11px] text-slate-500 truncate">
                {scopedSummary.expenseCount} item
                {scopedSummary.expenseCount === 1 ? '' : 's'}
              </div>
            </div>

            <div
              className={`rounded-2xl p-3 shadow-sm min-w-0 ${
                isNegativeNet ? 'bg-rose-50' : 'bg-[#ECFDF5]'
              }`}
            >
              <div
                className={`text-[11px] font-semibold ${
                  isNegativeNet ? 'text-rose-700' : 'text-[#0C5E2D]'
                }`}
              >
                Net
              </div>
              <div
                className={`mt-1 text-base font-extrabold font-mono tabular-nums truncate ${
                  isNegativeNet ? 'text-rose-700' : 'text-[#0C5E2D]'
                }`}
              >
                {isNegativeNet ? '-' : ''}
                {formatINR(Math.abs(scopedSummary.netBalance))}
              </div>
              <div
                className={`mt-0.5 text-[11px] font-mono tabular-nums truncate ${
                  isNegativeNet ? 'text-rose-700' : 'text-[#15803D]'
                }`}
              >
                {scopedSummary.marginPct}% margin
              </div>
            </div>
          </div>
        </header>
      )}

      {/* Lower Body Section */}
      {isDesktopLayout ? (
        /* Desktop Bottom Expense Ledger Section */
        <section className="rounded-2xl border border-slate-200/90 bg-white p-5 space-y-4 shadow-2xs">
          {/* Filter Pills + Card/Table Toggle & Export PDF */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5">
              <button
                type="button"
                onClick={() => setHouseFilter('ALL')}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  houseFilter === 'ALL'
                    ? 'bg-[#0F763E] text-white border-[#0F763E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                All Houses
              </button>

              {properties.map((p) => (
                <button
                  key={p.property_id}
                  type="button"
                  onClick={() => setHouseFilter(p.property_id)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    houseFilter === p.property_id
                      ? 'bg-[#0F763E] text-white border-[#0F763E]'
                      : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                  }`}
                >
                  {p.property_name}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setHouseFilter('OTHER')}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  houseFilter === 'OTHER'
                    ? 'bg-[#0F763E] text-white border-[#0F763E]'
                    : 'bg-white text-slate-700 border-slate-200 hover:bg-slate-50'
                }`}
              >
                General / Other
              </button>
            </div>

            <div className="flex items-center gap-2 shrink-0">
              <div
                className="inline-flex rounded-xl border border-slate-200 bg-slate-50 p-0.5"
                role="group"
                aria-label="Expense display view"
              >
                <button
                  type="button"
                  onClick={() => handleChangeViewMode('card')}
                  aria-pressed={viewMode === 'card'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    viewMode === 'card'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <LayoutGrid className="w-3.5 h-3.5" />
                  <span>Card</span>
                </button>
                <button
                  type="button"
                  onClick={() => handleChangeViewMode('table')}
                  aria-pressed={viewMode === 'table'}
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-bold cursor-pointer transition-colors ${
                    viewMode === 'table'
                      ? 'bg-white text-slate-900 shadow-2xs'
                      : 'text-slate-500 hover:text-slate-900'
                  }`}
                >
                  <Table2 className="w-3.5 h-3.5" />
                  <span>Table</span>
                </button>
              </div>

              <button
                type="button"
                disabled={visibleTransactions.length === 0}
                onClick={handleExportPdf}
                className="inline-flex items-center gap-1.5 rounded-xl border border-slate-200 bg-white px-3 py-1.5 text-[11px] font-bold text-slate-800 hover:bg-slate-50 disabled:opacity-45 disabled:cursor-not-allowed cursor-pointer min-h-[34px] whitespace-nowrap"
              >
                <FileDown className="w-3.5 h-3.5 text-[#0F763E]" />
                <span>Export PDF</span>
              </button>
            </div>
          </div>

          {/* Search Bar + Count */}
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="relative flex-1 min-w-[220px]">
              <Search className="w-4 h-4 text-slate-400 absolute left-3.5 top-1/2 -translate-y-1/2 pointer-events-none" />
              <input
                type="search"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                placeholder="Search by description or category..."
                aria-label="Search expenses"
                className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-9 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 min-h-[38px]"
              />
            </div>
            <div className="text-xs font-bold text-slate-600 whitespace-nowrap">
              {visibleTransactions.length} Expense
              {visibleTransactions.length === 1 ? '' : 's'}
            </div>
          </div>

          {/* Expense List: Card View or Compact Tabular View */}
          {visibleTransactions.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-slate-200 bg-slate-50/60 p-8 text-center space-y-2.5">
              <Receipt className="w-7 h-7 text-slate-400 mx-auto" />
              <div className="text-xs font-semibold text-slate-600">
                No expenses recorded for {monthLabel} under this filter.
              </div>
              {!isReadOnly && (
                <button
                  type="button"
                  onClick={onOpenAddExpenses}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F763E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B5D30] cursor-pointer"
                >
                  <Plus className="w-3.5 h-3.5" />
                  <span>Add First Expense</span>
                </button>
              )}
            </div>
          ) : viewMode === 'table' ? (
            <div className="rounded-xl border border-slate-200 bg-white overflow-hidden">
              <div className="max-h-[75vh] overflow-auto">
                <table className="w-full min-w-[760px] border-separate border-spacing-0 text-left text-xs">
                  <thead>
                    <tr className="bg-[#0F763E] text-white text-[11px] font-bold">
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 whitespace-nowrap">
                        Date
                      </th>
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 whitespace-nowrap">
                        Category / Title
                      </th>
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 whitespace-nowrap">
                        Property / Unit
                      </th>
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 text-right whitespace-nowrap">
                        Amount
                      </th>
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 whitespace-nowrap">
                        Notes / Description
                      </th>
                      <th className="sticky top-0 z-20 bg-[#0F763E] py-2.5 px-3 text-right whitespace-nowrap">
                        Actions
                      </th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-100">
                    {visibleTransactions.map((exp) => {
                      const houseIdx = properties.findIndex(
                        (p) => p.property_id === exp.house_id
                      );
                      return (
                        <tr
                          key={exp.id}
                          className="hover:bg-emerald-50/35 transition-colors align-middle"
                        >
                          <td className="py-2.5 px-3 font-mono tabular-nums whitespace-nowrap text-slate-700">
                            {exp.date}
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <div className="font-bold text-slate-900">
                              {exp.category}
                            </div>
                            <div className="text-[10px] text-slate-400">
                              by {exp.created_by}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 whitespace-nowrap">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${getHousePillClasses(
                                exp.house_id,
                                houseIdx >= 0 ? houseIdx : 0
                              )}`}
                            >
                              {exp.house_name}
                            </span>
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap font-extrabold text-rose-600">
                            -{formatINR(exp.amount)}
                          </td>
                          <td className="py-2.5 px-3 text-slate-700 max-w-[240px]">
                            <div className="line-clamp-2 break-words">
                              {exp.description}
                            </div>
                          </td>
                          <td className="py-2.5 px-3 text-right whitespace-nowrap">
                            {isReadOnly ? (
                              <span className="text-[10px] text-slate-400">
                                Read-Only
                              </span>
                            ) : confirmDeleteId === exp.id ? (
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-lg border border-slate-200 bg-white px-2 py-1 text-[10px] font-semibold text-slate-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === exp.id}
                                  onClick={async () => {
                                    setDeletingId(exp.id);
                                    try {
                                      const ok = await onDeleteExpense(exp.id);
                                      if (ok !== false) {
                                        setConfirmDeleteId(null);
                                      }
                                    } finally {
                                      setDeletingId(null);
                                    }
                                  }}
                                  className="rounded-lg bg-rose-600 px-2 py-1 text-[10px] font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-60"
                                >
                                  {deletingId === exp.id ? 'Deleting...' : 'Confirm'}
                                </button>
                              </div>
                            ) : (
                              <div className="inline-flex items-center justify-end gap-1">
                                <button
                                  type="button"
                                  onClick={() => openEditModal(exp)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                                  aria-label={`Edit ${exp.description}`}
                                  title="Edit Expense"
                                >
                                  <Pencil className="w-3.5 h-3.5" />
                                </button>
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(exp.id)}
                                  className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 cursor-pointer"
                                  aria-label={`Delete ${exp.description}`}
                                  title="Delete Expense"
                                >
                                  <Trash2 className="w-3.5 h-3.5" />
                                </button>
                              </div>
                            )}
                          </td>
                        </tr>
                      );
                    })}
                  </tbody>
                  <tfoot>
                    {(() => {
                      const totalVisible = visibleTransactions.reduce(
                        (sum, exp) => sum + Math.round(exp.amount || 0),
                        0
                      );
                      return (
                        <tr className="bg-emerald-50/80 border-t-2 border-emerald-200 font-extrabold text-slate-900">
                          <td className="py-2.5 px-3 whitespace-nowrap" colSpan={3}>
                            TOTAL ({visibleTransactions.length})
                          </td>
                          <td className="py-2.5 px-3 text-right font-mono tabular-nums whitespace-nowrap text-rose-700">
                            -{formatINR(totalVisible)}
                          </td>
                          <td className="py-2.5 px-3" colSpan={2} />
                        </tr>
                      );
                    })()}
                  </tfoot>
                </table>
              </div>
            </div>
          ) : (
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {visibleTransactions.map((exp) => {
                const visual = getCategoryVisual(exp.category);
                const CatIcon = visual.icon;
                const houseIdx = properties.findIndex(
                  (p) => p.property_id === exp.house_id
                );

                return (
                  <article
                    key={exp.id}
                    className="rounded-2xl border border-slate-200/80 bg-white p-3.5 space-y-2.5"
                  >
                    <div className="flex items-start justify-between gap-2.5">
                      <div className="flex items-start gap-3 min-w-0 flex-1">
                        <div
                          className={`flex h-10 w-10 shrink-0 items-center justify-center rounded-xl ${visual.badgeClass}`}
                        >
                          <CatIcon className="w-4 h-4" />
                        </div>
                        <div className="min-w-0 flex-1">
                          <div className="text-sm font-bold text-slate-900 break-words leading-snug">
                            {exp.description}
                          </div>
                          <div className="text-[11px] text-slate-500 mt-0.5 flex flex-wrap items-center gap-1.5">
                            <span>{exp.date}</span>
                            <span aria-hidden="true">·</span>
                            <span>{exp.category}</span>
                          </div>
                          <div className="mt-1.5 flex items-center gap-2">
                            <span
                              className={`inline-flex items-center rounded-full border px-2 py-0.5 text-[10px] font-bold ${getHousePillClasses(
                                exp.house_id,
                                houseIdx >= 0 ? houseIdx : 0
                              )}`}
                            >
                              {exp.house_name}
                            </span>
                            <span className="text-[10px] text-slate-400">
                              by {exp.created_by}
                            </span>
                          </div>
                        </div>
                      </div>

                      <div className="text-right shrink-0">
                        <div className="text-sm font-extrabold font-mono tabular-nums text-rose-600">
                          -{formatINR(exp.amount)}
                        </div>
                        {!isReadOnly && (
                          <div className="mt-2 flex items-center justify-end gap-1">
                            <button
                              type="button"
                              onClick={() => openEditModal(exp)}
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 hover:bg-slate-50 cursor-pointer"
                              aria-label={`Edit ${exp.description}`}
                              title="Edit Expense"
                            >
                              <Pencil className="w-3.5 h-3.5" />
                            </button>
                            <button
                              type="button"
                              onClick={() =>
                                setConfirmDeleteId(
                                  confirmDeleteId === exp.id ? null : exp.id
                                )
                              }
                              className="flex h-8 w-8 items-center justify-center rounded-lg border border-slate-200 bg-white text-rose-600 hover:bg-rose-50 cursor-pointer"
                              aria-label={`Delete ${exp.description}`}
                              title="Delete Expense"
                            >
                              <Trash2 className="w-3.5 h-3.5" />
                            </button>
                          </div>
                        )}
                      </div>
                    </div>

                    {confirmDeleteId === exp.id && (
                      <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px]">
                        <span className="font-semibold text-rose-800">
                          Delete this expense?
                        </span>
                        <div className="flex items-center gap-1.5">
                          <button
                            type="button"
                            onClick={() => setConfirmDeleteId(null)}
                            className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-600 cursor-pointer"
                          >
                            Cancel
                          </button>
                          <button
                            type="button"
                            disabled={deletingId === exp.id}
                            onClick={async () => {
                              setDeletingId(exp.id);
                              try {
                                const ok = await onDeleteExpense(exp.id);
                                if (ok !== false) {
                                  setConfirmDeleteId(null);
                                }
                              } finally {
                                setDeletingId(null);
                              }
                            }}
                            className="rounded-lg bg-rose-600 px-2.5 py-1 font-bold text-white hover:bg-rose-700 cursor-pointer disabled:opacity-60"
                          >
                            {deletingId === exp.id ? 'Deleting...' : 'Delete'}
                          </button>
                        </div>
                      </div>
                    )}
                  </article>
                );
              })}
            </div>
          )}
        </section>
      ) : (
        /* Mobile Curved White/Slate Body Section */
        <section className="bg-slate-50 rounded-t-[26px] -mt-5 pt-4 px-3.5 pb-24 min-h-[55vh] space-y-3.5">
          {/* Horizontal Filter Row + Share Icon Button */}
          <div className="flex items-center justify-between gap-2">
            <div className="flex items-center gap-1.5 overflow-x-auto pb-0.5 flex-1">
              <button
                type="button"
                onClick={() => setHouseFilter('ALL')}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  houseFilter === 'ALL'
                    ? 'bg-[#0C5E2D] text-white border-[#0C5E2D]'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                All ({properties.length})
              </button>

              {properties.map((p) => (
                <button
                  key={p.property_id}
                  type="button"
                  onClick={() => setHouseFilter(p.property_id)}
                  className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                    houseFilter === p.property_id
                      ? 'bg-[#0C5E2D] text-white border-[#0C5E2D]'
                      : 'bg-white text-slate-700 border-slate-200'
                  }`}
                >
                  {getShortHouseLabel(p.property_name)}
                </button>
              ))}

              <button
                type="button"
                onClick={() => setHouseFilter('OTHER')}
                className={`px-3.5 py-2 rounded-full text-xs font-bold border whitespace-nowrap shrink-0 cursor-pointer transition-colors ${
                  houseFilter === 'OTHER'
                    ? 'bg-[#0C5E2D] text-white border-[#0C5E2D]'
                    : 'bg-white text-slate-700 border-slate-200'
                }`}
              >
                Other
              </button>
            </div>

            <button
              type="button"
              onClick={() => setShowShareModal(true)}
              className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-slate-200 bg-white text-slate-700 hover:bg-slate-50 cursor-pointer"
              aria-label="Share P&L Report"
              title="Share P&L Report"
            >
              <Share2 className="w-4 h-4" />
            </button>
          </div>

          {/* 3-Tab Segmented Card: By House | Income Split | Ledger (N) */}
          <div className="rounded-2xl border border-slate-200/90 bg-white p-4 space-y-3.5 shadow-2xs">
            <div className="grid grid-cols-3 rounded-xl bg-slate-100 p-1">
              <button
                type="button"
                onClick={() => setMobileTab('by_house')}
                className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                  mobileTab === 'by_house'
                    ? 'bg-white text-slate-900 font-bold shadow-2xs'
                    : 'text-slate-500 font-semibold'
                }`}
              >
                By House
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('income_split')}
                className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                  mobileTab === 'income_split'
                    ? 'bg-white text-slate-900 font-bold shadow-2xs'
                    : 'text-slate-500 font-semibold'
                }`}
              >
                Income Split
              </button>
              <button
                type="button"
                onClick={() => setMobileTab('ledger')}
                className={`rounded-lg py-1.5 text-xs cursor-pointer transition-colors whitespace-nowrap ${
                  mobileTab === 'ledger'
                    ? 'bg-white text-slate-900 font-bold shadow-2xs'
                    : 'text-slate-500 font-semibold'
                }`}
              >
                Ledger ({visibleTransactions.length})
              </button>
            </div>

            {mobileTab === 'by_house' && (
              <div className="divide-y divide-slate-100">
                {mobileVisibleHouseRows.map((row) => (
                  <div
                    key={row.houseId}
                    className="py-3 flex items-center justify-between gap-2.5"
                  >
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        {row.houseName}
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5 truncate">
                        Income {formatINR(row.income)} · Exp {formatINR(row.expense)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-extrabold font-mono tabular-nums ${
                          row.net >= 0 ? 'text-[#0C5E2D]' : 'text-rose-600'
                        }`}
                      >
                        {row.net < 0 ? '-' : ''}
                        {formatINR(Math.abs(row.net))}
                      </div>
                      <div className="text-[11px] text-slate-400">Net</div>
                    </div>
                  </div>
                ))}

                {(houseFilter === 'OTHER' ||
                  (houseFilter === 'ALL' && housePnlTable.otherExpense > 0)) && (
                  <div className="py-3 flex items-center justify-between gap-2.5">
                    <div className="min-w-0">
                      <div className="text-xs font-extrabold text-slate-900 truncate">
                        General / Other
                      </div>
                      <div className="text-[11px] text-slate-500 font-mono tabular-nums mt-0.5">
                        Income ₹0 · Exp {formatINR(housePnlTable.otherExpense)}
                      </div>
                    </div>
                    <div className="text-right shrink-0">
                      <div
                        className={`text-xs font-extrabold font-mono tabular-nums ${
                          housePnlTable.otherExpense > 0
                            ? 'text-rose-600'
                            : 'text-slate-700'
                        }`}
                      >
                        {housePnlTable.otherExpense > 0 ? '-' : ''}
                        {formatINR(housePnlTable.otherExpense)}
                      </div>
                      <div className="text-[11px] text-slate-400">Net</div>
                    </div>
                  </div>
                )}
              </div>
            )}

            {mobileTab === 'income_split' && (
              <div className="space-y-4 py-1">
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  Breakdown of {formatINR(scopedSummary.totalIncome)} billed in{' '}
                  {monthLabel}
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-800">Base Rent</span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatINR(scopedSummary.baseRentTotal)} (
                      {scopedSummary.rentPctValue.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#16A34A]"
                      style={{
                        width: `${Math.min(100, Math.max(0, scopedSummary.rentPctValue))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between gap-2 text-xs">
                    <span className="font-bold text-slate-800">
                      Water &amp; Maintenance
                    </span>
                    <span className="font-mono tabular-nums font-bold text-slate-900">
                      {formatINR(scopedSummary.waterAndMaintTotal)} (
                      {scopedSummary.otherPctValue.toFixed(1)}%)
                    </span>
                  </div>
                  <div className="h-2.5 w-full rounded-full bg-slate-100 overflow-hidden">
                    <div
                      className="h-full rounded-full bg-[#0284C7]"
                      style={{
                        width: `${Math.min(100, Math.max(0, scopedSummary.otherPctValue))}%`,
                      }}
                    />
                  </div>
                </div>

                <div className="pt-3 border-t border-slate-100 flex items-center justify-between gap-2 text-xs">
                  <span className="text-slate-500">Pending collection</span>
                  <span
                    className={`font-mono tabular-nums font-bold ${
                      scopedSummary.totalPending > 0
                        ? 'text-[#DC2626]'
                        : 'text-[#0C5E2D]'
                    }`}
                  >
                    {formatINR(scopedSummary.totalPending)} (
                    {scopedSummary.pendingInvoiceCount} invoice
                    {scopedSummary.pendingInvoiceCount === 1 ? '' : 's'})
                  </span>
                </div>
              </div>
            )}

            {mobileTab === 'ledger' && (
              <div className="space-y-3">
                <div className="flex items-center gap-2">
                  <div className="relative flex-1">
                    <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2 pointer-events-none" />
                    <input
                      type="search"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder="Search description or category..."
                      aria-label="Search expenses"
                      className="w-full rounded-xl border border-slate-200 bg-slate-50 pl-8 pr-3 py-2 text-xs text-slate-900 placeholder:text-slate-400 min-h-[38px]"
                    />
                  </div>

                  <button
                    type="button"
                    disabled={visibleTransactions.length === 0}
                    onClick={handleExportPdf}
                    className="inline-flex items-center gap-1 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-bold text-slate-800 disabled:opacity-45 cursor-pointer shrink-0 min-h-[38px]"
                  >
                    <FileDown className="w-3.5 h-3.5 text-[#0C5E2D]" />
                    <span>PDF</span>
                  </button>
                </div>

                {visibleTransactions.length === 0 ? (
                  <div className="rounded-xl border border-dashed border-slate-200 bg-slate-50/70 p-6 text-center space-y-2.5">
                    <Receipt className="w-6 h-6 text-slate-400 mx-auto" />
                    <div className="text-xs font-semibold text-slate-600">
                      No expenses recorded for {monthLabel}.
                    </div>
                    {!isReadOnly && (
                      <button
                        type="button"
                        onClick={onOpenAddExpenses}
                        className="inline-flex items-center gap-1.5 rounded-full bg-[#0C5E2D] px-4 py-2 text-xs font-bold text-white cursor-pointer"
                      >
                        <Plus className="w-3.5 h-3.5" />
                        <span>Add Expense</span>
                      </button>
                    )}
                  </div>
                ) : (
                  <div className="divide-y divide-slate-100">
                    {visibleTransactions.map((exp) => {
                      const visual = getCategoryVisual(exp.category);
                      const CatIcon = visual.icon;
                      return (
                        <div key={exp.id} className="py-3 space-y-2">
                          <div className="flex items-start justify-between gap-2.5">
                            <div className="flex items-start gap-2.5 min-w-0 flex-1">
                              <div
                                className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl ${visual.badgeClass}`}
                              >
                                <CatIcon className="w-4 h-4" />
                              </div>
                              <div className="min-w-0 flex-1">
                                <div className="text-xs font-bold text-slate-900 break-words">
                                  {exp.description}
                                </div>
                                <div className="text-[11px] text-slate-500 mt-0.5 truncate">
                                  {exp.date} · {exp.category} · {exp.house_name}
                                </div>
                              </div>
                            </div>

                            <div className="text-right shrink-0">
                              <div className="text-xs font-extrabold font-mono tabular-nums text-rose-600">
                                -{formatINR(exp.amount)}
                              </div>
                              {!isReadOnly && (
                                <div className="mt-1.5 flex items-center justify-end gap-1">
                                  <button
                                    type="button"
                                    onClick={() => openEditModal(exp)}
                                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-slate-600 cursor-pointer"
                                    aria-label={`Edit ${exp.description}`}
                                  >
                                    <Pencil className="w-3 h-3" />
                                  </button>
                                  <button
                                    type="button"
                                    onClick={() =>
                                      setConfirmDeleteId(
                                        confirmDeleteId === exp.id ? null : exp.id
                                      )
                                    }
                                    className="flex h-7 w-7 items-center justify-center rounded-lg border border-slate-200 bg-white text-rose-600 cursor-pointer"
                                    aria-label={`Delete ${exp.description}`}
                                  >
                                    <Trash2 className="w-3 h-3" />
                                  </button>
                                </div>
                              )}
                            </div>
                          </div>

                          {confirmDeleteId === exp.id && (
                            <div className="flex items-center justify-between gap-2 rounded-xl border border-rose-200 bg-rose-50 px-3 py-2 text-[11px]">
                              <span className="font-semibold text-rose-800">
                                Delete this expense?
                              </span>
                              <div className="flex items-center gap-1.5">
                                <button
                                  type="button"
                                  onClick={() => setConfirmDeleteId(null)}
                                  className="rounded-lg border border-slate-200 bg-white px-2.5 py-1 font-semibold text-slate-600 cursor-pointer"
                                >
                                  Cancel
                                </button>
                                <button
                                  type="button"
                                  disabled={deletingId === exp.id}
                                  onClick={async () => {
                                    setDeletingId(exp.id);
                                    try {
                                      const ok = await onDeleteExpense(exp.id);
                                      if (ok !== false) {
                                        setConfirmDeleteId(null);
                                      }
                                    } finally {
                                      setDeletingId(null);
                                    }
                                  }}
                                  className="rounded-lg bg-rose-600 px-2.5 py-1 font-bold text-white cursor-pointer disabled:opacity-60"
                                >
                                  {deletingId === exp.id ? 'Deleting...' : 'Delete'}
                                </button>
                              </div>
                            </div>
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
      )}

      {/* Edit Expense Modal */}
      {editingExpense && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <h3 className="text-base font-bold text-[#0f172a]">Edit Expense</h3>
                <p className="text-xs text-gray-500">{editingExpense.id}</p>
              </div>
              <button
                type="button"
                onClick={() => setEditingExpense(null)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close edit expense modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <form onSubmit={handleSaveEdit} className="space-y-3.5">
              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  House / Property
                </label>
                <select
                  value={editHouseId}
                  onChange={(e) => setEditHouseId(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs font-semibold text-[#0f172a] min-h-[42px]"
                >
                  {properties.map((p) => (
                    <option key={p.property_id} value={p.property_id}>
                      {p.property_name}
                    </option>
                  ))}
                  <option value="OTHER">General / Other</option>
                </select>
              </div>

              <div className="grid grid-cols-2 gap-2.5">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Date
                  </label>
                  <input
                    type="date"
                    value={editDate}
                    onChange={(e) => setEditDate(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 px-3 py-2.5 text-xs font-semibold text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1">
                    Category
                  </label>
                  <select
                    value={editCategory}
                    onChange={(e) => setEditCategory(e.target.value as ExpenseCategory)}
                    className="w-full rounded-xl border border-gray-200 bg-gray-50 px-2.5 py-2.5 text-xs font-semibold text-[#0f172a] min-h-[42px]"
                  >
                    {EXPENSE_CATEGORIES.map((cat) => (
                      <option key={cat} value={cat}>
                        {cat}
                      </option>
                    ))}
                  </select>
                </div>
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Description *
                </label>
                <input
                  type="text"
                  value={editDescription}
                  onChange={(e) => setEditDescription(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-xs font-medium text-[#0f172a] min-h-[42px]"
                />
              </div>

              <div>
                <label className="block text-xs font-semibold text-gray-700 mb-1">
                  Amount (₹) *
                </label>
                <input
                  type="number"
                  min={1}
                  value={editAmount}
                  onChange={(e) => setEditAmount(e.target.value)}
                  className="w-full rounded-xl border border-gray-200 px-3.5 py-2.5 text-sm font-mono tabular-nums font-bold text-[#0f172a] min-h-[44px]"
                />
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
                  onClick={() => setEditingExpense(null)}
                  className="rounded-xl border border-gray-200 bg-white px-4 py-2 text-xs font-semibold text-gray-700 cursor-pointer min-h-[40px] disabled:opacity-50"
                >
                  Cancel
                </button>
                <button
                  type="submit"
                  disabled={isSavingEdit}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#0F763E] px-4 py-2 text-xs font-bold text-white hover:bg-[#0B5D30] cursor-pointer min-h-[40px] disabled:opacity-60"
                >
                  <Check className="w-4 h-4" />
                  <span>{isSavingEdit ? 'Saving...' : 'Save Changes'}</span>
                </button>
              </div>
            </form>
          </div>
        </div>
      )}

      {/* Share WhatsApp P&L Summary Report Modal */}
      {showShareModal && (
        <div
          className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/55 backdrop-blur-xs p-3"
          role="dialog"
          aria-modal="true"
        >
          <div className="w-full max-w-md max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white p-5 shadow-2xl space-y-4">
            <div className="flex items-start justify-between gap-3 pb-3 border-b border-gray-100">
              <div>
                <h3 className="text-base font-bold text-[#0f172a]">
                  WhatsApp P&amp;L Summary Report
                </h3>
                <p className="text-xs text-gray-500">
                  {monthLabel} · Ready to send
                </p>
              </div>
              <button
                type="button"
                onClick={() => setShowShareModal(false)}
                className="p-1.5 rounded-lg text-gray-400 hover:bg-gray-100 cursor-pointer"
                aria-label="Close P&L share modal"
              >
                <X className="w-5 h-5" />
              </button>
            </div>

            <pre className="rounded-xl border border-gray-200 bg-gray-50 p-3.5 text-xs font-mono text-[#0f172a] whitespace-pre-wrap leading-relaxed">
              {pnlReportText}
            </pre>

            <div className="space-y-2">
              {!isReadOnly && (
                <a
                  href={`https://wa.me/${normalizeWhatsAppDigits(
                    ownerWhatsappPhone
                  )}?text=${encodeURIComponent(pnlReportText)}`}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="w-full inline-flex items-center justify-center gap-2 rounded-xl bg-[#0F763E] hover:bg-[#0B5D30] px-4 py-3 text-xs font-bold text-white min-h-[44px]"
                >
                  <MessageSquare className="w-4 h-4" />
                  <span>Send Report via WhatsApp</span>
                </a>
              )}

              <div
                className={isReadOnly ? 'grid grid-cols-1 gap-2' : 'grid grid-cols-2 gap-2'}
              >
                {!isReadOnly && (
                  <a
                    href={`https://wa.me/?text=${encodeURIComponent(pnlReportText)}`}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-bold text-[#0f172a] hover:bg-gray-50 min-h-[40px]"
                  >
                    <Share2 className="w-3.5 h-3.5 text-[#0F763E]" />
                    <span>Choose Contact</span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() => void handleCopyReport()}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2.5 text-xs font-bold text-[#0f172a] hover:bg-gray-50 cursor-pointer min-h-[40px]"
                >
                  {copiedReport ? (
                    <>
                      <Check className="w-3.5 h-3.5 text-[#0F763E]" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="w-3.5 h-3.5" />
                      <span>Copy Report</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
};
