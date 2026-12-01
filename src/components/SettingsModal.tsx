import React, { useEffect, useState } from 'react';
import {
  Check,
  CheckCircle2,
  Clock,
  Copy,
  Database,
  Eye,
  EyeOff,
  KeyRound,
  RefreshCw,
  Save,
  Settings,
  Smartphone,
  X,
  XCircle,
} from 'lucide-react';
import {
  AUTO_LOCK_OPTIONS,
  fetchMasterAdminPin,
  loadAutoLockTimerMode,
  saveAutoLockTimerMode,
  updateMasterAdminPin,
} from '../config/authConfig';
import { isSupabaseConfigured } from '../lib/supabase';
import type {
  AppSettings,
  AuthSession,
  AutoLockTimerMode,
  SyncStatus,
} from '../types/estate';
import { formatErrorMessage, safeUiText } from '../utils/errorFormat';
import { PWAInstallButton } from './PWAControls';

interface SettingsModalProps {
  isOpen: boolean;
  session: AuthSession;
  settings: AppSettings;
  autoLockTimer?: AutoLockTimerMode;
  syncStatus?: SyncStatus;
  isPulling: boolean;
  pullFeedback: string | null;
  onClose: () => void;
  onSaveSettings: (next: AppSettings) => Promise<boolean> | boolean | void;
  onChangeAutoLockTimer?: (mode: AutoLockTimerMode) => void;
  onRefreshFromSupabase: () => Promise<void> | void;
  onOpenInstallModal: () => void;
  onSeedSampleData?: () => Promise<boolean> | Promise<void> | void;
}

