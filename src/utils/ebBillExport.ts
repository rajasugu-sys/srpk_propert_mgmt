import { jsPDF } from 'jspdf';
import autoTable from 'jspdf-autotable';
import { formatFullMonthOnlyYearHeading } from './billingEngine';

export interface EbBillRegisterRow {
  kind: 'househeader' | 'unit' | 'motor';
  leftText: string;
  middleText?: string;
  rightAmount?: number;
}

export interface EbBillExportPayload {
  billingMonth: string;
  houseTitle: string;
  rows: EbBillRegisterRow[];
}

export function formatEbRrAccText(
  rrNumber?: string | null,
  accId?: string | null
): string {
  const rr = String(rrNumber || '').trim() || 'N/A';
  const acc = String(accId || '').trim() || 'N/A';
  return `RR NO: ${rr} - KEB Acc ID: ${acc}`;
}

export function formatEbBannerTitle(payload: Pick<EbBillExportPayload, 'billingMonth' | 'houseTitle'>): string {
  const monthHeading = formatFullMonthOnlyYearHeading(payload.billingMonth);
  const houseName =
    payload.houseTitle && payload.houseTitle !== 'All Houses'
      ? payload.houseTitle
      : 'All Houses';
  return `${houseName} KEB (BESCOM) Bill (${monthHeading})`;
}

export function buildEbBillFileName(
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
  return `KEB-Bill-${safeHouse || 'House'}-${safeMonth || billingMonth}.${ext}`;
}

function wrapCanvasText(
  ctx: CanvasRenderingContext2D,
  text: string,
  maxWidth: number
): string[] {
  const words = String(text || '').split(/\s+/).filter(Boolean);
  if (words.length === 0) return [''];
  const lines: string[] = [];
  let current = words[0];
  for (let i = 1; i < words.length; i += 1) {
    const candidate = `${current} ${words[i]}`;
    if (ctx.measureText(candidate).width <= maxWidth) {
      current = candidate;
    } else {
      lines.push(current);
      current = words[i];
    }
  }
  lines.push(current);
  return lines;
}

export async function renderEbBillSheetPngBlob(
  payload: EbBillExportPayload
): Promise<Blob | null> {
  if (typeof document === 'undefined') return null;

  const scale = 2;
  const width = 820;
  const colWidths: [number, number, number] = [310, 380, 130]; // Sum = 820
  const padOuter = 16;

  const measureCanvas = document.createElement('canvas');
  const mCtx = measureCanvas.getContext('2d');
  if (!mCtx) return null;

  const bannerHeight = 42;
  const padX = 10;
  const lineH = 18;

  const measuredRows = payload.rows.map((r) => {
    if (r.kind === 'househeader') {
      return {
        ...r,
        leftLines: [r.leftText],
        midLines: [] as string[],
        height: 32,
      };
    }
    mCtx.font = '700 12px Arial, Helvetica, sans-serif';
    const leftLines = wrapCanvasText(mCtx, r.leftText, colWidths[0] - padX * 2);
    const midLines = wrapCanvasText(
      mCtx,
      r.middleText || '',
      colWidths[1] - padX * 2
    );
    const maxLines = Math.max(leftLines.length, midLines.length, 1);
    return {
      ...r,
      leftLines,
      midLines,
      height: Math.max(32, maxLines * lineH + 14),
    };
  });

  const totalTableHeight =
    bannerHeight + measuredRows.reduce((sum, r) => sum + r.height, 0);

  const canvas = document.createElement('canvas');
  canvas.width = (width + padOuter * 2) * scale;
  canvas.height = (totalTableHeight + padOuter * 2) * scale;
  const ctx = canvas.getContext('2d');
  if (!ctx) return null;

  ctx.scale(scale, scale);
  ctx.fillStyle = '#FFFFFF';
  ctx.fillRect(0, 0, width + padOuter * 2, totalTableHeight + padOuter * 2);

  const x0 = padOuter;
  let y = padOuter;

  // Top Yellow Banner Header: "[House Name] KEB (BESCOM) Bill ([Month Year])" on left, "Bescom" on right
  const bannerLeftWidth = colWidths[0] + colWidths[1];
  const bannerRightWidth = colWidths[2];
  ctx.fillStyle = '#FFFF00';
  ctx.fillRect(x0, y, bannerLeftWidth, bannerHeight);
  ctx.fillRect(x0 + bannerLeftWidth, y, bannerRightWidth, bannerHeight);
  ctx.strokeStyle = '#0F172A';
  ctx.lineWidth = 1;
  ctx.strokeRect(x0, y, bannerLeftWidth, bannerHeight);
  ctx.strokeRect(x0 + bannerLeftWidth, y, bannerRightWidth, bannerHeight);

  ctx.fillStyle = '#000000';
  ctx.font = '700 14px Arial, Helvetica, sans-serif';
  ctx.textBaseline = 'middle';
  ctx.textAlign = 'left';
  ctx.fillText(
    formatEbBannerTitle(payload),
    x0 + padX,
    y + bannerHeight / 2,
    bannerLeftWidth - padX * 2
  );
  ctx.textAlign = 'center';
  ctx.fillText(
    'Bescom',
    x0 + bannerLeftWidth + bannerRightWidth / 2,
    y + bannerHeight / 2,
    bannerRightWidth - padX * 2
  );
  y += bannerHeight;

  measuredRows.forEach((row) => {
    if (row.kind === 'househeader') {
      ctx.fillStyle = '#E2E8F0';
      ctx.fillRect(x0, y, width, row.height);
      ctx.strokeStyle = '#0F172A';
      ctx.lineWidth = 1;
      ctx.strokeRect(x0, y, width, row.height);

      ctx.fillStyle = '#0F172A';
      ctx.font = '700 12.5px Arial, Helvetica, sans-serif';
      ctx.textBaseline = 'middle';
      ctx.textAlign = 'left';
      ctx.fillText(row.leftText, x0 + padX, y + row.height / 2, width - padX * 2);
      y += row.height;
      return;
    }

    const leftBg = row.kind === 'unit' ? '#d9ead3' : '#FFFFFF';
    const midBg = '#FFFFFF';
    const rightBg = '#FFFFFF';

    ctx.fillStyle = leftBg;
    ctx.fillRect(x0, y, colWidths[0], row.height);
    ctx.fillStyle = midBg;
    ctx.fillRect(x0 + colWidths[0], y, colWidths[1], row.height);
    ctx.fillStyle = rightBg;
    ctx.fillRect(x0 + colWidths[0] + colWidths[1], y, colWidths[2], row.height);

    ctx.strokeStyle = '#334155';
    ctx.lineWidth = 1;
    ctx.strokeRect(x0, y, colWidths[0], row.height);
    ctx.strokeRect(x0 + colWidths[0], y, colWidths[1], row.height);
    ctx.strokeRect(x0 + colWidths[0] + colWidths[1], y, colWidths[2], row.height);

    // Column 1: Left text
    ctx.fillStyle = '#000000';
    ctx.font = `${row.kind === 'motor' ? '700' : '600'} 12px Arial, Helvetica, sans-serif`;
    ctx.textBaseline = 'middle';
    ctx.textAlign = 'left';
    const leftBlockH = row.leftLines.length * lineH;
    let ly = y + (row.height - leftBlockH) / 2 + lineH / 2;
    row.leftLines.forEach((line) => {
      ctx.fillText(line, x0 + padX, ly, colWidths[0] - padX * 2);
      ly += lineH;
    });

    // Column 2: Middle bold red text
    ctx.fillStyle = '#cc0000';
    ctx.font = '700 12px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'left';
    const midBlockH = row.midLines.length * lineH;
    let my = y + (row.height - midBlockH) / 2 + lineH / 2;
    row.midLines.forEach((line) => {
      ctx.fillText(line, x0 + colWidths[0] + padX, my, colWidths[1] - padX * 2);
      my += lineH;
    });

    // Column 3: Bold black centered number
    ctx.fillStyle = '#000000';
    ctx.font = '700 13px Arial, Helvetica, sans-serif';
    ctx.textAlign = 'center';
    const amtText = String(Math.round(row.rightAmount ?? 0));
    ctx.fillText(
      amtText,
      x0 + colWidths[0] + colWidths[1] + colWidths[2] / 2,
      y + row.height / 2,
      colWidths[2] - padX
    );

    y += row.height;
  });

  return new Promise<Blob | null>((resolve) => {
    canvas.toBlob((blob) => resolve(blob), 'image/png');
  });
}

