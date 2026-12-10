import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import type { InvoiceRecord, PropertyHouse, Unit } from '../types/estate';
import {
  formatBillingMonthLabel,
  formatPaymentHistoryLine,
  formatUnitEbDisplay,
  getFloorOrder,
  getInvoiceBreakdown,
} from './billingEngine';

function formatPdfINR(amount: number): string {
  const formatted = new Intl.NumberFormat('en-IN', {
    maximumFractionDigits: 0,
  }).format(Math.round(amount || 0));
  return `Rs. ${formatted}`;
}

export interface ExportInvoicesPdfOptions {
  invoices: InvoiceRecord[];
  units?: Unit[];
  properties?: PropertyHouse[];
  isAllHouses?: boolean;
  filterSummary: string;
  reportTitle?: string;
  fileName?: string;
}

type PdfRowCell =
  | string
  | {
      content: string;
      colSpan?: number;
      styles?: Record<string, unknown>;
    };

function sortInvoicesByFloorAsc(a: InvoiceRecord, b: InvoiceRecord): number {
  const floorDiff = getFloorOrder(a.floor) - getFloorOrder(b.floor);
  if (floorDiff !== 0) return floorDiff;
  const unitDiff = (a.unit_name || '').localeCompare(b.unit_name || '');
  if (unitDiff !== 0) return unitDiff;
  return (a.tenant_name || '').localeCompare(b.tenant_name || '');
}

