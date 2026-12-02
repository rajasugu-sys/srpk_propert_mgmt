import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatFullMonthOnlyYearHeading } from './billingEngine';

export interface WaterReadingRegisterMeterRow {
  meterSlNo: string;
  opening: number | null;
  closing: number | null;
  totalLiters: number | null;
  amount: number | null;
}

export interface WaterReadingRegisterGroup {
  unitHeader: string;
  isGeneral?: boolean;
  meters: WaterReadingRegisterMeterRow[];
}

export interface WaterReadingExportPayload {
  billingMonth: string;
  houseTitle?: string;
  groups: WaterReadingRegisterGroup[];
  totalLiters: number;
  totalAmount: number;
}

function formatNum(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return Math.round(val).toLocaleString('en-IN');
}

function formatLiters(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `${Math.round(val).toLocaleString('en-IN')} L`;
}

function formatRupeesPng(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `₹${Math.round(val).toLocaleString('en-IN')}`;
}

function formatRupeesPdf(val: number | null): string {
  if (val === null || !Number.isFinite(val)) return '—';
  return `Rs. ${Math.round(val).toLocaleString('en-IN')}`;
}

export function buildWaterReadingFileName(
  billingMonth: string,
  houseTitle?: string,
  ext: 'png' | 'pdf' = 'png'
): string {
  const safeMonth = formatFullMonthOnlyYearHeading(billingMonth)
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  const safeHouse = (houseTitle || 'All_Houses')
    .trim()
    .replace(/[^a-zA-Z0-9]+/g, '_')
    .replace(/^_+|_+$/g, '');
  return `Water-Reading-${safeHouse || 'House'}-${safeMonth || billingMonth}.${ext}`;
}

