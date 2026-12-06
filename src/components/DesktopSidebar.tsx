import React from 'react';
import {
  Building2,
  FileText,
  Gauge,
  Home,
  Landmark,
  LayoutDashboard,
  Lock,
  Megaphone,
  Receipt,
  RefreshCw,
  Settings,
  User,
  Users,
  Wrench,
} from 'lucide-react';
import { AppView, AuthSession, SyncStatus } from '../types/estate';

interface DesktopSidebarProps {
  activeView: AppView;
  session: AuthSession;
  pendingInvoiceCount: number;
  propertyCount: number;
  unitCount: number;
  activeTenantCount: number;
  syncStatus: SyncStatus;
  isRefreshing: boolean;
  isReadOnly: boolean;
  onSelectView: (view: AppView) => void;
  onOpenSettings: () => void;
  onRefresh: () => void;
  onQuickLock: () => void;
}

export const DesktopSidebar: React.FC<DesktopSidebarProps> = ({
  activeView,
  session,
  pendingInvoiceCount,
  propertyCount,
  unitCount,
  activeTenantCount,
  syncStatus,
  isRefreshing,
  isReadOnly,
  onSelectView,
  onOpenSettings,
  onRefresh,
  onQuickLock,
}) => {
  const primaryNav: Array<{
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    badge?: number | string;
    badgeTone?: 'rose' | 'neutral';
    isActiveMatch?: boolean;
  }> = [
    {
      id: 'dashboard',
      label: 'Master Dashboard',
      icon: LayoutDashboard,
      isActiveMatch: activeView === 'dashboard',
    },
    {
      id: 'properties',
      label: 'Houses / Properties',
      icon: Building2,
      badge: propertyCount,
      badgeTone: 'neutral',
      isActiveMatch: activeView === 'properties',
    },
    {
      id: 'units',
      label: 'Units & RR Numbers',
      icon: Home,
      badge: unitCount,
      badgeTone: 'neutral',
      isActiveMatch: activeView === 'units',
    },
    {
      id: 'tenants',
      label: 'Tenants',
      icon: Users,
      badge: activeTenantCount,
      badgeTone: 'neutral',
      isActiveMatch: activeView === 'tenants',
    },
    {
      id: 'meters',
      label: 'Utility Capture',
      icon: Gauge,
      isActiveMatch: activeView === 'meters',
    },
    {
      id: 'maintenance',
      label: 'Maintenance Bills',
      icon: Wrench,
      isActiveMatch: activeView === 'maintenance',
    },
    {
      id: 'invoices',
      label: 'Invoices & WhatsApp',
      icon: FileText,
      badge: pendingInvoiceCount > 0 ? pendingInvoiceCount : undefined,
      badgeTone: 'rose',
      isActiveMatch: activeView === 'invoices',
    },
  ];

  const secondaryNav: Array<{
    id: AppView;
    label: string;
    icon: React.ComponentType<{ className?: string }>;
    isActiveMatch?: boolean;
  }> = [
    {
      id: 'expenses',
      label: 'Expenses & P&L',
      icon: Receipt,
      isActiveMatch: activeView === 'expenses' || activeView === 'add-expense',
    },
    {
      id: 'debt-capital',
      label: 'Debt & Capital',
      icon: Landmark,
      isActiveMatch: activeView === 'debt-capital',
    },
    {
      id: 'announcements',
      label: 'Announcements',
      icon: Megaphone,
      isActiveMatch: activeView === 'announcements',
    },
    {
      id: 'profile',
      label: 'Profile & Security',
      icon: User,
      isActiveMatch: activeView === 'profile',
    },
  ];

  return (
    <aside
      className="w-64 shrink-0 border-r border-slate-200 bg-white sticky top-0 h-screen flex flex-col justify-between print:hidden"
      aria-label="Desktop Navigation"
    >
      <div className="flex flex-col min-h-0 overflow-y-auto">
        {/* Brand Header */}
        <div className="px-5 py-4 border-b border-slate-100 flex items-center gap-3">
          <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#489E44] text-white font-extrabold text-sm shadow-2xs">
            SR
          </div>
          <div className="min-w-0">
            <div className="text-sm font-extrabold tracking-tight text-slate-900 truncate">
              SRKP Rental Tool
            </div>
            <div className="text-[11px] font-medium text-slate-500 truncate">
              Property &amp; Billing Portal
            </div>
          </div>
        </div>

        {/* Core Modules */}
        <div className="px-3 py-4 space-y-1">
          <div className="px-3 pb-1.5 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Operations
          </div>
          {primaryNav.map((item) => {
            const Icon = item.icon;
            const active = Boolean(item.isActiveMatch);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`w-full flex items-center justify-between gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-50 text-[#3E8E41] font-bold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <span className="flex items-center gap-2.5 min-w-0">
                  <Icon
                    className={`w-4 h-4 shrink-0 ${
                      active ? 'text-[#489E44]' : 'text-slate-400'
                    }`}
                  />
                  <span className="truncate">{item.label}</span>
                </span>
                {item.badge !== undefined && (
                  <span
                    className={`rounded-md px-1.5 py-0.5 text-[10px] font-mono font-bold tabular-nums shrink-0 ${
                      item.badgeTone === 'rose'
                        ? 'bg-rose-100 text-rose-700'
                        : active
                          ? 'bg-emerald-100 text-[#3E8E41]'
                          : 'bg-slate-100 text-slate-600'
                    }`}
                  >
                    {item.badge}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        {/* Secondary Modules */}
        <div className="px-3 py-2 space-y-1 border-t border-slate-100">
          <div className="px-3 pt-2 pb-1 text-[10px] font-bold uppercase tracking-wider text-slate-400">
            Ledger &amp; Account
          </div>
          {secondaryNav.map((item) => {
            const Icon = item.icon;
            const active = Boolean(item.isActiveMatch);
            return (
              <button
                key={item.id}
                type="button"
                onClick={() => onSelectView(item.id)}
                className={`w-full flex items-center gap-2.5 rounded-xl px-3 py-2.5 text-xs font-semibold transition-colors cursor-pointer ${
                  active
                    ? 'bg-emerald-50 text-[#3E8E41] font-bold'
                    : 'text-slate-600 hover:bg-slate-50 hover:text-slate-900'
                }`}
              >
                <Icon
                  className={`w-4 h-4 shrink-0 ${
                    active ? 'text-[#489E44]' : 'text-slate-400'
                  }`}
                />
                <span className="truncate">{item.label}</span>
              </button>
            );
          })}
        </div>
      </div>

      {/* Footer Utilities & Session */}
      <div className="p-3 border-t border-slate-100 bg-slate-50/70 space-y-2">
        <div className="flex items-center gap-2">
          <button
            type="button"
            onClick={onRefresh}
            disabled={isRefreshing}
            className="flex-1 inline-flex items-center justify-center gap-1.5 rounded-xl border border-slate-200 bg-white px-2.5 py-2 text-[11px] font-semibold text-slate-700 hover:bg-slate-100 disabled:opacity-60 cursor-pointer whitespace-nowrap"
            title={`Supabase Sync Status: ${syncStatus}`}
          >
            <RefreshCw
              className={`w-3.5 h-3.5 text-[#489E44] ${
                isRefreshing ? 'animate-spin' : ''
              }`}
            />
            <span>{isRefreshing ? 'Syncing...' : 'Sync Data'}</span>
          </button>

          {!isReadOnly && (
            <button
              type="button"
              onClick={onOpenSettings}
              className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-slate-100 hover:text-slate-900 cursor-pointer"
              title="Settings & Master PIN"
              aria-label="Open Settings"
            >
              <Settings className="w-4 h-4" />
            </button>
          )}

          <button
            type="button"
            onClick={onQuickLock}
            className="inline-flex items-center justify-center rounded-xl border border-slate-200 bg-white p-2 text-slate-600 hover:bg-rose-50 hover:text-rose-700 cursor-pointer"
            title="Lock Session"
            aria-label="Lock Session"
          >
            <Lock className="w-4 h-4" />
          </button>
        </div>

        <button
          type="button"
          onClick={() => onSelectView('profile')}
          className="w-full flex items-center gap-2.5 rounded-xl border border-slate-200 bg-white px-3 py-2 text-left hover:bg-slate-50 cursor-pointer"
        >
          <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-emerald-100 text-[#3E8E41] font-extrabold text-xs">
            {(session.fullName || session.username || 'OW').slice(0, 2).toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <div className="text-xs font-bold text-slate-900 truncate">
              {session.fullName || session.username}
            </div>
            <div className="text-[10px] font-medium text-slate-500">
              {session.accessType === 'admin' ? 'Owner / Admin' : 'Viewer'} ·{' '}
              {syncStatus}
            </div>
          </div>
        </button>
      </div>
    </aside>
  );
};