export function exportInvoicesSummaryPdf({
  invoices,
  units = [],
  properties = [],
  isAllHouses,
  filterSummary,
  reportTitle = 'SRKP Rental Management — Invoice Summary Report',
  fileName = 'SRKP-Invoices.pdf',
}: ExportInvoicesPdfOptions): void {
  const doc = new jsPDF({
    orientation: 'landscape',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 24;

  // Brand Accent Strip
  doc.setFillColor(62, 142, 65);
  doc.rect(0, 0, pageWidth, 8, 'F');

  // Report Header
  doc.setFont('helvetica', 'bold');
  doc.setFontSize(14);
  doc.setTextColor(15, 23, 42);
  doc.text(reportTitle, marginX, 32);

  const generatedLabel = `Generated: ${new Date().toLocaleDateString('en-IN', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  })} ${new Date().toLocaleTimeString('en-IN', {
    hour: '2-digit',
    minute: '2-digit',
  })}`;

  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8.5);
  doc.setTextColor(71, 85, 105);
  doc.text(generatedLabel, pageWidth - marginX, 32, { align: 'right' });

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(9);
  doc.setTextColor(62, 142, 65);
  doc.text(filterSummary, marginX, 49);

  let sumRent = 0;
  let sumWater = 0;
  let sumMaint = 0;
  let sumMotor = 0;
  let sumOthers = 0;
  let sumLastBal = 0;
  let sumTotal = 0;
  let sumPaid = 0;
  let sumPending = 0;
  let sumEb = 0;

  const unitById = new Map(units.map((u) => [u.unit_id, u]));
  const propertyOrderMap = new Map(
    properties.map((p, idx) => [p.property_id, idx])
  );

  const buildInvoiceBodyRow = (inv: InvoiceRecord): PdfRowCell[] => {
    const b = getInvoiceBreakdown(inv);
    sumRent += b.rent;
    sumWater += b.water;
    sumMaint += b.cleaning;
    sumMotor += b.motor;
    sumOthers += b.others;
    sumLastBal += b.lastMonthBalance;
    sumTotal += b.totalAmount;
    sumPaid += b.paidAmount;
    sumPending += b.pendingBalance;
    sumEb += b.eb;

    const matchedUnit = unitById.get(inv.unit_id);
    const ebDisplay = matchedUnit
      ? formatUnitEbDisplay(
          matchedUnit.eb_rr_number,
          matchedUnit.eb_account_number
        )
      : (inv.keb_account_id || '').trim() || '';

    const houseLabel = inv.property_name || '';
    const floorOrUnit =
      inv.unit_name &&
      inv.tenant_name &&
      inv.unit_name.trim().toLowerCase() !== inv.tenant_name.trim().toLowerCase()
        ? `${inv.unit_name} (${inv.floor})`
        : inv.floor || inv.unit_name;

    const houseUnitLines = [
      houseLabel ? `${houseLabel} · ${floorOrUnit}` : floorOrUnit,
      ebDisplay && ebDisplay !== 'N/A' ? ebDisplay : '',
    ].filter(Boolean);

    const historyLines =
      b.paymentHistory.length > 0
        ? b.paymentHistory.map((p) => formatPaymentHistoryLine(p))
        : b.paidDateLabel
          ? [b.paidDateLabel]
          : [];
    const statusDateCell =
      historyLines.length > 0
        ? `${inv.payment_status}\n${historyLines.join('\n')}`
        : inv.payment_status;

    return [
      `${inv.tenant_name}\n${formatBillingMonthLabel(inv.billing_month)}`,
      houseUnitLines.join('\n'),
      formatPdfINR(b.rent),
      formatPdfINR(b.water),
      formatPdfINR(b.cleaning),
      formatPdfINR(b.motor),
      formatPdfINR(b.others),
      formatPdfINR(b.lastMonthBalance),
      formatPdfINR(b.totalAmount),
      formatPdfINR(b.paidAmount),
      formatPdfINR(b.pendingBalance),
      statusDateCell,
      `${formatPdfINR(b.eb)}\n${b.ebCollectionMode}${
        b.ebPaidDateLabel ? `\n${b.ebPaidDateLabel}` : ''
      }`,
    ];
  };

  const distinctPropIds = new Set(invoices.map((inv) => inv.property_id));
  const shouldGroupByHouse = isAllHouses ?? distinctPropIds.size > 1;
  const rows: PdfRowCell[][] = [];

  if (shouldGroupByHouse) {
    const groupedMap = new Map<
      string,
      { houseName: string; items: InvoiceRecord[] }
    >();
    invoices.forEach((inv) => {
      const existingGroup = groupedMap.get(inv.property_id);
      if (existingGroup) {
        existingGroup.items.push(inv);
      } else {
        const matchedProp = properties.find(
          (p) => p.property_id === inv.property_id
        );
        groupedMap.set(inv.property_id, {
          houseName:
            matchedProp?.property_name || inv.property_name || inv.property_id,
          items: [inv],
        });
      }
    });

    const sortedGroups = Array.from(groupedMap.entries()).sort(
      ([idA, groupA], [idB, groupB]) => {
        const idxA = propertyOrderMap.get(idA);
        const idxB = propertyOrderMap.get(idB);
        if (idxA !== undefined && idxB !== undefined) return idxA - idxB;
        if (idxA !== undefined) return -1;
        if (idxB !== undefined) return 1;
        return groupA.houseName.localeCompare(groupB.houseName);
      }
    );

    sortedGroups.forEach(([, group]) => {
      const sortedHouseInvoices = [...group.items].sort(sortInvoicesByFloorAsc);

      // House Section Header Row
      rows.push([
        {
          content: `${group.houseName}  (${sortedHouseInvoices.length} ${
            sortedHouseInvoices.length === 1 ? 'Unit' : 'Units'
          })`,
          colSpan: 13,
          styles: {
            fillColor: [220, 252, 231],
            textColor: [20, 83, 45],
            fontStyle: 'bold',
            fontSize: 8,
            halign: 'left',
          },
        },
      ]);

      let hRent = 0;
      let hWater = 0;
      let hMaint = 0;
      let hMotor = 0;
      let hOthers = 0;
      let hLastBal = 0;
      let hTotal = 0;
      let hPaid = 0;
      let hPending = 0;
      let hEb = 0;

      sortedHouseInvoices.forEach((inv) => {
        const b = getInvoiceBreakdown(inv);
        hRent += b.rent;
        hWater += b.water;
        hMaint += b.cleaning;
        hMotor += b.motor;
        hOthers += b.others;
        hLastBal += b.lastMonthBalance;
        hTotal += b.totalAmount;
        hPaid += b.paidAmount;
        hPending += b.pendingBalance;
        hEb += b.eb;
        rows.push(buildInvoiceBodyRow(inv));
      });

      // House Subtotal Row
      const subStyles = {
        fillColor: [241, 245, 249],
        textColor: [15, 23, 42],
        fontStyle: 'bold',
        fontSize: 7.2,
      };
      rows.push([
        {
          content: `Subtotal — ${group.houseName}`,
          styles: { ...subStyles, halign: 'left' },
        },
        { content: '', styles: subStyles },
        { content: formatPdfINR(hRent), styles: { ...subStyles, halign: 'right' } },
        { content: formatPdfINR(hWater), styles: { ...subStyles, halign: 'right' } },
        { content: formatPdfINR(hMaint), styles: { ...subStyles, halign: 'right' } },
        { content: formatPdfINR(hMotor), styles: { ...subStyles, halign: 'right' } },
        { content: formatPdfINR(hOthers), styles: { ...subStyles, halign: 'right' } },
        { content: formatPdfINR(hLastBal), styles: { ...subStyles, halign: 'right' } },
        {
          content: formatPdfINR(hTotal),
          styles: { ...subStyles, textColor: [22, 101, 52], halign: 'right' },
        },
        { content: formatPdfINR(hPaid), styles: { ...subStyles, halign: 'right' } },
        {
          content: formatPdfINR(hPending),
          styles: { ...subStyles, textColor: [180, 83, 9], halign: 'right' },
        },
        { content: '', styles: subStyles },
        { content: formatPdfINR(hEb), styles: { ...subStyles, halign: 'right' } },
      ]);
    });
  } else {
    const sortedInvoices = [...invoices].sort(sortInvoicesByFloorAsc);
    sortedInvoices.forEach((inv) => {
      rows.push(buildInvoiceBodyRow(inv));
    });
  }

  // Summary KPI line right above table
  doc.setFont('helvetica', 'normal');
  doc.setFontSize(8);
  doc.setTextColor(51, 65, 85);
  doc.text(
    `Invoices: ${invoices.length}   |   Total Payable: ${formatPdfINR(
      sumTotal
    )}   |   Paid: ${formatPdfINR(sumPaid)}   |   Pending: ${formatPdfINR(
      sumPending
    )}   |   KEB Total: ${formatPdfINR(sumEb)}`,
    marginX,
    64
  );

  autoTable(doc, {
    startY: 74,
    margin: { left: marginX, right: marginX, bottom: 30 },
    head: [
      [
        'Tenant',
        'House & Unit',
        'Rent',
        'Water',
        'Maintenance',
        'Motor',
        'Others',
        'Last Month Balance',
        'Total Amount',
        'Paid Amount',
        'Pending Balance',
        'Paid Date / Status',
        'KEB (BESCOM) Bill',
      ],
    ],
    body: rows,
    foot: [
      [
        `TOTAL (${invoices.length})`,
        '',
        formatPdfINR(sumRent),
        formatPdfINR(sumWater),
        formatPdfINR(sumMaint),
        formatPdfINR(sumMotor),
        formatPdfINR(sumOthers),
        formatPdfINR(sumLastBal),
        formatPdfINR(sumTotal),
        formatPdfINR(sumPaid),
        formatPdfINR(sumPending),
        '',
        formatPdfINR(sumEb),
      ],
    ],
    showFoot: 'lastPage',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 7.2,
      cellPadding: { top: 4, right: 3.5, bottom: 4, left: 3.5 },
      textColor: [15, 23, 42],
      lineColor: [203, 213, 225],
      lineWidth: 0.5,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [62, 142, 65],
      textColor: [255, 255, 255],
      fontStyle: 'bold',
      fontSize: 7.2,
    },
    footStyles: {
      fillColor: [236, 253, 245],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 7.5,
    },
    alternateRowStyles: {
      fillColor: [248, 250, 252],
    },
    columnStyles: {
      0: { cellWidth: 88, halign: 'left' },
      1: { cellWidth: 102, halign: 'left' },
      2: { cellWidth: 52, halign: 'right' },
      3: { cellWidth: 48, halign: 'right' },
      4: { cellWidth: 50, halign: 'right' },
      5: { cellWidth: 46, halign: 'right' },
      6: { cellWidth: 46, halign: 'right' },
      7: { cellWidth: 56, halign: 'right' },
      8: { cellWidth: 58, halign: 'right', fontStyle: 'bold' },
      9: { cellWidth: 54, halign: 'right' },
      10: { cellWidth: 56, halign: 'right' },
      11: { cellWidth: 75, halign: 'left' },
      12: { cellWidth: 62, halign: 'right' },
    },
    didParseCell: (data) => {
      if (
        data.cell.colSpan === 1 &&
        ((data.column.index >= 2 && data.column.index <= 10) ||
          data.column.index === 12)
      ) {
        data.cell.styles.halign = 'right';
      }
    },
    didDrawPage: () => {
      const pageCount = doc.getNumberOfPages();
      const currentPage = doc.getCurrentPageInfo().pageNumber;
      const pageHeight = doc.internal.pageSize.getHeight();
      doc.setFont('helvetica', 'normal');
      doc.setFontSize(8);
      doc.setTextColor(100, 116, 139);
      doc.text(
        `SRKP Rental Tool · Confidential Owner Statement`,
        marginX,
        pageHeight - 14
      );
      doc.text(
        `Page ${currentPage} of ${pageCount}`,
        pageWidth - marginX,
        pageHeight - 14,
        { align: 'right' }
      );
    },
  });

  doc.save(fileName);
}