export async function renderWaterReadingSheetPngBlob(
  payload: WaterReadingExportPayload
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const scale = 2;
  const width = 760;
  const colWidths = [300, 105, 105, 125, 125]; // Sum = 760
  const padOuter = 16;

  type RowSpec =
    | {
        kind: 'banner' | 'subheader';
        text: string;
        bg: string;
        fontSize: number;
        height: number;
      }
    | {
        kind: 'cols' | 'data' | 'total';
        cells: [string, string, string, string, string];
        bg: string;
        bold?: boolean;
        height: number;
      };

  const monthHeading = formatFullMonthOnlyYearHeading(payload.billingMonth);
  const bannerTitle = payload.houseTitle && payload.houseTitle !== 'All Houses'
    ? `${monthHeading} Water Reading — ${payload.houseTitle}`
    : `${monthHeading} Water Reading`;

  const rows: RowSpec[] = [
    {
      kind: 'banner',
      text: bannerTitle,
      bg: '#FFFF00',
      fontSize: 16,
      height: 40,
    },
    {
      kind: 'cols',
      cells: ['Floor Details', 'Opening', 'Closing', 'Total Liters', 'Amount (₹)'],
      bg: '#F1F5F9',
      bold: true,
      height: 32,
    },
  ];

  payload.groups.forEach((group) => {
    rows.push({
      kind: 'subheader',
      text: group.unitHeader,
      bg: group.isGeneral ? '#FDE047' : '#FEF08A',
      fontSize: 12,
      height: 30,
    });
    group.meters.forEach((m) => {
      rows.push({
        kind: 'data',
        cells: [
          `Meter SL. No. ${m.meterSlNo || 'N/A'}`,
          formatNum(m.opening),
          formatNum(m.closing),
          formatLiters(m.totalLiters),
          formatRupeesPng(m.amount),
        ],
        bg: '#FFFFFF',
        height: 29,
      });
    });
  });

  rows.push({
    kind: 'total',
    cells: [
      'Total Consumption & Water Charges',
      '—',
      '—',
      formatLiters(payload.totalLiters),
      formatRupeesPng(payload.totalAmount),
    ],
    bg: '#FFC000',
    bold: true,
    height: 34,
  });

  const totalHeight = rows.reduce((sum, r) => sum + r.height, 0);
  const canvas = document.createElement('canvas');
  canvas.width = (width + padOuter * 2) * scale;
  canvas.height = (totalHeight + padOuter * 2) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width + padOuter * 2, totalHeight + padOuter * 2);

  let y = padOuter;
  const x0 = padOuter;

  rows.forEach((row) => {
    if (!('cells' in row)) {
      ctx.fillStyle = row.bg;
      ctx.fillRect(x0, y, width, row.height);
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0, y, width, row.height);

      ctx.fillStyle = '#0F172A';
      ctx.font = `700 ${row.fontSize}px Arial, Helvetica, sans-serif`;
      ctx.textBaseline = 'middle';
      if (row.kind === 'banner') {
        ctx.textAlign = 'center';
        ctx.fillText(row.text, x0 + width / 2, y + row.height / 2, width - 20);
      } else {
        ctx.textAlign = 'left';
        ctx.fillText(row.text, x0 + 10, y + row.height / 2, width - 20);
      }
    } else {
      let cx = x0;
      row.cells.forEach((cellText, idx) => {
        const cw = colWidths[idx];
        ctx.fillStyle =
          row.kind === 'total' && idx === 0 ? '#FFFF00' : row.bg;
        ctx.fillRect(cx, y, cw, row.height);
        ctx.strokeStyle = '#334155';
        ctx.lineWidth = 1;
        ctx.strokeRect(cx, y, cw, row.height);

        ctx.fillStyle =
          row.kind === 'data' && idx === 4 ? '#166534' : '#0F172A';
        const isBold =
          row.bold || (row.kind === 'data' && (idx === 3 || idx === 4));
        ctx.font = `${isBold ? '700' : '500'} 12px Arial, Helvetica, sans-serif`;
        ctx.textBaseline = 'middle';
        if (idx === 0) {
          ctx.textAlign = 'left';
          ctx.fillText(cellText, cx + 10, y + row.height / 2, cw - 16);
        } else {
          ctx.textAlign = 'right';
          ctx.fillText(cellText, cx + cw - 10, y + row.height / 2, cw - 16);
        }
        cx += cw;
      });
    }
    y += row.height;
  });

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export function exportWaterReadingSheetPdf(payload: WaterReadingExportPayload): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 32;
  const contentWidth = pageWidth - marginX * 2;
  const monthHeading = formatFullMonthOnlyYearHeading(payload.billingMonth);
  const bannerTitle =
    payload.houseTitle && payload.houseTitle !== 'All Houses'
      ? `${monthHeading} Water Reading — ${payload.houseTitle}`
      : `${monthHeading} Water Reading`;

  // Top Yellow Register Banner
  doc.setFillColor(255, 255, 0);
  doc.setDrawColor(15, 23, 42);
  doc.setLineWidth(1);
  doc.rect(marginX, 28, contentWidth, 30, 'FD');

  doc.setFont('helvetica', 'bold');
  doc.setFontSize(13);
  doc.setTextColor(15, 23, 42);
  doc.text(bannerTitle, pageWidth / 2, 47, { align: 'center' });

  const bodyRows: Array<Array<string | { content: string; colSpan?: number; styles?: Record<string, unknown> }>> = [];

  payload.groups.forEach((group) => {
    bodyRows.push([
      {
        content: group.unitHeader,
        colSpan: 5,
        styles: {
          fillColor: group.isGeneral ? [253, 224, 71] : [254, 240, 138],
          textColor: [15, 23, 42],
          fontStyle: 'bold',
          halign: 'left',
          fontSize: 9,
        },
      },
    ]);
    group.meters.forEach((m) => {
      bodyRows.push([
        `Meter SL. No. ${m.meterSlNo || 'N/A'}`,
        formatNum(m.opening),
        formatNum(m.closing),
        formatLiters(m.totalLiters),
        formatRupeesPdf(m.amount),
      ]);
    });
  });

  autoTable(doc, {
    startY: 58,
    margin: { left: marginX, right: marginX, bottom: 32 },
    head: [
      ['Floor Details', 'Opening', 'Closing', 'Total Liters', 'Amount (Rs.)'],
    ],
    body: bodyRows,
    foot: [
      [
        {
          content: 'Total Consumption & Water Charges',
          styles: { fillColor: [255, 255, 0], halign: 'left' },
        },
        { content: '—', styles: { fillColor: [255, 192, 0] } },
        { content: '—', styles: { fillColor: [255, 192, 0] } },
        {
          content: formatLiters(payload.totalLiters),
          styles: { fillColor: [255, 192, 0] },
        },
        {
          content: formatRupeesPdf(payload.totalAmount),
          styles: { fillColor: [255, 192, 0] },
        },
      ],
    ],
    showFoot: 'lastPage',
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 8.5,
      cellPadding: { top: 5, right: 7, bottom: 5, left: 7 },
      textColor: [15, 23, 42],
      lineColor: [51, 65, 85],
      lineWidth: 0.7,
      valign: 'middle',
    },
    headStyles: {
      fillColor: [241, 245, 249],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 8.5,
    },
    footStyles: {
      fillColor: [255, 192, 0],
      textColor: [15, 23, 42],
      fontStyle: 'bold',
      fontSize: 9,
    },
    columnStyles: {
      0: { cellWidth: 205, halign: 'left' },
      1: { cellWidth: 72, halign: 'right' },
      2: { cellWidth: 72, halign: 'right' },
      3: { cellWidth: 88, halign: 'right', fontStyle: 'bold' },
      4: { cellWidth: 94, halign: 'right', fontStyle: 'bold' },
    },
    didParseCell: (data) => {
      if (
        (data.section === 'head' || data.section === 'foot') &&
        data.column.index >= 1
      ) {
        data.cell.styles.halign = 'right';
      }
    },
  });

  doc.save(buildWaterReadingFileName(payload.billingMonth, payload.houseTitle, 'pdf'));
}
