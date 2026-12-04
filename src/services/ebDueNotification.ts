import type { EstateDataset } from '../types/estate';
import { resolveEbCollectionMode } from '../utils/billingEngine';

export interface EbDueNotificationItem {
  unitId: string;
  billingMonth: string;
  houseName: string;
  unitLabel: string;
  tenantOrVacant: string;
  ebAmount: number;
  dueDate: string;
  daysUntilDue: number;
  message: string;
}

function getLocalIsoDate(d: Date = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getUpcomingUnpaidEbDueItems(
  dataset: EstateDataset,
  referenceDate: Date = new Date()
): EbDueNotificationItem[] {
  const todayMidnight = new Date(
    referenceDate.getFullYear(),
    referenceDate.getMonth(),
    referenceDate.getDate()
  );

  const items: EbDueNotificationItem[] = [];

  for (const reading of dataset.utilityReadings) {
    const dueStr = String(reading.eb_due_date || '').trim();
    const ebAmt = Math.round(reading.eb_bill_amount || 0);
    if (!dueStr || ebAmt <= 0) continue;

    const parts = dueStr.split('-').map(Number);
    if (parts.length !== 3 || parts.some(Number.isNaN)) continue;

    const dueMidnight = new Date(parts[0], parts[1] - 1, parts[2]);
    const diffDays = Math.round(
      (dueMidnight.getTime() - todayMidnight.getTime()) / 86400000
    );

    // Trigger from 7 days prior up to and including the due date
    if (diffDays < 0 || diffDays > 7) continue;

    // Check if reading itself is marked Paid (covers Vacant/Owner-paid units cleanly)
    if (
      reading.eb_status === 'Paid' ||
      (reading.eb_paid_date && String(reading.eb_paid_date).trim() !== '')
    ) {
      continue;
    }

    // Check if matching invoice has KEB marked Paid
    const matchingInv = dataset.invoices.find(
      (inv) =>
        inv.unit_id === reading.unit_id &&
        inv.billing_month === reading.billing_month
    );
    if (matchingInv && resolveEbCollectionMode(matchingInv) === 'Paid') {
      continue;
    }

    const unit = dataset.units.find((u) => u.unit_id === reading.unit_id);
    const property = dataset.properties.find(
      (p) => p.property_id === (unit?.property_id || reading.property_id)
    );
    const tenant =
      (matchingInv?.tenant_id
        ? dataset.tenants.find((t) => t.id === matchingInv.tenant_id)
        : undefined) ||
      (reading.tenant_id
        ? dataset.tenants.find((t) => t.id === reading.tenant_id)
        : undefined) ||
      (unit?.current_tenant_id
        ? dataset.tenants.find((t) => t.id === unit.current_tenant_id && t.is_active)
        : undefined) ||
      dataset.tenants.find((t) => t.unit_id === reading.unit_id && t.is_active);

    const houseName =
      property?.property_name || matchingInv?.property_name || 'Property';
    const unitLabel = unit
      ? `${unit.unit_name}${unit.floor ? ` (${unit.floor})` : ''}`
      : reading.unit_id;
    const tenantOrVacant = tenant?.full_name?.trim() || 'Vacant';
    const formattedAmt = ebAmt.toLocaleString('en-IN');

    const message = `BESCOM Bill Due Soon: ${houseName} - ${unitLabel} (${tenantOrVacant}) ₹${formattedAmt} due on ${dueStr}`;

    items.push({
      unitId: reading.unit_id,
      billingMonth: reading.billing_month,
      houseName,
      unitLabel,
      tenantOrVacant,
      ebAmount: ebAmt,
      dueDate: dueStr,
      daysUntilDue: diffDays,
      message,
    });
  }

  return items.sort((a, b) => a.daysUntilDue - b.daysUntilDue);
}

export async function requestEbNotificationPermission(): Promise<NotificationPermission> {
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return 'denied';
  }
  if (Notification.permission === 'granted') {
    return 'granted';
  }
  if (Notification.permission === 'denied') {
    return 'denied';
  }
  try {
    return await Notification.requestPermission();
  } catch {
    return Notification.permission;
  }
}

export async function dispatchDailyEbDueNotifications(
  dataset: EstateDataset,
  forceCheck = false
): Promise<{
  supported: boolean;
  permission: NotificationPermission | 'unsupported';
  sentCount: number;
  upcoming: EbDueNotificationItem[];
}> {
  const upcoming = getUpcomingUnpaidEbDueItems(dataset);
  if (typeof window === 'undefined' || !('Notification' in window)) {
    return { supported: false, permission: 'unsupported', sentCount: 0, upcoming };
  }

  const permission = Notification.permission;
  if (permission !== 'granted' || upcoming.length === 0) {
    return { supported: true, permission, sentCount: 0, upcoming };
  }

  const todayIso = getLocalIsoDate();
  let swReg: ServiceWorkerRegistration | null = null;
  if ('serviceWorker' in navigator) {
    try {
      swReg = await Promise.race([
        navigator.serviceWorker.ready,
        new Promise<null>((resolve) => setTimeout(() => resolve(null), 1200)),
      ]);
    } catch {
      swReg = null;
    }
  }

  let sentCount = 0;

  for (const item of upcoming) {
    const dedupeKey = `srkp_eb_due_notif_${item.unitId}_${item.billingMonth}_${todayIso}`;
    try {
      if (!forceCheck && window.localStorage.getItem(dedupeKey) === '1') {
        continue;
      }
    } catch {
      // ignore localStorage read errors
    }

    const title = 'BESCOM Bill Due Soon';
    const options: NotificationOptions = {
      body: item.message,
      icon: '/pwa-192x192.png',
      badge: '/pwa-192x192.png',
      tag: `eb-due-${item.unitId}-${item.billingMonth}`,
    };

    let dispatched = false;
    if (swReg && typeof swReg.showNotification === 'function') {
      try {
        await swReg.showNotification(title, options);
        dispatched = true;
      } catch {
        dispatched = false;
      }
    }
    if (!dispatched) {
      try {
        new Notification(title, options);
        dispatched = true;
      } catch {
        dispatched = false;
      }
    }

    if (dispatched) {
      sentCount += 1;
      try {
        window.localStorage.setItem(dedupeKey, '1');
      } catch {
        // ignore localStorage write errors
      }
    }
  }

  return { supported: true, permission, sentCount, upcoming };
}