export function exportEbBillSheetPdf(payload: EbBillExportPayload): void {
  const doc = new jsPDF({
    orientation: 'portrait',
    unit: 'pt',
    format: 'a4',
  });

  const pageWidth = doc.internal.pageSize.getWidth();
  const marginX = 32;
  const contentWidth = pageWidth - marginX * 2; // 531pt on A4
  const colWidths = [200, 246, 85]; // Sum = 531pt

  const headRows: Array<
    Array<{ content: string; colSpan?: number; styles?: Record<string, unknown> }>
  > = [
    [
      {
        content: formatEbBannerTitle(payload),
        colSpan: 2,
        styles: {
          fillColor: [255, 255, 0],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          halign: 'left',
          fontSize: 10.5,
        },
      },
      {
        content: 'Bescom',
        styles: {
          fillColor: [255, 255, 0],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          halign: 'center',
          fontSize: 10.5,
        },
      },
    ],
  ];

  const bodyRows: Array<
    Array<{ content: string; colSpan?: number; styles?: Record<string, unknown> }>
  > = [];

  payload.rows.forEach((row) => {
    if (row.kind === 'househeader') {
      bodyRows.push([
        {
          content: row.leftText,
          colSpan: 3,
          styles: {
            fillColor: [226, 232, 240],
            textColor: [15, 23, 42],
            fontStyle: 'bold',
            halign: 'left',
            fontSize: 9.5,
          },
        },
      ]);
      return;
    }

    const isMotor = row.kind === 'motor';
    bodyRows.push([
      {
        content: row.leftText,
        styles: {
          fillColor: isMotor ? [255, 255, 255] : [217, 234, 211],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          halign: 'left',
        },
      },
      {
        content: row.middleText || '',
        styles: {
          fillColor: [255, 255, 255],
          textColor: [204, 0, 0],
          fontStyle: 'bold',
          halign: 'left',
        },
      },
      {
        content: String(Math.round(row.rightAmount ?? 0)),
        styles: {
          fillColor: [255, 255, 255],
          textColor: [0, 0, 0],
          fontStyle: 'bold',
          halign: 'center',
        },
      },
    ]);
  });

  autoTable(doc, {
    startY: 32,
    margin: { left: marginX, right: marginX, bottom: 32 },
    tableWidth: contentWidth,
    head: headRows,
    body: bodyRows,
    theme: 'grid',
    styles: {
      font: 'helvetica',
      fontSize: 9,
      cellPadding: { top: 6, right: 7, bottom: 6, left: 7 },
      lineColor: [51, 65, 85],
      lineWidth: 0.8,
      valign: 'middle',
    },
    columnStyles: {
      0: { cellWidth: colWidths[0] },
      1: { cellWidth: colWidths[1] },
      2: { cellWidth: colWidths[2] },
    },
  });

  doc.save(buildEbBillFileName(payload.billingMonth, payload.houseTitle, 'pdf'));
}
