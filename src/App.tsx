import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  Bell,
  CheckCircle2,
  FileText,
  Fingerprint,
  Home,
  Landmark,
  Loader2,
  Lock,
  Receipt,
  RefreshCw,
  Settings,
  User,
  X,
} from 'lucide-react';
import { AddExpensesView } from './components/AddExpensesView';
import { AnnouncementsView } from './components/AnnouncementsView';
import { DebtCapitalView } from './components/DebtCapitalView';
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
} from './data/initialEstateData';
import { isSupabaseConfigured, supabase } from './lib/supabase';
import {
  isBiometricEnrolledForUser,
  isPlatformBiometricSupported,
  registerPlatformBiometric,
} from './services/biometricAuth';
import {
  dispatchDailyEbDueNotifications,
  getUpcomingUnpaidEbDueItems,
  requestEbNotificationPermission,
} from './services/ebDueNotification';
import {
  deleteChitFundFromSupabase,
  deleteExpenseFromSupabase,
  deleteFamilyCapitalFromSupabase,
  deleteGoldLoanFromSupabase,
  deleteHouseOnlyFromSupabase,
  deletePropertyFromSupabase,
  fetchEstateDataFromSupabase,
  insertInvoiceToSupabase,
  type InvoicePaymentEventInput,
  recordInvoicePaymentAndUpdateToSupabase,
  saveAppSettingsToSupabase,
  upsertChitFundToSupabase,
  upsertExpensesToSupabase,
  upsertFamilyCapitalToSupabase,
  upsertGoldLoanToSupabase,
  upsertHouseOnlyToSupabase,
  upsertInvoiceToSupabase,
  upsertLeaseAllocationToSupabase,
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
  ChitFundRecord,
  DeductionRow,
  EstateDataset,
  ExpenseRecord,
  FamilyCapitalRecord,
  GoldLoanRecord,
  HouseMaintenanceBill,
  InvoiceRecord,
  LeaseAllocationRecord,
  PropertyHouse,
  SyncStatus,
  TenantRecord,
  Unit,
  UtilityReading,
} from './types/estate';
import {
  buildDefaultWaterReference,
  calculateUnitBuildingShares,
  computeWaterConsumptionAndCost,
  DEFAULT_WATER_RATE,
  formatBillingMonthLabel,
  formatUnitEbDisplay,
  getDefaultBillingMonthKey,
  getRecentBillingMonthOptions,
  getUnitDisplayName,
  getUnitOriginalName,
  isInvoiceLockedStatus,
  isInvoiceProtectedFromAutoSync,
  normalizeWaterRate,
  resolveEbCollectionMode,
} from './utils/billingEngine';
import { formatErrorMessage, safeUiText } from './utils/errorFormat';

const EMPTY_ESTATE_DATASET: EstateDataset = {
  properties: [],
  units: [],
  tenants: [],
  houseMaintenanceBills: [],
  utilityReadings: [],
  invoices: [],
  expenses: [],
  goldLoans: [],
  chitFunds: [],
  familyCapital: [],
  leaseAllocations: [],
  settings: DEFAULT_APP_SETTINGS,
};



/**
 * Recalculates ONLY Unpaid invoices in the current or upcoming billing cycles
 * (>= current YYYY-MM) from upstream properties, units, tenants, building maintenance bills,
 * utility readings, and prior arrears.
 * STRICTLY freezes Paid, Partially Paid, Locked, and past/historical invoices.
 */