export const SettingsModal: React.FC<SettingsModalProps> = ({
  isOpen,
  session,
  settings,
  autoLockTimer: propAutoLockTimer,
  syncStatus = 'Synced',
  isPulling,
  pullFeedback,
  onClose,
  onSaveSettings,
  onChangeAutoLockTimer,
  onRefreshFromSupabase,
  onOpenInstallModal,
  onSeedSampleData,
}) => {
  const [merchantName, setMerchantName] = useState(settings.merchant_name);
  const [ownerPhone, setOwnerPhone] = useState(settings.owner_whatsapp_phone || '+91');
  const [autoLockTimer, setAutoLockTimer] = useState<AutoLockTimerMode>(
    propAutoLockTimer || settings.auto_lock_timer || loadAutoLockTimerMode()
  );

  // Admin-Only Master Admin PIN (stored in Supabase `settings` key = 'master_admin_pin')
  const [masterPin, setMasterPin] = useState(settings.master_admin_pin || '');
  const [customMasterPinInput, setCustomMasterPinInput] = useState('');
  const [showMasterPin, setShowMasterPin] = useState(false);
  const [copiedMasterPin, setCopiedMasterPin] = useState(false);
  const [masterPinBusy, setMasterPinBusy] = useState(false);
  const [masterPinStatus, setMasterPinStatus] = useState<string | null>(null);

  const [isSavingSettings, setIsSavingSettings] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [accessError, setAccessError] = useState<string | null>(null);

  useEffect(() => {
    if (!isOpen) return;
    setMerchantName(settings.merchant_name);
    setOwnerPhone(settings.owner_whatsapp_phone || '+91');
    setAutoLockTimer(
      propAutoLockTimer || settings.auto_lock_timer || loadAutoLockTimerMode()
    );
    setMasterPin(settings.master_admin_pin || '');
    setCustomMasterPinInput(settings.master_admin_pin || '');
    setSavedNotice(null);
    setAccessError(null);
    setMasterPinStatus(null);

    if (session.accessType === 'admin' && isSupabaseConfigured) {
      void fetchMasterAdminPin().then((res) => {
        if (res.ok && res.masterAdminPin) {
          setMasterPin(res.masterAdminPin);
          setCustomMasterPinInput(res.masterAdminPin);
        }
      });
    }
  }, [settings, isOpen, propAutoLockTimer, session.accessType]);

  if (!isOpen || session.accessType !== 'admin') return null;

  const lastSyncedLabel = settings.last_synced_at
    ? new Date(settings.last_synced_at).toLocaleString()
    : 'Not refreshed yet';

  const handleCopyMasterPin = async () => {
    if (!masterPin) return;
    try {
      await navigator.clipboard.writeText(masterPin);
      setCopiedMasterPin(true);
      setTimeout(() => setCopiedMasterPin(false), 1800);
    } catch {
      // ignore clipboard errors
    }
  };

  const handleGenerateMasterPin = async () => {
    setMasterPinBusy(true);
    setMasterPinStatus(null);
    setAccessError(null);
    const res = await updateMasterAdminPin({ mode: 'generate' });
    setMasterPinBusy(false);
    if (res.ok === false) {
      setAccessError(
        formatErrorMessage(res.error, 'Could not update Master Admin PIN.')
      );
      return;
    }
    setMasterPin(res.masterAdminPin);
    setCustomMasterPinInput(res.masterAdminPin);
    setMasterPinStatus(
      'New Master Admin PIN generated & saved to Supabase settings (key = master_admin_pin).'
    );
    onSaveSettings({ ...settings, master_admin_pin: res.masterAdminPin });
  };

  const handleSaveCustomMasterPin = async () => {
    const clean = customMasterPinInput.trim().toUpperCase();
    if (!/^[A-Za-z0-9]{6,16}$/.test(clean)) {
      setAccessError(
        'Master Admin PIN must be 6–16 alphanumeric characters (A-Z, 0-9).'
      );
      return;
    }
    setMasterPinBusy(true);
    setMasterPinStatus(null);
    setAccessError(null);
    const res = await updateMasterAdminPin({
      mode: 'custom',
      customPin: clean,
    });
    setMasterPinBusy(false);
    if (res.ok === false) {
      setAccessError(
        formatErrorMessage(res.error, 'Could not save Master Admin PIN.')
      );
      return;
    }
    setMasterPin(res.masterAdminPin);
    setCustomMasterPinInput(res.masterAdminPin);
    setMasterPinStatus(
      'Master Admin PIN updated in Supabase settings (key = master_admin_pin).'
    );
    onSaveSettings({ ...settings, master_admin_pin: res.masterAdminPin });
  };

  const handleSelectAutoLock = (mode: AutoLockTimerMode) => {
    setAutoLockTimer(mode);
    saveAutoLockTimerMode(mode);
    onChangeAutoLockTimer?.(mode);
  };

  const handleSave = async (e: React.FormEvent) => {
    e.preventDefault();
    setAccessError(null);
    setSavedNotice(null);
    saveAutoLockTimerMode(autoLockTimer);

    setIsSavingSettings(true);
    try {
      const ok = await onSaveSettings({
        ...settings,
        merchant_name: merchantName.trim() || settings.merchant_name,
        owner_whatsapp_phone: ownerPhone.trim() || settings.owner_whatsapp_phone,
        auto_lock_timer: autoLockTimer,
        master_admin_pin: masterPin || settings.master_admin_pin,
      });
      if (ok === false) {
        setAccessError('Failed saving settings to Supabase. Please retry.');
        return;
      }
      setSavedNotice('Settings saved to Supabase.');
      setTimeout(() => setSavedNotice(null), 3000);
    } finally {
      setIsSavingSettings(false);
    }
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-[#0f172a]/60 backdrop-blur-xs p-2 sm:p-4 print:hidden"
      role="dialog"
      aria-modal="true"
      aria-labelledby="settings-modal-title"
    >
      <div className="w-[95vw] max-w-2xl max-h-[90vh] overflow-y-auto rounded-2xl border border-gray-200 bg-white shadow-2xl overflow-hidden">
        {/* Header */}
        <div className="bg-gradient-to-b from-[#489E44] to-[#3E8E41] text-white px-4 sm:px-6 py-4 flex items-start justify-between gap-3">
          <div className="flex items-center gap-3 min-w-0">
            <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-white/15 text-white">
              <Settings className="w-5 h-5" />
            </div>
            <div className="min-w-0">
              <h2
                id="settings-modal-title"
                className="text-base sm:text-lg font-bold text-white leading-tight"
              >
                Admin Settings &amp; Supabase Config
              </h2>
              <p className="text-xs text-emerald-50/90 mt-0.5">
                Supabase PostgreSQL, Master Admin PIN, Owner details &amp; Auto-Lock
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={onClose}
            className="p-2 rounded-xl text-white/80 hover:bg-white/15 hover:text-white cursor-pointer shrink-0"
            aria-label="Close settings"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="p-4 sm:p-6 space-y-5 bg-white">
          {/* 1. Supabase Database & Storage Status */}
          <section className="rounded-2xl border border-emerald-200 bg-emerald-50/40 p-4 space-y-3 shadow-2xs">
            <div className="flex flex-wrap items-center justify-between gap-2">
              <div className="flex items-center gap-2 min-w-0">
                <Database className="w-4 h-4 text-[#489E44] shrink-0" />
                <h3 className="text-xs font-bold uppercase tracking-wider text-[#0f172a]">
                  Supabase PostgreSQL &amp; Storage
                </h3>
              </div>
              <span
                className={`inline-flex items-center gap-1 rounded-md px-2 py-0.5 text-[10px] font-bold ${
                  !isSupabaseConfigured || syncStatus === 'Offline/Error'
                    ? 'bg-rose-100 text-rose-800'
                    : syncStatus === 'Syncing...'
                      ? 'bg-amber-100 text-amber-800'
                      : 'bg-emerald-100 text-[#3E8E41]'
                }`}
              >
                {isSupabaseConfigured && syncStatus !== 'Offline/Error' ? (
                  <CheckCircle2 className="w-3 h-3" />
                ) : (
                  <XCircle className="w-3 h-3" />
                )}
                <span>
                  {!isSupabaseConfigured
                    ? 'Env Missing'
                    : syncStatus === 'Syncing...'
                      ? 'Syncing...'
                      : syncStatus === 'Offline/Error'
                        ? 'Error'
                        : 'Connected'}
                </span>
              </span>
            </div>

            <div className="flex flex-wrap items-center gap-1.5">
              {[
                'properties',
                'tenants',
                'maintenance_bills',
                'utility_readings',
                'invoices',
                'settings',
                'bill-screenshots',
              ].map((item) => (
                <span
                  key={item}
                  className="rounded-md border border-gray-200 bg-white px-2 py-0.5 text-[11px] font-mono text-gray-700"
                >
                  {item}
                </span>
              ))}
            </div>

            <div className="flex flex-wrap items-center justify-between gap-2 pt-1">
              <span className="text-[11px] font-mono text-gray-500">
                Last Loaded: {lastSyncedLabel}
              </span>
              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={isPulling || !isSupabaseConfigured}
                  onClick={onRefreshFromSupabase}
                  className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-3.5 py-2 text-xs font-bold text-white hover:bg-[#3E8E41] disabled:opacity-50 cursor-pointer min-h-[38px]"
                >
                  <RefreshCw className={`w-3.5 h-3.5 ${isPulling ? 'animate-spin' : ''}`} />
                  <span>{isPulling ? 'Refreshing...' : 'Refresh from Supabase'}</span>
                </button>
                {onSeedSampleData && (
                  <button
                    type="button"
                    disabled={isPulling || !isSupabaseConfigured}
                    onClick={onSeedSampleData}
                    className="inline-flex items-center justify-center gap-1.5 rounded-xl border border-gray-200 bg-white px-3 py-2 text-xs font-semibold text-[#0f172a] hover:bg-gray-50 disabled:opacity-50 cursor-pointer min-h-[38px]"
                  >
                    <span>Load Sample Properties</span>
                  </button>
                )}
              </div>
            </div>
          </section>

          {/* 2. Master Admin PIN Management (settings table key = 'master_admin_pin') */}
          <section className="rounded-2xl border border-amber-200 bg-amber-50/70 p-4 space-y-3">
            <div className="flex items-center justify-between gap-2">
              <div className="flex items-center gap-2">
                <KeyRound className="w-4 h-4 text-amber-700" />
                <h3 className="text-xs font-bold text-[#0f172a]">
                  Master Admin PIN (settings.master_admin_pin)
                </h3>
              </div>
              <span className="rounded-md bg-amber-100 px-2 py-0.5 text-[10px] font-bold text-amber-900">
                Admins Only
              </span>
            </div>

            <p className="text-[11px] text-gray-600 leading-relaxed">
              Verified against the Supabase <span className="font-mono font-semibold">settings</span>{' '}
              table (<span className="font-mono">key = &apos;master_admin_pin&apos;</span>) when creating Admin accounts.
            </p>

            <div className="flex flex-wrap items-center gap-2">
              <div className="flex-1 min-w-[180px] flex items-center justify-between rounded-xl border border-amber-300 bg-white px-3 py-2">
                <span className="font-mono text-sm font-bold tracking-widest text-[#0f172a]">
                  {showMasterPin ? masterPin || 'Not Set' : '••••••••••••'}
                </span>
                <div className="flex items-center gap-1">
                  <button
                    type="button"
                    onClick={() => setShowMasterPin((v) => !v)}
                    className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 cursor-pointer"
                    aria-label={showMasterPin ? 'Hide Master PIN' : 'Show Master PIN'}
                  >
                    {showMasterPin ? (
                      <EyeOff className="w-4 h-4" />
                    ) : (
                      <Eye className="w-4 h-4" />
                    )}
                  </button>
                  <button
                    type="button"
                    onClick={() => void handleCopyMasterPin()}
                    className="p-1.5 rounded-md text-gray-500 hover:bg-gray-100 cursor-pointer"
                    aria-label="Copy Master Admin PIN"
                  >
                    {copiedMasterPin ? (
                      <Check className="w-4 h-4 text-[#489E44]" />
                    ) : (
                      <Copy className="w-4 h-4" />
                    )}
                  </button>
                </div>
              </div>

              <button
                type="button"
                disabled={masterPinBusy || !isSupabaseConfigured}
                onClick={() => void handleGenerateMasterPin()}
                className="inline-flex items-center gap-1.5 rounded-xl bg-[#0f172a] px-3 py-2.5 text-xs font-semibold text-white hover:bg-slate-800 disabled:opacity-50 cursor-pointer min-h-[40px]"
              >
                <RefreshCw className={`w-3.5 h-3.5 ${masterPinBusy ? 'animate-spin' : ''}`} />
                <span>Generate New PIN</span>
              </button>
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <input
                type="text"
                maxLength={16}
                value={customMasterPinInput}
                onChange={(e) =>
                  setCustomMasterPinInput(
                    e.target.value.replace(/[^A-Za-z0-9]/g, '').toUpperCase()
                  )
                }
                placeholder="Set 6-16 char alphanumeric PIN"
                className="flex-1 min-w-[200px] rounded-xl border border-amber-200 bg-white px-3 py-2 text-xs font-mono uppercase tracking-wider text-[#0f172a] min-h-[40px]"
              />
              <button
                type="button"
                disabled={masterPinBusy || !isSupabaseConfigured}
                onClick={() => void handleSaveCustomMasterPin()}
                className="inline-flex items-center gap-1.5 rounded-xl border border-amber-300 bg-white px-3 py-2 text-xs font-bold text-amber-900 hover:bg-amber-100 disabled:opacity-50 cursor-pointer min-h-[40px]"
              >
                <Save className="w-3.5 h-3.5" />
                <span>Save PIN</span>
              </button>
            </div>

            {masterPinStatus && (
              <div className="text-[11px] font-semibold text-[#3E8E41]">
                {safeUiText(masterPinStatus)}
              </div>
            )}
          </section>

          {/* 3. Owner Details & Auto-Lock Form */}
          <form onSubmit={handleSave} className="space-y-4">
            <section className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
              <h3 className="text-xs font-bold uppercase tracking-wider text-[#0f172a]">
                Owner &amp; Estate Details
              </h3>
              <div className="grid grid-cols-1 sm:grid-cols-2 gap-3">
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                    Estate / Management Name
                  </label>
                  <input
                    type="text"
                    value={merchantName}
                    onChange={(e) => setMerchantName(e.target.value)}
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm text-[#0f172a] min-h-[42px]"
                  />
                </div>
                <div>
                  <label className="block text-xs font-semibold text-gray-700 mb-1.5">
                    WhatsApp Phone (Alerts)
                  </label>
                  <input
                    type="tel"
                    value={ownerPhone}
                    onChange={(e) => setOwnerPhone(e.target.value)}
                    placeholder="+919845011223"
                    className="w-full rounded-xl border border-gray-200 px-3 py-2 text-sm font-mono text-[#0f172a] min-h-[42px]"
                  />
                </div>
              </div>
            </section>

            {/* Auto-Lock Timer */}
            <section className="rounded-2xl border border-gray-200 bg-white p-4 space-y-3">
              <div className="flex items-center justify-between gap-2">
                <div className="flex items-center gap-2">
                  <Clock className="w-4 h-4 text-[#489E44]" />
                  <h3 className="text-xs font-bold text-[#0f172a]">Auto-Lock Timer</h3>
                </div>
                <span className="rounded-md bg-emerald-50 px-2 py-0.5 text-[11px] font-semibold text-[#3E8E41]">
                  {autoLockTimer === 'immediate'
                    ? 'Immediate'
                    : autoLockTimer === '5m'
                      ? '5 min'
                      : autoLockTimer === '30m'
                        ? '30 min'
                        : '15 min'}
                </span>
              </div>

              <div
                className="grid grid-cols-1 sm:grid-cols-2 gap-2"
                role="radiogroup"
                aria-label="Auto-Lock Timer"
              >
                {AUTO_LOCK_OPTIONS.map((option) => {
                  const selected = autoLockTimer === option.value;
                  return (
                    <button
                      key={option.value}
                      type="button"
                      role="radio"
                      aria-checked={selected}
                      onClick={() => handleSelectAutoLock(option.value)}
                      className={`w-full flex items-center justify-between gap-2.5 rounded-xl border px-3 py-2.5 text-left transition-colors cursor-pointer ${
                        selected
                          ? 'border-[#489E44] bg-emerald-50/70'
                          : 'border-gray-200 bg-white hover:bg-gray-50'
                      }`}
                    >
                      <div className="min-w-0">
                        <div
                          className={`text-xs font-semibold ${
                            selected ? 'text-[#3E8E41]' : 'text-[#0f172a]'
                          }`}
                        >
                          {option.label}
                        </div>
                        <div className="text-[11px] text-gray-500 mt-0.5">
                          {option.description}
                        </div>
                      </div>
                      <div
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          selected
                            ? 'border-[#489E44] bg-[#489E44] text-white'
                            : 'border-gray-300 bg-white'
                        }`}
                      >
                        {selected && <Check className="w-3 h-3" />}
                      </div>
                    </button>
                  );
                })}
              </div>
            </section>

            {accessError && (
              <div className="rounded-xl border border-rose-200 bg-rose-50 px-3.5 py-2 text-xs font-semibold text-rose-800">
                {safeUiText(accessError)}
              </div>
            )}

            {savedNotice && (
              <div className="flex items-center gap-2 rounded-xl border border-emerald-200 bg-emerald-50 px-3.5 py-2 text-xs font-semibold text-[#3E8E41]">
                <Check className="w-4 h-4 text-[#489E44] shrink-0" />
                <span>{safeUiText(savedNotice)}</span>
              </div>
            )}

            {pullFeedback && (
              <div
                className={`rounded-xl border px-3.5 py-2 text-xs font-semibold break-words ${
                  syncStatus === 'Offline/Error'
                    ? 'border-rose-200 bg-rose-50 text-rose-800'
                    : 'border-emerald-200 bg-emerald-50 text-[#3E8E41]'
                }`}
              >
                {safeUiText(pullFeedback)}
              </div>
            )}

            <div className="flex justify-end pt-1">
              <button
                type="submit"
                disabled={isSavingSettings}
                className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#489E44] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#3E8E41] cursor-pointer min-h-[42px] disabled:opacity-60"
              >
                <Save className="w-3.5 h-3.5" />
                <span>{isSavingSettings ? 'Saving...' : 'Save Settings'}</span>
              </button>
            </div>
          </form>

          {/* 4. Install Mobile App & Share Link */}
          <section className="rounded-2xl border border-gray-200 bg-gray-50/70 p-4 flex flex-col sm:flex-row sm:items-center justify-between gap-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-emerald-50 text-[#489E44]">
                <Smartphone className="w-5 h-5" />
              </div>
              <div className="min-w-0">
                <div className="text-xs font-bold text-[#0f172a]">
                  Install Mobile App &amp; Share Link
                </div>
                <div className="text-[11px] text-gray-500">
                  Android, iPhone / iPad Safari &amp; Laptop Desktop PWA
                </div>
              </div>
            </div>
            <div className="flex flex-wrap items-center gap-2 shrink-0">
              <PWAInstallButton compact onOpenModal={onOpenInstallModal} />
            </div>
          </section>
        </div>
      </div>
    </div>
  );
};