function recalculateOpenInvoices(
  state: EstateDataset,
  filterFn: (inv: InvoiceRecord) => boolean,
  targetCycleMonth?: string
): { nextInvoices: InvoiceRecord[]; updatedInvoices: InvoiceRecord[] } {
  const currentCycleMonth = targetCycleMonth || getDefaultBillingMonthKey();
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

    const occupiedCount = state.units.filter(
      (u) => u.property_id === inv.property_id && u.status === 'OCCUPIED'
    ).length;
    const isUnitOccupied = unit
      ? unit.status === 'OCCUPIED'
      : Boolean(tenant?.is_active);
    const bldgTotal = houseMaint?.total_house_maintenance ?? 0;
    const shareCalc = calculateUnitBuildingShares({
      houseId: inv.property_id,
      commonEbTotal: houseMaint?.common_eb_amount ?? 0,
      totalHouseMaintenance: bldgTotal,
      units: state.units,
      tenants: state.tenants,
      targetUnitId: inv.unit_id,
    });
    const bldgShare = isUnitOccupied ? shareCalc.buildingMaintenanceShare : 0;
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

    const rawWaterRate =
      reading?.water_rate ??
      tenant?.water_charge ??
      inv.water_rate ??
      DEFAULT_WATER_RATE;
    const isWaterRateCustom = Boolean(
      reading?.water_rate_custom ??
        tenant?.water_rate_custom ??
        inv.water_rate_custom
    );
    const prev1 = reading?.prev_reading_1 ?? inv.water_prev_1;
    const curr1 = reading?.curr_reading_1 ?? inv.water_curr_1;
    const prev2 = reading?.prev_reading_2 ?? inv.water_prev_2;
    const curr2 = reading?.curr_reading_2 ?? inv.water_curr_2;
    const hasMeter2 = Boolean(unit?.water_rr_number2) || prev2 > 0 || curr2 > 0;
    const waterCalc = computeWaterConsumptionAndCost({
      prev1,
      curr1,
      prev2,
      curr2,
      hasMeter2,
      waterRate: rawWaterRate,
      waterRateCustom: isWaterRateCustom,
    });
    const waterRate = waterCalc.waterRate;
    const netUnits = waterCalc.netLiters;
    const waterAmount = waterCalc.waterCost;

    const ebAmount = reading?.eb_bill_amount ?? inv.eb_amount;
    const ebCollectionMode = resolveEbCollectionMode(inv);
    const ebPaidToOwner = false;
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
      carriedForward;

    const cappedPaid = Math.min(inv.amount_paid, totalPayableToOwner);
    const balanceDue = Math.max(0, totalPayableToOwner - cappedPaid);

    const motorFromMaint = isUnitOccupied ? shareCalc.motorBillAmount : 0;
    const othersFromMaint = Math.max(0, bldgShare - motorFromMaint);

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
      unit_name: unit ? getUnitDisplayName(unit, state.tenants) : inv.unit_name,
      unit_type: unit?.unit_type ?? inv.unit_type,
      floor: unit?.floor ?? inv.floor,
      tenant_name: tenant?.full_name ?? inv.tenant_name,
      whatsapp_phone: tenant?.whatsapp_phone ?? inv.whatsapp_phone,
      lease_type: leaseType,
      rent_amount: rentAmount,
      tenant_cleaning_fee: tenantCleaningFee,
      building_maintenance_total: bldgTotal,
      building_unit_count: occupiedCount,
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
      water_rate_custom: isWaterRateCustom,
      water_amount: waterAmount,
      carried_forward_balance: carriedForward,
      total_bill_value: totalBillValue,
      total_payable_to_owner: totalPayableToOwner,
      amount_paid: cappedPaid,
      balance_due: balanceDue,
      keb_account_id: unit
        ? formatUnitEbDisplay(unit.eb_rr_number, unit.eb_account_number)
        : inv.keb_account_id || '',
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
  const [authResolved, setAuthResolved] = useState<boolean>(!isSupabaseConfigured);
  const [session, setSession] = useState<AuthSession | null>(null);
  const [lockNotice, setLockNotice] = useState<string | null>(null);
  const [autoLockTimer, setAutoLockTimer] = useState<AutoLockTimerMode>(() =>
    loadAutoLockTimerMode()
  );
  const [dataset, setDataset] = useState<EstateDataset>(EMPTY_ESTATE_DATASET);
  const [hasLoadedFromSupabase, setHasLoadedFromSupabase] = useState(false);
  const [activeView, setActiveView] = useState<AppView>('dashboard');
  const [billingMonth, setBillingMonth] = useState<string>(() =>
    getDefaultBillingMonthKey()
  );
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

  // Supabase Cloud Sync & Toast State
  const [syncStatus, setSyncStatus] = useState<SyncStatus>(
    isSupabaseConfigured ? 'Syncing...' : 'Offline/Error'
  );
  const [isRefreshing, setIsRefreshing] = useState(false);
  const [feedbackBanner, setFeedbackBanner] = useState<{
    type: 'success' | 'error';
    message: string;
  } | null>(null);
  const pullFeedback = feedbackBanner?.message || null;

  // Settings & PWA Install Modal
  const [showSettingsModal, setShowSettingsModal] = useState(false);
  const [showInstallModal, setShowInstallModal] = useState(false);

  // BESCOM Daily Due Push Notification Permission Banner
  const [notifPermission, setNotifPermission] = useState<
    NotificationPermission | 'unsupported'
  >(() =>
    typeof window !== 'undefined' && 'Notification' in window
      ? Notification.permission
      : 'unsupported'
  );
  const [ebNotifBannerDismissed, setEbNotifBannerDismissed] = useState(false);

  const initialFetchDoneForUserRef = useRef<string | null>(null);
  const datasetRef = useRef(dataset);
  datasetRef.current = dataset;

  const upcomingEbDueItems = useMemo(
    () => (hasLoadedFromSupabase ? getUpcomingUnpaidEbDueItems(dataset) : []),
    [hasLoadedFromSupabase, dataset]
  );

  // Trigger daily BESCOM due push notifications (7 days prior until Due Date or Marked Paid)
  useEffect(() => {
    if (!hasLoadedFromSupabase || !session) return;
    void dispatchDailyEbDueNotifications(dataset).then((res) => {
      setNotifPermission(res.permission);
    });
  }, [hasLoadedFromSupabase, session, dataset]);

  useEffect(() => {
    if (!hasLoadedFromSupabase || !session) return;
    const timer = window.setInterval(() => {
      void dispatchDailyEbDueNotifications(datasetRef.current).then((res) => {
        setNotifPermission(res.permission);
      });
    }, 60 * 60 * 1000);
    return () => window.clearInterval(timer);
  }, [hasLoadedFromSupabase, session]);

  // Auto-dismiss success banners after 5s; keep error banners visible until dismissed
  useEffect(() => {
    if (!feedbackBanner || feedbackBanner.type === 'error') return;
    const id = window.setTimeout(() => {
      setFeedbackBanner((curr) =>
        curr && curr.type === 'success' ? null : curr
      );
    }, 5000);
    return () => window.clearTimeout(id);
  }, [feedbackBanner]);

  const handleRefreshFromSupabase = useCallback(
    async (options?: { silent?: boolean }) => {
      const silent = Boolean(options?.silent);
      if (!isSupabaseConfigured || !supabase) {
        setSyncStatus('Offline/Error');
        if (!silent) {
          setFeedbackBanner({
            type: 'error',
            message:
              'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.',
          });
        }
        return;
      }

      setIsRefreshing(true);
      if (!silent) {
        setFeedbackBanner(null);
      }
      setSyncStatus('Syncing...');

      try {
        const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
        if (sessionErr) {
          throw new Error(
            formatErrorMessage(sessionErr, 'Failed verifying active Supabase session.')
          );
        }
        if (!sessionData.session?.user) {
          throw new Error('Authentication required: sign in before fetching property data.');
        }

        const pulled = await fetchEstateDataFromSupabase();
        setDataset((prev) => ({
          properties: pulled.properties,
          units: pulled.units,
          tenants: pulled.tenants,
          houseMaintenanceBills: pulled.houseMaintenanceBills,
          utilityReadings: pulled.utilityReadings,
          invoices: pulled.invoices,
          expenses: pulled.expenses,
          goldLoans: pulled.goldLoans || [],
          chitFunds: pulled.chitFunds || [],
          familyCapital: pulled.familyCapital || [],
          leaseAllocations: pulled.leaseAllocations || [],
          settings: {
            ...DEFAULT_APP_SETTINGS,
            ...pulled.settings,
            auto_lock_timer: prev.settings.auto_lock_timer,
            last_synced_at: new Date().toISOString(),
          },
        }));
        setHasLoadedFromSupabase(true);
        setSyncStatus('Synced');
        if (!silent) {
          setFeedbackBanner({
            type: 'success',
            message: `Synced from Supabase: ${pulled.properties.length} properties, ${pulled.units.length} units, ${pulled.tenants.length} tenants, ${pulled.invoices.length} invoices.`,
          });
        }
      } catch (err) {
        setSyncStatus('Offline/Error');
        setFeedbackBanner({
          type: 'error',
          message: formatErrorMessage(
            err,
            'Could not sync data from Supabase. Check your schema and network.'
          ),
        });
      } finally {
        setIsRefreshing(false);
      }
    },
    []
  );

  const lockApp = useCallback((noticeMessage: unknown, alsoSignOutSupabase = false) => {
    savePersistedAuthSession(null);
    initialFetchDoneForUserRef.current = null;
    if (alsoSignOutSupabase) {
      setDataset(EMPTY_ESTATE_DATASET);
      setHasLoadedFromSupabase(false);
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

  // Wait for Supabase Auth session resolution (getSession + onAuthStateChange) before fetching data
  useEffect(() => {
    if (!supabase || !isSupabaseConfigured) {
      setAuthResolved(true);
      return;
    }

    let isMounted = true;
    let initialAuthHandled = false;

    const applySupabaseSession = (
      sbSession: {
        user: Parameters<typeof mapSupabaseUserToSession>[0];
        access_token?: string;
      } | null,
      options?: { isRecovery?: boolean; isExplicitAuthEvent?: boolean }
    ) => {
      if (!isMounted) return;
      if (!sbSession?.user) {
        initialFetchDoneForUserRef.current = null;
        savePersistedAuthSession(null);
        setSession(null);
        setDataset(EMPTY_ESTATE_DATASET);
        setHasLoadedFromSupabase(false);
        return;
      }

      if (!options?.isRecovery && !options?.isExplicitAuthEvent) {
        const lockCheck = evaluateSessionLockStatus(loadAutoLockTimerMode());
        if (lockCheck.locked) {
          savePersistedAuthSession(null);
          setSession(null);
          setHasLoadedFromSupabase(false);
          setLockNotice(lockCheck.reason || 'Session locked for security.');
          return;
        }
      }

      setSession((prev) => {
        if (prev && prev.userId === sbSession.user.id) {
          const updated: AuthSession = {
            ...prev,
            authToken: sbSession.access_token || prev.authToken,
          };
          savePersistedAuthSession(updated);
          return updated;
        }
        const restored = mapSupabaseUserToSession(
          sbSession.user,
          sbSession.access_token,
          'password'
        );
        savePersistedAuthSession(restored);
        return restored;
      });
      setLockNotice(null);

      if (options?.isRecovery) {
        setActiveView('profile');
        setFeedbackBanner({
          type: 'success',
          message: 'Password recovery verified — update your password below.',
        });
      }
    };

    const {
      data: { subscription },
    } = supabase.auth.onAuthStateChange((event, sbSession) => {
      if (!isMounted) return;

      if (event === 'SIGNED_OUT') {
        initialAuthHandled = true;
        applySupabaseSession(null);
        setAuthResolved(true);
        return;
      }

      if (event === 'PASSWORD_RECOVERY') {
        initialAuthHandled = true;
        applySupabaseSession(sbSession, { isRecovery: true });
        setAuthResolved(true);
        return;
      }

      if (event === 'INITIAL_SESSION') {
        initialAuthHandled = true;
        applySupabaseSession(sbSession);
        setAuthResolved(true);
        return;
      }

      if (event === 'SIGNED_IN') {
        initialAuthHandled = true;
        applySupabaseSession(sbSession, { isExplicitAuthEvent: true });
        setAuthResolved(true);
        return;
      }

      if (
        (event === 'TOKEN_REFRESHED' || event === 'USER_UPDATED') &&
        sbSession?.user
      ) {
        applySupabaseSession(sbSession, { isExplicitAuthEvent: true });
      }
    });

    void supabase.auth.getSession().then(({ data, error }) => {
      if (!isMounted) return;
      if (!initialAuthHandled) {
        initialAuthHandled = true;
        if (error) {
          setSyncStatus('Offline/Error');
          setLockNotice(
            formatErrorMessage(error, 'Failed checking active Supabase session.')
          );
        } else {
          applySupabaseSession(data.session);
        }
        setAuthResolved(true);
      }
    });

    return () => {
      isMounted = false;
      subscription.unsubscribe();
    };
  }, []);

  // Remove legacy localStorage dataset caches + device checks + deep-link query params
  useEffect(() => {
    try {
      localStorage.removeItem('srpk_service_account_json');
      localStorage.removeItem('srpk_hierarchy_estate_v5');
      localStorage.removeItem('srpk_hierarchy_estate_v4');
      localStorage.removeItem('srpk_hierarchy_estate_v3');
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

  // Fetch 100% of estate data from Supabase PostgreSQL ONLY after auth resolves with active session
  useEffect(() => {
    if (!authResolved || !session || !isSupabaseConfigured) return;
    if (initialFetchDoneForUserRef.current === session.userId) return;
    initialFetchDoneForUserRef.current = session.userId;
    void handleRefreshFromSupabase({ silent: true });
  }, [authResolved, session, handleRefreshFromSupabase]);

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
      setFeedbackBanner({
        type: 'success',
        message: `Biometric Quick Login enabled for ${session.fullName} on this device.`,
      });
    } else {
      setBiometricPromptFeedback(
        formatErrorMessage(
          'error' in res ? res.error : res,
          'Biometric enrollment failed.'
        )
      );
    }
  };

  // Helper to run verified Supabase mutations: wait for DB response BEFORE updating React state
  const runVerifiedMutation = async <T,>(
    task: () => Promise<T>,
    options: {
      fallbackError: string;
      successMessage?: string;
    }
  ): Promise<{ ok: true; result: T } | { ok: false }> => {
    if (!isSupabaseConfigured || !supabase) {
      const msg =
        'Supabase is not configured. Add VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY.';
      setSyncStatus('Offline/Error');
      setFeedbackBanner({ type: 'error', message: msg });
      return { ok: false };
    }

    setSyncStatus('Syncing...');
    try {
      const { data: sessionData, error: sessionErr } = await supabase.auth.getSession();
      if (sessionErr) {
        throw new Error(
          formatErrorMessage(sessionErr, 'Failed verifying authentication session.')
        );
      }
      if (!sessionData.session?.user) {
        throw new Error(
          'Your Supabase login session has expired. Please sign in again to save changes.'
        );
      }

      const result = await task();
      setSyncStatus('Synced');
      setDataset((prev) => ({
        ...prev,
        settings: { ...prev.settings, last_synced_at: new Date().toISOString() },
      }));
      if (options.successMessage) {
        setFeedbackBanner({ type: 'success', message: options.successMessage });
      }
      return { ok: true, result };
    } catch (err) {
      setSyncStatus('Offline/Error');
      setFeedbackBanner({
        type: 'error',
        message: formatErrorMessage(err, options.fallbackError),
      });
      return { ok: false };
    }
  };

  // Seed Sample Properties, Units, Tenants & Expenses into Supabase on explicit admin button click
  const handleSeedSampleData = async (): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => {
        for (const house of INITIAL_ESTATE_DATASET.properties) {
          await upsertHouseOnlyToSupabase(house);
        }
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
            INITIAL_ESTATE_DATASET.units,
            INITIAL_ESTATE_DATASET.properties
          );
        }
        await handleRefreshFromSupabase({ silent: true });
      },
      {
        fallbackError: 'Failed seeding sample properties into Supabase.',
        successMessage: 'Sample properties, units, and tenants saved to Supabase.',
      }
    );
    return res.ok;
  };

  // OLTP Mutation Handlers — Properties (Houses ONLY; never auto-create units)
  const handleSaveProperty = async (
    property: PropertyHouse,
    isNew: boolean
  ): Promise<boolean> => {
    const prevState = datasetRef.current;
    const childUnits = prevState.units.filter(
      (u) => u.property_id === property.property_id
    );

    const res = await runVerifiedMutation(
      async () => {
        const savedHouse = await upsertHouseOnlyToSupabase(property);
        const savedUnits: Unit[] = [];

        if (childUnits.length > 0) {
          for (const u of childUnits) {
            const saved = await upsertPropertyToSupabase(
              { ...u, address: savedHouse.address },
              savedHouse
            );
            savedUnits.push({
              ...saved.unit,
              default_unit_name: getUnitOriginalName(u) || saved.unit.default_unit_name,
            });
          }
        }

        const nextProperties = isNew
          ? [
              ...prevState.properties.filter(
                (p) => p.property_id !== savedHouse.property_id
              ),
              savedHouse,
            ]
          : prevState.properties.map((p) =>
              p.property_id === property.property_id ? savedHouse : p
            );

        const savedUnitMap = new Map(savedUnits.map((u) => [u.unit_id, u]));
        const nextUnits =
          childUnits.length === 0
            ? prevState.units
            : prevState.units.map((u) => savedUnitMap.get(u.unit_id) ?? u);

        const tempState: EstateDataset = {
          ...prevState,
          properties: nextProperties,
          units: nextUnits,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => inv.property_id === savedHouse.property_id
        );

        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return { nextProperties, nextUnits, nextInvoices };
      },
      {
        fallbackError: 'Failed saving property to Supabase.',
        successMessage: `House "${property.property_name}" saved to Supabase.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      properties: res.result.nextProperties,
      units: res.result.nextUnits,
      invoices: res.result.nextInvoices,
    }));
    return true;
  };

  const handleDeleteProperty = async (propertyId: string): Promise<boolean> => {
    const prevState = datasetRef.current;
    const removedUnits = prevState.units.filter(
      (u) => u.property_id === propertyId
    );

    const res = await runVerifiedMutation(
      async () => {
        const deletedUnitIds = new Set<string>();
        for (const u of removedUnits) {
          const deletedId = await deletePropertyFromSupabase(u.unit_id);
          deletedUnitIds.add(deletedId);
        }
        await deleteHouseOnlyFromSupabase(propertyId);
        return deletedUnitIds;
      },
      {
        fallbackError: 'Failed deleting property from Supabase.',
        successMessage: 'House deleted from Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      properties: prev.properties.filter((p) => p.property_id !== propertyId),
      units: prev.units.filter(
        (u) => u.property_id !== propertyId && !res.result.has(u.unit_id)
      ),
    }));
    if (selectedPropertyId === propertyId) {
      setSelectedPropertyId('ALL');
    }
    return true;
  };

  // OLTP Mutation Handlers — Child Units
  const handleSaveUnit = async (unit: Unit, isNew: boolean): Promise<boolean> => {
    const prevState = datasetRef.current;
    const parentHouse = prevState.properties.find(
      (p) => p.property_id === unit.property_id
    );
    const originalName = (unit.default_unit_name || unit.unit_name).trim();
    const normalizedUnit: Unit = {
      ...unit,
      unit_name: originalName,
      default_unit_name: originalName,
      base_rent: 0,
      security_deposit: 0,
      status: isNew ? 'VACANT' : unit.status,
      current_tenant_id: isNew ? null : unit.current_tenant_id,
    };

    const res = await runVerifiedMutation(
      async () => {
        const { unit: savedUnit, house: savedHouse } =
          await upsertPropertyToSupabase(normalizedUnit, parentHouse);

        const nextUnits = isNew
          ? [
              ...prevState.units.filter((u) => u.unit_id !== savedUnit.unit_id),
              savedUnit,
            ]
          : prevState.units.map((u) =>
              u.unit_id === savedUnit.unit_id ? savedUnit : u
            );
        const nextProperties = prevState.properties.some(
          (p) => p.property_id === savedHouse.property_id
        )
          ? prevState.properties.map((p) =>
              p.property_id === savedHouse.property_id
                ? {
                    ...p,
                    ...savedHouse,
                    common_eb_rr_number:
                      p.common_eb_rr_number || savedHouse.common_eb_rr_number,
                    total_floors: Math.max(p.total_floors, savedHouse.total_floors),
                  }
                : p
            )
          : [...prevState.properties, savedHouse];

        const tempState: EstateDataset = {
          ...prevState,
          properties: nextProperties,
          units: nextUnits,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => inv.property_id === savedUnit.property_id
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return { nextProperties, nextUnits, nextInvoices, savedUnit };
      },
      {
        fallbackError: 'Failed saving unit to Supabase.',
        successMessage: `Unit "${originalName}" saved to Supabase.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      properties: res.result.nextProperties,
      units: res.result.nextUnits,
      invoices: res.result.nextInvoices,
    }));
    return true;
  };

  const handleDeleteUnit = async (unitId: string): Promise<boolean> => {
    const prevState = datasetRef.current;
    const existing = prevState.units.find((u) => u.unit_id === unitId);

    const res = await runVerifiedMutation(
      async () => {
        const deletedId = await deletePropertyFromSupabase(unitId);
        const nextUnits = prevState.units.filter((u) => u.unit_id !== deletedId);
        const tempState: EstateDataset = { ...prevState, units: nextUnits };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => Boolean(existing && inv.property_id === existing.property_id)
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );
        return { nextUnits, nextInvoices };
      },
      {
        fallbackError: 'Failed deleting unit from Supabase.',
        successMessage: 'Unit deleted from Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      units: res.result.nextUnits,
      invoices: res.result.nextInvoices,
    }));
    return true;
  };

  // OLTP Mutation Handlers — Tenant Onboarding, Profile Edits & Move-Out
  const handleCompleteOnboarding = async (payload: {
    tenant: TenantRecord;
    unitUpdate: Unit;
  }): Promise<boolean> => {
    const prevState = datasetRef.current;
    const parentHouse = prevState.properties.find(
      (p) => p.property_id === payload.unitUpdate.property_id
    );
    const originalName = getUnitOriginalName(payload.unitUpdate);
    const unitPayload: Unit = {
      ...payload.unitUpdate,
      unit_name: originalName || payload.unitUpdate.unit_name,
      default_unit_name: originalName || payload.unitUpdate.unit_name,
      status: 'OCCUPIED',
      current_tenant_id: payload.tenant.id,
    };

    const res = await runVerifiedMutation(
      async () => {
        const { unit: savedUnit } = await upsertPropertyToSupabase(
          unitPayload,
          parentHouse
        );
        const { tenant: savedTenant, unitStatus } =
          await upsertTenantToSupabase(payload.tenant);
        const syncedUnit: Unit = {
          ...savedUnit,
          status: unitStatus,
          current_tenant_id: savedTenant.id,
        };

        const nextTenants = [
          savedTenant,
          ...prevState.tenants.filter((t) => t.id !== savedTenant.id),
        ];
        const nextUnits = prevState.units.map((u) =>
          u.unit_id === syncedUnit.unit_id ? syncedUnit : u
        );
        const tempState: EstateDataset = {
          ...prevState,
          tenants: nextTenants,
          units: nextUnits,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => inv.property_id === syncedUnit.property_id
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return { nextTenants, nextUnits, nextInvoices };
      },
      {
        fallbackError: 'Failed onboarding tenant in Supabase.',
        successMessage: `${payload.tenant.full_name} onboarded to ${originalName || payload.unitUpdate.unit_name}.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      tenants: res.result.nextTenants,
      units: res.result.nextUnits,
      invoices: res.result.nextInvoices,
    }));
    return true;
  };

  const handleUpdateTenant = async (
    updatedTenant: TenantRecord
  ): Promise<boolean> => {
    const prevState = datasetRef.current;
    const currentCycleMonth = getDefaultBillingMonthKey();

    const res = await runVerifiedMutation(
      async () => {
        const { tenant: savedTenant } = await upsertTenantToSupabase(updatedTenant);
        const nextTenants = prevState.tenants.map((t) =>
          t.id === savedTenant.id ? savedTenant : t
        );

        const protectedMonthKeys = new Set(
          prevState.invoices
            .filter((inv) => isInvoiceProtectedFromAutoSync(inv, currentCycleMonth))
            .map((inv) => `${inv.unit_id}::${inv.billing_month}`)
        );

        const normalizedTenantRate = normalizeWaterRate(
          savedTenant.water_charge,
          Boolean(savedTenant.water_rate_custom),
          DEFAULT_WATER_RATE
        );

        const changedReadings: UtilityReading[] = [];
        prevState.utilityReadings.forEach((r) => {
          if (r.unit_id !== savedTenant.unit_id) return;
          if (r.billing_month < currentCycleMonth) return;
          if (protectedMonthKeys.has(`${r.unit_id}::${r.billing_month}`)) return;
          const nextWaterAmount = Math.round(
            r.net_consumption * normalizedTenantRate
          );
          if (
            r.water_rate === normalizedTenantRate &&
            r.water_bill_amount === nextWaterAmount &&
            Boolean(r.water_rate_custom) === Boolean(savedTenant.water_rate_custom)
          ) {
            return;
          }
          changedReadings.push({
            ...r,
            water_rate: normalizedTenantRate,
            water_rate_custom: Boolean(savedTenant.water_rate_custom),
            water_bill_amount: nextWaterAmount,
          });
        });

        const savedReadings =
          changedReadings.length > 0
            ? await upsertUtilityReadingsToSupabase(changedReadings, nextTenants)
            : [];
        const savedReadingMap = new Map(
          savedReadings.map((r) => [`${r.unit_id}::${r.billing_month}`, r])
        );
        const nextReadings = prevState.utilityReadings.map(
          (r) => savedReadingMap.get(`${r.unit_id}::${r.billing_month}`) ?? r
        );

        const tempState: EstateDataset = {
          ...prevState,
          tenants: nextTenants,
          utilityReadings: nextReadings,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => inv.property_id === savedTenant.property_id
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return {
          nextTenants,
          nextReadings,
          nextInvoices,
          syncedCount: savedInvoices.length,
        };
      },
      {
        fallbackError: 'Failed updating tenant in Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      tenants: res.result.nextTenants,
      utilityReadings: res.result.nextReadings,
      invoices: res.result.nextInvoices,
    }));
    setFeedbackBanner({
      type: 'success',
      message:
        res.result.syncedCount > 0
          ? `Updated ${updatedTenant.full_name} and synced ${res.result.syncedCount} unpaid/upcoming bill(s).`
          : `Saved changes for ${updatedTenant.full_name} in Supabase.`,
    });
    return true;
  };

  const handleCompleteMoveOut = async (payload: {
    tenantId: string;
    unitId: string;
    move_out_date: string;
    deductions: DeductionRow[];
    final_refundable_amount: number;
  }): Promise<boolean> => {
    const prevState = datasetRef.current;
    const targetTenant = prevState.tenants.find((t) => t.id === payload.tenantId);
    const targetUnit = prevState.units.find((u) => u.unit_id === payload.unitId);
    const parentHouse = targetUnit
      ? prevState.properties.find((p) => p.property_id === targetUnit.property_id)
      : undefined;

    const res = await runVerifiedMutation(
      async () => {
        if (!targetTenant) {
          throw new Error('Selected tenant record could not be found.');
        }
        const tenantDraft: TenantRecord = {
          ...targetTenant,
          is_active: false,
          move_out_date: payload.move_out_date,
          deductions: payload.deductions,
          final_refundable_amount: payload.final_refundable_amount,
        };
        const { tenant: savedTenant, unitStatus } =
          await upsertTenantToSupabase(tenantDraft);

        let savedUnit: Unit | null = null;
        if (targetUnit) {
          const originalName = getUnitOriginalName(targetUnit);
          const unitDraft: Unit = {
            ...targetUnit,
            unit_name: originalName || targetUnit.unit_name,
            default_unit_name: originalName || targetUnit.unit_name,
            status: 'VACANT',
            current_tenant_id: null,
          };
          const unitRes = await upsertPropertyToSupabase(unitDraft, parentHouse);
          savedUnit = {
            ...unitRes.unit,
            status: unitStatus,
            current_tenant_id: null,
          };
        }
        const nextTenants = prevState.tenants.map((t) =>
          t.id === savedTenant.id ? savedTenant : t
        );
        const nextUnits = savedUnit
          ? prevState.units.map((u) =>
              u.unit_id === savedUnit?.unit_id ? savedUnit : u
            )
          : prevState.units;

        const tempState: EstateDataset = {
          ...prevState,
          tenants: nextTenants,
          units: nextUnits,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => Boolean(targetUnit && inv.property_id === targetUnit.property_id)
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return { nextTenants, nextUnits, nextInvoices };
      },
      {
        fallbackError: 'Failed saving move-out settlement to Supabase.',
        successMessage: `${targetTenant?.full_name || 'Tenant'} moved out and unit marked VACANT.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      tenants: res.result.nextTenants,
      units: res.result.nextUnits,
      invoices: res.result.nextInvoices,
    }));
    return true;
  };

  // OLTP Mutation Handlers — Building Maintenance (1 bill per property per month)
  const handleSaveHouseMaintenanceBill = async (
    bill: HouseMaintenanceBill,
    _isEdit: boolean
  ): Promise<boolean> => {
    const prevState = datasetRef.current;
    const houseUnitIds = prevState.units
      .filter((u) => u.property_id === bill.property_id)
      .map((u) => u.unit_id);

    const res = await runVerifiedMutation(
      async () => {
        if (houseUnitIds.length === 0) {
          throw new Error(
            'Add at least one unit under this house before saving building maintenance to Supabase.'
          );
        }

        const savedBill = await upsertMaintenanceBillToSupabase(
          bill,
          houseUnitIds[0],
          houseUnitIds
        );

        const nextBills = [
          savedBill,
          ...prevState.houseMaintenanceBills.filter(
            (m) =>
              m.id !== savedBill.id &&
              !(
                m.property_id === savedBill.property_id &&
                m.billing_month === savedBill.billing_month
              )
          ),
        ];

        const tempState: EstateDataset = {
          ...prevState,
          houseMaintenanceBills: nextBills,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) =>
            inv.property_id === savedBill.property_id &&
            inv.billing_month === savedBill.billing_month,
          savedBill.billing_month
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return { nextBills, nextInvoices, syncedCount: savedInvoices.length };
      },
      {
        fallbackError: 'Failed saving maintenance bill to Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      houseMaintenanceBills: res.result.nextBills,
      invoices: res.result.nextInvoices,
    }));
    setFeedbackBanner({
      type: 'success',
      message:
        res.result.syncedCount > 0
          ? `Maintenance bill saved and synced to ${res.result.syncedCount} unpaid/upcoming invoice(s).`
          : 'Maintenance bill saved to Supabase.',
    });
    return true;
  };

  // OLTP Mutation Handlers — Utility Meter Readings & EB
  const handleSaveUtilityReading = async (
    reading: UtilityReading,
    _isNew: boolean,
    options?: { silent?: boolean }
  ): Promise<boolean> => {
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () => {
        const [savedReading] = await upsertUtilityReadingsToSupabase(
          [reading],
          prevState.tenants
        );
        if (!savedReading) {
          throw new Error('Supabase did not return the saved utility reading.');
        }

        const nextUnits = prevState.units.map((u) =>
          u.unit_id === savedReading.unit_id
            ? {
                ...u,
                last_water_reading_1: savedReading.curr_reading_1,
                last_water_reading_2: savedReading.curr_reading_2,
              }
            : u
        );

        const nextReadings = [
          savedReading,
          ...prevState.utilityReadings.filter(
            (r) =>
              r.id !== savedReading.id &&
              !(
                r.unit_id === savedReading.unit_id &&
                r.billing_month === savedReading.billing_month
              )
          ),
        ];

        const tempState: EstateDataset = {
          ...prevState,
          units: nextUnits,
          utilityReadings: nextReadings,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) =>
            inv.unit_id === savedReading.unit_id &&
            inv.billing_month === savedReading.billing_month,
          savedReading.billing_month
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return {
          nextUnits,
          nextReadings,
          nextInvoices,
          syncedCount: savedInvoices.length,
        };
      },
      {
        fallbackError: 'Failed saving utility reading to Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      units: res.result.nextUnits,
      utilityReadings: res.result.nextReadings,
      invoices: res.result.nextInvoices,
    }));
    if (!options?.silent) {
      setFeedbackBanner({
        type: 'success',
        message:
          res.result.syncedCount > 0
            ? `Meter reading saved and synced to ${res.result.syncedCount} unpaid/upcoming invoice(s).`
            : 'Meter reading saved to Supabase.',
      });
    }
    return true;
  };

  const handleSaveUtilityReadingsBatch = async (
    readings: UtilityReading[]
  ): Promise<boolean> => {
    if (readings.length === 0) return true;
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () => {
        const savedReadings = await upsertUtilityReadingsToSupabase(
          readings,
          prevState.tenants
        );
        const savedByUnitId = new Map<string, UtilityReading>();
        savedReadings.forEach((r) => savedByUnitId.set(r.unit_id, r));

        const nextUnits = prevState.units.map((u) => {
          const r = savedByUnitId.get(u.unit_id);
          if (!r) return u;
          return {
            ...u,
            last_water_reading_1: r.curr_reading_1,
            last_water_reading_2: r.curr_reading_2,
          };
        });

        const replacedKeys = new Set(
          savedReadings.map((r) => `${r.unit_id}::${r.billing_month}`)
        );
        const replacedIds = new Set(savedReadings.map((r) => r.id));
        const retainedReadings = prevState.utilityReadings.filter(
          (r) =>
            !replacedIds.has(r.id) &&
            !replacedKeys.has(`${r.unit_id}::${r.billing_month}`)
        );
        const nextReadings = [...savedReadings, ...retainedReadings];

        const tempState: EstateDataset = {
          ...prevState,
          units: nextUnits,
          utilityReadings: nextReadings,
        };
        const oldestBatchMonth = savedReadings.reduce(
          (minM, r) => (r.billing_month < minM ? r.billing_month : minM),
          savedReadings[0]?.billing_month || getDefaultBillingMonthKey()
        );
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) => replacedKeys.has(`${inv.unit_id}::${inv.billing_month}`),
          oldestBatchMonth
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = tempState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );

        return {
          nextUnits,
          nextReadings,
          nextInvoices,
          savedCount: savedReadings.length,
          syncedCount: savedInvoices.length,
        };
      },
      {
        fallbackError: 'Failed saving utility readings batch to Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      units: res.result.nextUnits,
      utilityReadings: res.result.nextReadings,
      invoices: res.result.nextInvoices,
    }));
    setFeedbackBanner({
      type: 'success',
      message:
        res.result.syncedCount > 0
          ? `Saved ${res.result.savedCount} reading(s) and synced ${res.result.syncedCount} unpaid/upcoming bill(s).`
          : `Saved ${res.result.savedCount} meter reading(s) to Supabase.`,
    });
    return true;
  };

  // OLTP Mutation Handlers — Invoices (with Supabase duplicate guard & verified insert)
  const handleCreateInvoice = async (invoice: InvoiceRecord): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => insertInvoiceToSupabase(invoice),
      {
        fallbackError: 'Failed creating invoice in Supabase.',
        successMessage: `Invoice ${invoice.invoice_number} saved to Supabase.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      invoices: [
        res.result,
        ...prev.invoices.filter((i) => i.id !== res.result.id),
      ],
    }));
    return true;
  };

  const handleUpdateInvoice = async (
    updatedInvoice: InvoiceRecord,
    paymentEvent?: InvoicePaymentEventInput | null
  ): Promise<boolean> => {
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () => {
        const savedPrimary = paymentEvent
          ? await recordInvoicePaymentAndUpdateToSupabase(
              updatedInvoice,
              paymentEvent
            )
          : await upsertInvoiceToSupabase(updatedInvoice);
        const nextInvoicesRaw = prevState.invoices.map((inv) =>
          inv.id === savedPrimary.id ? savedPrimary : inv
        );
        const tempState: EstateDataset = {
          ...prevState,
          invoices: nextInvoicesRaw,
        };
        const { updatedInvoices } = recalculateOpenInvoices(
          tempState,
          (inv) =>
            inv.tenant_id === savedPrimary.tenant_id &&
            inv.billing_month > savedPrimary.billing_month
        );
        const savedSubsequent: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedSubsequent.push(await upsertInvoiceToSupabase(inv));
        }
        const savedSubMap = new Map(savedSubsequent.map((i) => [i.id, i]));
        return nextInvoicesRaw.map((inv) => savedSubMap.get(inv.id) ?? inv);
      },
      {
        fallbackError: 'Failed updating invoice status in Supabase.',
        successMessage: `Invoice ${updatedInvoice.invoice_number} updated in Supabase.`,
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      invoices: res.result,
    }));
    return true;
  };

  const handleSyncUnpaidInvoices = async (
    targetMonth: string,
    propertyId: string
  ): Promise<number | false> => {
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () => {
        const { updatedInvoices } = recalculateOpenInvoices(
          prevState,
          (inv) =>
            inv.billing_month === targetMonth &&
            (propertyId === 'ALL' || inv.property_id === propertyId),
          targetMonth
        );
        const savedInvoices: InvoiceRecord[] = [];
        for (const inv of updatedInvoices) {
          savedInvoices.push(await upsertInvoiceToSupabase(inv));
        }
        const savedInvMap = new Map(savedInvoices.map((i) => [i.id, i]));
        const nextInvoices = prevState.invoices.map(
          (i) => savedInvMap.get(i.id) ?? i
        );
        return { nextInvoices, syncedCount: savedInvoices.length };
      },
      {
        fallbackError:
          'Failed syncing unpaid invoices with latest utility and maintenance readings.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      invoices: res.result.nextInvoices,
    }));
    setFeedbackBanner({
      type: 'success',
      message:
        res.result.syncedCount > 0
          ? `Synced ${res.result.syncedCount} unpaid invoice(s) for ${formatBillingMonthLabel(
              targetMonth
            )}.`
          : `All unpaid invoices for ${formatBillingMonthLabel(
              targetMonth
            )} are already up to date.`,
    });
    return res.result.syncedCount;
  };

  // OLTP Mutation Handlers — Expenses
  const handleAddExpensesBatch = async (
    newExpenses: ExpenseRecord[]
  ): Promise<boolean> => {
    if (newExpenses.length === 0) return true;
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () =>
        upsertExpensesToSupabase(
          newExpenses,
          prevState.units,
          prevState.properties
        ),
      {
        fallbackError: 'Failed saving expenses to Supabase.',
        successMessage: `Saved ${newExpenses.length} expense(s) to Supabase.`,
      }
    );

    if (!res.ok) return false;
    const savedIds = new Set(res.result.map((e) => e.id));
    setDataset((prev) => ({
      ...prev,
      expenses: [
        ...res.result,
        ...(prev.expenses || []).filter((e) => !savedIds.has(e.id)),
      ],
    }));
    return true;
  };

  const handleUpdateExpense = async (updated: ExpenseRecord): Promise<boolean> => {
    const prevState = datasetRef.current;

    const res = await runVerifiedMutation(
      async () => {
        const [saved] = await upsertExpensesToSupabase(
          [updated],
          prevState.units,
          prevState.properties
        );
        if (!saved) {
          throw new Error('Supabase did not return the updated expense record.');
        }
        return saved;
      },
      {
        fallbackError: 'Failed updating expense in Supabase.',
        successMessage: 'Expense updated in Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      expenses: (prev.expenses || []).map((exp) =>
        exp.id === res.result.id ? res.result : exp
      ),
    }));
    return true;
  };

  const handleDeleteExpense = async (expenseId: string): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => deleteExpenseFromSupabase(expenseId),
      {
        fallbackError: 'Failed deleting expense from Supabase.',
        successMessage: 'Expense deleted from Supabase.',
      }
    );

    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      expenses: (prev.expenses || []).filter((exp) => exp.id !== res.result),
    }));
    return true;
  };

  // OLTP Mutation Handlers — Debt & Capital (Gold Loans, Chits, Family Capital, Lease Allocations)
  const handleSaveGoldLoan = async (loan: GoldLoanRecord): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => upsertGoldLoanToSupabase(loan),
      {
        fallbackError: 'Failed saving gold loan to Supabase.',
        successMessage: 'Gold loan saved to Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      goldLoans: [
        res.result,
        ...(prev.goldLoans || []).filter((g) => g.id !== res.result.id),
      ],
    }));
    return true;
  };

  const handleDeleteGoldLoan = async (loanId: string): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => deleteGoldLoanFromSupabase(loanId),
      {
        fallbackError: 'Failed deleting gold loan from Supabase.',
        successMessage: 'Gold loan deleted from Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      goldLoans: (prev.goldLoans || []).filter((g) => g.id !== res.result),
    }));
    return true;
  };

  const handleSaveChitFund = async (chit: ChitFundRecord): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => upsertChitFundToSupabase(chit),
      {
        fallbackError: 'Failed saving chit fund to Supabase.',
        successMessage: 'Chit fund saved to Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      chitFunds: [
        res.result,
        ...(prev.chitFunds || []).filter((c) => c.id !== res.result.id),
      ],
    }));
    return true;
  };

  const handleDeleteChitFund = async (chitId: string): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => deleteChitFundFromSupabase(chitId),
      {
        fallbackError: 'Failed deleting chit fund from Supabase.',
        successMessage: 'Chit fund deleted from Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      chitFunds: (prev.chitFunds || []).filter((c) => c.id !== res.result),
    }));
    return true;
  };

  const handleSaveFamilyCapital = async (
    record: FamilyCapitalRecord
  ): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => upsertFamilyCapitalToSupabase(record),
      {
        fallbackError: 'Failed saving family capital entry to Supabase.',
        successMessage: 'Capital entry saved to Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      familyCapital: [
        res.result,
        ...(prev.familyCapital || []).filter((f) => f.id !== res.result.id),
      ],
    }));
    return true;
  };

  const handleDeleteFamilyCapital = async (itemId: string): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => deleteFamilyCapitalFromSupabase(itemId),
      {
        fallbackError: 'Failed deleting family capital entry from Supabase.',
        successMessage: 'Capital entry deleted from Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      familyCapital: (prev.familyCapital || []).filter((f) => f.id !== res.result),
    }));
    return true;
  };

  const handleSaveLeaseAllocation = async (
    allocation: LeaseAllocationRecord
  ): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => upsertLeaseAllocationToSupabase(allocation),
      {
        fallbackError: 'Failed saving lease purpose allocation to Supabase.',
        successMessage: 'Lease deposit purpose saved to Supabase.',
      }
    );
    if (!res.ok) return false;
    setDataset((prev) => ({
      ...prev,
      leaseAllocations: [
        res.result,
        ...(prev.leaseAllocations || []).filter(
          (a) => a.tenant_id !== res.result.tenant_id
        ),
      ],
    }));
    return true;
  };

  const handleSaveSettings = async (nextSettings: AppSettings): Promise<boolean> => {
    const res = await runVerifiedMutation(
      async () => saveAppSettingsToSupabase(nextSettings),
      {
        fallbackError: 'Failed saving settings to Supabase.',
        successMessage: 'Settings saved to Supabase.',
      }
    );

    if (!res.ok) return false;
    if (isValidAutoLockMode(nextSettings.auto_lock_timer)) {
      saveAutoLockTimerMode(nextSettings.auto_lock_timer);
      setAutoLockTimer(nextSettings.auto_lock_timer);
    }
    setDataset((prev) => ({
      ...prev,
      settings: {
        ...res.result,
        auto_lock_timer: nextSettings.auto_lock_timer,
      },
    }));
    return true;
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
    const extra: string[] = [billingMonth];
    dataset.invoices.forEach((inv) => {
      if (inv.billing_month) extra.push(inv.billing_month);
    });
    (dataset.expenses || []).forEach((exp) => {
      if (exp.month) extra.push(exp.month);
    });
    return getRecentBillingMonthOptions(extra, 6);
  }, [dataset.invoices, dataset.expenses, billingMonth]);

  if (!authResolved) {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex flex-col items-center justify-center px-6 text-center text-[#0f172a]">
        <div className="rounded-3xl border border-slate-200 bg-white px-7 py-6 shadow-sm flex flex-col items-center gap-3 max-w-sm w-full">
          <Loader2 className="w-7 h-7 text-[#489E44] animate-spin" />
          <div className="text-sm font-bold">Checking Supabase Session...</div>
          <p className="text-xs text-slate-500">
            Verifying your authenticated session before loading property records.
          </p>
        </div>
      </div>
    );
  }

  if (!session) {
    return (
      <LoginGate
        lockNotice={lockNotice}
        onDismissNotice={() => setLockNotice(null)}
        onAuthenticated={(nextSession) => void handleAuthenticated(nextSession)}
      />
    );
  }

  if (isSupabaseConfigured && !hasLoadedFromSupabase && isRefreshing) {
    return (
      <div className="min-h-screen w-full bg-slate-50 flex flex-col items-center justify-center px-6 text-center text-[#0f172a]">
        <div className="rounded-3xl border border-slate-200 bg-white px-7 py-6 shadow-sm flex flex-col items-center gap-3 max-w-sm w-full">
          <Loader2 className="w-7 h-7 text-[#489E44] animate-spin" />
          <div className="text-sm font-bold">Loading Estate Data...</div>
          <p className="text-xs text-slate-500">
            Fetching properties, tenants, utility readings, maintenance, and invoices from Supabase.
          </p>
        </div>
      </div>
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
    'debt-capital': 'Capital, Debt & Investments',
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
            expenses={dataset.expenses || []}
            billingMonth={billingMonth}
            selectedPropertyId={selectedPropertyId}
            ownerWhatsappPhone={dataset.settings.owner_whatsapp_phone}
            onChangeSelectedPropertyId={setSelectedPropertyId}
            onChangeBillingMonth={setBillingMonth}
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
            tenants={dataset.tenants}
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
            houseMaintenanceBills={dataset.houseMaintenanceBills}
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
            onSyncUnpaidInvoices={handleSyncUnpaidInvoices}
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

        {activeView === 'debt-capital' && (
          <DebtCapitalView
            properties={dataset.properties}
            units={dataset.units}
            tenants={dataset.tenants}
            invoices={dataset.invoices}
            expenses={dataset.expenses || []}
            billingMonth={billingMonth}
            goldLoans={dataset.goldLoans || []}
            chitFunds={dataset.chitFunds || []}
            familyCapital={dataset.familyCapital || []}
            leaseAllocations={dataset.leaseAllocations || []}
            onBack={() => setActiveView('dashboard')}
            onSaveGoldLoan={handleSaveGoldLoan}
            onDeleteGoldLoan={handleDeleteGoldLoan}
            onSaveChitFund={handleSaveChitFund}
            onDeleteChitFund={handleDeleteChitFund}
            onSaveFamilyCapital={handleSaveFamilyCapital}
            onDeleteFamilyCapital={handleDeleteFamilyCapital}
            onSaveLeaseAllocation={handleSaveLeaseAllocation}
            onAddExpense={(exp) => handleAddExpensesBatch([exp])}
            isReadOnly={isReadOnly}
            createdByLabel={session.fullName || session.username || 'Owner'}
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

  const syncNotificationBanner = feedbackBanner && !showSettingsModal && (
    <div
      role={feedbackBanner.type === 'error' ? 'alert' : 'status'}
      className={`${
        feedbackBanner.type === 'error'
          ? 'fixed bottom-20 left-3 right-3 sm:left-auto sm:bottom-6 sm:right-6 sm:max-w-md z-50 rounded-2xl border-rose-300 bg-rose-50 text-rose-900 shadow-lg'
          : `${
              isDesktopLayout ? 'rounded-2xl' : 'mx-3 mt-3 rounded-2xl'
            } border-emerald-200 bg-emerald-50 text-[#3E8E41]`
      } border px-3.5 py-2.5 flex items-start justify-between gap-2.5 text-xs font-semibold print:hidden`}
    >
      {feedbackBanner.type === 'error' ? (
        <AlertTriangle className="w-4 h-4 text-rose-600 shrink-0 mt-0.5" />
      ) : (
        <CheckCircle2 className="w-4 h-4 text-[#489E44] shrink-0 mt-0.5" />
      )}
      <span className="min-w-0 flex-1 break-words leading-relaxed">
        {safeUiText(feedbackBanner.message)}
      </span>
      <button
        type="button"
        onClick={() => setFeedbackBanner(null)}
        className={`p-1 rounded-lg cursor-pointer shrink-0 ${
          feedbackBanner.type === 'error'
            ? 'hover:bg-rose-100 text-rose-700'
            : 'hover:bg-emerald-100 text-[#3E8E41]'
        }`}
        aria-label="Dismiss notification"
      >
        <X className="w-3.5 h-3.5" />
      </button>
    </div>
  );

  const ebDueReminderBanner =
    upcomingEbDueItems.length > 0 &&
    notifPermission === 'default' &&
    !ebNotifBannerDismissed && (
      <div
        className={`${
          isDesktopLayout ? 'rounded-2xl' : 'mx-3 mt-3 rounded-2xl'
        } border border-amber-200 bg-amber-50 px-4 py-3 shadow-xs flex flex-wrap items-center justify-between gap-3 print:hidden`}
      >
        <div className="flex items-start gap-2.5 min-w-0 flex-1">
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-xl bg-amber-100 text-amber-800">
            <Bell className="w-4 h-4" />
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-amber-950">
              {upcomingEbDueItems.length} BESCOM Bill
              {upcomingEbDueItems.length === 1 ? '' : 's'} Due Within 7 Days
            </div>
            <p className="text-[11px] text-amber-800 mt-0.5 truncate">
              {upcomingEbDueItems[0].message}
            </p>
          </div>
        </div>
        <div className="flex items-center gap-2 shrink-0">
          <button
            type="button"
            onClick={() => setEbNotifBannerDismissed(true)}
            className="rounded-xl border border-amber-200 bg-white px-3 py-1.5 text-[11px] font-semibold text-amber-900 hover:bg-amber-100/60 cursor-pointer"
          >
            Dismiss
          </button>
          <button
            type="button"
            onClick={() => {
              void requestEbNotificationPermission().then((perm) => {
                setNotifPermission(perm);
                if (perm === 'granted') {
                  void dispatchDailyEbDueNotifications(datasetRef.current, true);
                }
              });
            }}
            className="inline-flex items-center gap-1 rounded-xl bg-amber-600 px-3 py-1.5 text-[11px] font-bold text-white hover:bg-amber-700 cursor-pointer"
          >
            <Bell className="w-3.5 h-3.5" />
            <span>Enable Daily Reminders</span>
          </button>
        </div>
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
              {ebDueReminderBanner}
              {syncNotificationBanner}
              {mainViewContent}
            </main>
          </div>
        </div>
      ) : (
        <div className="min-h-screen w-full max-w-md mx-auto bg-gray-50 shadow-xl relative overflow-x-hidden text-[#0f172a] print:max-w-none print:bg-white print:shadow-none print:overflow-visible">
          {biometricBanner}
          {ebDueReminderBanner}
          {syncNotificationBanner}

          {/* Active Screen Canvas */}
          <main className="w-full min-w-0 print:p-0">{mainViewContent}</main>

          {/* Fixed 5-Tab Bottom Navigation Bar (Home | Expenses | Invoices | Debt & Cap | Profile) */}
          <nav
            className="fixed bottom-0 left-0 right-0 z-40 print:hidden"
            aria-label="Bottom Navigation"
          >
            <div className="max-w-md mx-auto bg-white/95 backdrop-blur-md border-t border-gray-200 grid grid-cols-5 h-16 pb-safe">
              <button
                type="button"
                onClick={() => setActiveView('dashboard')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'dashboard'
                    ? 'text-[#0F5132]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Home className="w-5 h-5" />
                <span className="text-[10px] font-bold">Home</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('expenses')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'expenses' || activeView === 'add-expense'
                    ? 'text-[#0F5132]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Receipt className="w-5 h-5" />
                <span className="text-[10px] font-bold">Expenses</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('invoices')}
                className={`relative flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'invoices'
                    ? 'text-[#0F5132]'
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
                <span className="text-[10px] font-bold">Invoices</span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('debt-capital')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'debt-capital'
                    ? 'text-[#0F5132]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <Landmark className="w-5 h-5" />
                <span className="text-[10px] font-bold whitespace-nowrap">
                  Debt &amp; Cap
                </span>
              </button>

              <button
                type="button"
                onClick={() => setActiveView('profile')}
                className={`flex flex-col items-center justify-center gap-0.5 cursor-pointer transition-colors ${
                  activeView === 'profile'
                    ? 'text-[#0F5132]'
                    : 'text-gray-400 hover:text-gray-600'
                }`}
              >
                <User className="w-5 h-5" />
                <span className="text-[10px] font-bold">Profile</span>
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
