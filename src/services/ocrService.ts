import { GoogleGenAI, Type } from '@google/genai';

export interface EbOcrResult {
  bill_amount: number;
  bill_date?: string;
  due_date?: string;
  rr_number?: string;
  provider?: string;
  billing_period?: string;
  confidence: string;
  notes: string;
}

export interface WaterMeterOcrResult {
  meter_reading: number;
  rr_or_serial?: string;
  unit_label?: string;
  confidence: string;
  notes: string;
}

function fileToBase64(file: File): Promise<string> {
  return new Promise((resolve, reject) => {
    const reader = new FileReader();
    reader.onload = () => {
      if (typeof reader.result === 'string') {
        resolve(reader.result);
      } else {
        reject(new Error('Failed to read uploaded image file.'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read uploaded image file.'));
    reader.readAsDataURL(file);
  });
}

export function isGeminiOcrConfigured(): boolean {
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  return Boolean((env.VITE_GEMINI_API_KEY || '').trim());
}

export async function extractBillOrMeterWithGemini(
  file: File,
  mode: 'eb_bill' | 'common_eb' | 'water_meter'
): Promise<EbOcrResult | WaterMeterOcrResult> {
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  const apiKey = (env.VITE_GEMINI_API_KEY || '').trim();

  if (!apiKey) {
    throw new Error('OCR skipped because Gemini API key is not configured.');
  }

  const imageBase64 = await fileToBase64(file);
  const mimeType = file.type || 'image/jpeg';
  const cleanBase64 = imageBase64.includes(',')
    ? imageBase64.split(',')[1]
    : imageBase64;

  const ai = new GoogleGenAI({ apiKey });

  if (mode === 'water_meter') {
    const response = await ai.models.generateContent({
      model: 'gemini-4-hydrogen',
      contents: {
        parts: [
          {
            inlineData: {
              mimeType,
              data: cleanBase64,
            },
          },
          {
            text: 'Inspect this Indian water sub-meter photo and extract the numeric cumulative meter reading shown on the main display, any visible serial/RR number, and the unit label (kL or Liters). Return JSON only.',
          },
        ],
      },
      config: {
        responseMimeType: 'application/json',
        responseSchema: {
          type: Type.OBJECT,
          properties: {
            meter_reading: {
              type: Type.NUMBER,
              description: 'Numeric water meter reading extracted from the display.',
            },
            rr_or_serial: {
              type: Type.STRING,
              description: 'Visible meter serial or RR number if readable.',
            },
            unit_label: {
              type: Type.STRING,
              description: 'Detected unit such as kL, m3, or Liters.',
            },
            confidence: {
              type: Type.STRING,
              description: 'High, Medium, or Low confidence.',
            },
            notes: {
              type: Type.STRING,
              description: 'Short verification note.',
            },
          },
          required: ['meter_reading', 'confidence', 'notes'],
        },
      },
    });
    return JSON.parse((response.text || '{}').trim()) as WaterMeterOcrResult;
  }

  const promptText =
    mode === 'common_eb'
      ? 'Extract the total payable electricity bill amount (in INR), Bill Date (YYYY-MM-DD), Due Date (YYYY-MM-DD), RR / Consumer Number, utility provider, and billing period from this Indian common-area BESCOM / TNEB electricity bill screenshot or receipt. Return dates strictly in YYYY-MM-DD format if visible.'
      : 'Extract the total payable electricity bill amount (in INR), Bill Date (YYYY-MM-DD), Due Date (YYYY-MM-DD), RR / Account ID / Consumer Number, utility provider, and billing month from this Indian BESCOM / TNEB electricity bill screenshot or photo. Return dates strictly in YYYY-MM-DD format if visible.';

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          bill_amount: {
            type: Type.NUMBER,
            description: 'Total net payable electricity bill amount in INR.',
          },
          bill_date: {
            type: Type.STRING,
            description: 'Electricity bill date in YYYY-MM-DD format if visible, else empty string.',
          },
          due_date: {
            type: Type.STRING,
            description: 'Electricity bill payment due date in YYYY-MM-DD format if visible, else empty string.',
          },
          rr_number: {
            type: Type.STRING,
            description: 'Extracted BESCOM RR Number or TNEB Consumer Number if visible.',
          },
          provider: {
            type: Type.STRING,
            description: 'Utility provider e.g. BESCOM or TNEB.',
          },
          billing_period: {
            type: Type.STRING,
            description: 'Billing month/period shown on the bill.',
          },
          confidence: {
            type: Type.STRING,
            description: 'High, Medium, or Low confidence.',
          },
          notes: {
            type: Type.STRING,
            description: 'Short summary of extracted bill amount and dates.',
          },
        },
        required: ['bill_amount', 'confidence', 'notes'],
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as EbOcrResult;
  return {
    ...parsed,
    bill_date: normalizeIsoDateString(parsed.bill_date) || '',
    due_date: normalizeIsoDateString(parsed.due_date) || '',
  };
}

export interface BulkMeterUnitCandidate {
  id: string;
  unit_name: string;
  property_name?: string;
  floor: string;
  tenant_name: string;
  eb_rr_number: string;
  eb_account_number: string;
  water_rr_number_1: string;
  water_rr_number_2: string;
}

export type BulkPhotoMeterKind = 'water_meter' | 'eb_bill' | 'unknown';

export interface BulkMeterVisionResult {
  photo_kind: BulkPhotoMeterKind;
  matched_unit_id: string | null;
  matched_water_meter_slot: 1 | 2 | null;
  detected_serial_or_rr: string;
  detected_account_id: string;
  handwritten_floor_hint: string;
  water_odometer_reading: number | null;
  eb_bill_amount: number | null;
  eb_bill_date: string | null;
  eb_due_date: string | null;
  low_confidence: boolean;
  confidence_reason: string;
}

function normalizeIsoDateString(raw: unknown): string | null {
  const s = String(raw || '').trim();
  if (!s) return null;
  if (/^\d{4}-\d{2}-\d{2}$/.test(s)) return s;
  const ddmmyyyy = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{4})$/.exec(s);
  if (ddmmyyyy) {
    const dd = ddmmyyyy[1].padStart(2, '0');
    const mm = ddmmyyyy[2].padStart(2, '0');
    const yyyy = ddmmyyyy[3];
    return `${yyyy}-${mm}-${dd}`;
  }
  const ddmmyy = /^(\d{1,2})[/\-](\d{1,2})[/\-](\d{2})$/.exec(s);
  if (ddmmyy) {
    const dd = ddmmyy[1].padStart(2, '0');
    const mm = ddmmyy[2].padStart(2, '0');
    const yyyy = `20${ddmmyy[3]}`;
    return `${yyyy}-${mm}-${dd}`;
  }
  const parsed = new Date(s);
  if (!Number.isNaN(parsed.getTime())) {
    const yyyy = parsed.getFullYear();
    const mm = String(parsed.getMonth() + 1).padStart(2, '0');
    const dd = String(parsed.getDate()).padStart(2, '0');
    return `${yyyy}-${mm}-${dd}`;
  }
  return null;
}

function normalizeIdentifier(raw: string | undefined | null): string {
  return String(raw || '')
    .toUpperCase()
    .replace(/[^A-Z0-9]/g, '');
}

function identifiersMatch(a: string | undefined | null, b: string | undefined | null): boolean {
  const na = normalizeIdentifier(a);
  const nb = normalizeIdentifier(b);
  if (!na || !nb || na.length < 4 || nb.length < 4) return false;
  if (na === nb) return true;
  // Compare core numeric portion if both share a long >=6 digit serial prefix (e.g. 1052360-11/22 vs 1052360)
  const digitsA = na.replace(/\D/g, '');
  const digitsB = nb.replace(/\D/g, '');
  if (digitsA.length >= 6 && digitsB.length >= 6) {
    if (digitsA === digitsB) return true;
    const minLen = Math.min(digitsA.length, digitsB.length);
    if (minLen >= 6 && (digitsA.startsWith(digitsB) || digitsB.startsWith(digitsA))) {
      return true;
    }
  }
  return na.includes(nb) || nb.includes(na);
}

function normalizeFloorHintToken(raw: string | undefined | null): string {
  const s = String(raw || '').toLowerCase().trim();
  if (!s) return '';
  if (/\b(g|gf|ground)\b/.test(s) || s.includes('g floor') || s.includes('ground')) {
    return 'ground';
  }
  const numMatch = /\b(\d+)\s*(st|nd|rd|th)?\b/.exec(s);
  if (numMatch) {
    return `floor_${numMatch[1]}`;
  }
  if (s.includes('first')) return 'floor_1';
  if (s.includes('second')) return 'floor_2';
  if (s.includes('third')) return 'floor_3';
  if (s.includes('fourth')) return 'floor_4';
  if (s.includes('fifth')) return 'floor_5';
  return s.replace(/[^a-z0-9]/g, '');
}

function toNullableFiniteNumber(val: unknown): number | null {
  if (val === null || val === undefined || val === '') return null;
  const num = Number(val);
  return Number.isFinite(num) && num >= 0 ? num : null;
}

function applyDeterministicUnitMatching(
  parsed: Partial<BulkMeterVisionResult>,
  candidateUnits: BulkMeterUnitCandidate[]
): BulkMeterVisionResult {
  let kind: BulkPhotoMeterKind =
    parsed.photo_kind === 'water_meter' || parsed.photo_kind === 'eb_bill'
      ? parsed.photo_kind
      : 'unknown';

  const serialOrRr = String(parsed.detected_serial_or_rr || '').trim();
  const accountId = String(parsed.detected_account_id || '').trim();
  const floorHint = String(parsed.handwritten_floor_hint || '').trim();
  let matchedUnitId: string | null =
    parsed.matched_unit_id &&
    candidateUnits.some((u) => u.id === parsed.matched_unit_id)
      ? parsed.matched_unit_id
      : null;
  let waterSlot: 1 | 2 | null =
    parsed.matched_water_meter_slot === 1 || parsed.matched_water_meter_slot === 2
      ? parsed.matched_water_meter_slot
      : null;

  // 1. Strongest match: Printed Serial / RR / Account ID comparison
  for (const unit of candidateUnits) {
    if (
      unit.water_rr_number_1 &&
      identifiersMatch(serialOrRr, unit.water_rr_number_1)
    ) {
      kind = 'water_meter';
      matchedUnitId = unit.id;
      waterSlot = 1;
      break;
    }
    if (
      unit.water_rr_number_2 &&
      identifiersMatch(serialOrRr, unit.water_rr_number_2)
    ) {
      kind = 'water_meter';
      matchedUnitId = unit.id;
      waterSlot = 2;
      break;
    }
  }

  if (!matchedUnitId || kind === 'eb_bill' || kind === 'unknown') {
    for (const unit of candidateUnits) {
      const rrMatched =
        unit.eb_rr_number &&
        (identifiersMatch(serialOrRr, unit.eb_rr_number) ||
          identifiersMatch(accountId, unit.eb_rr_number));
      const acctMatched =
        unit.eb_account_number &&
        (identifiersMatch(accountId, unit.eb_account_number) ||
          identifiersMatch(serialOrRr, unit.eb_account_number));
      if (rrMatched || acctMatched) {
        kind = 'eb_bill';
        matchedUnitId = unit.id;
        waterSlot = null;
        break;
      }
    }
  }

  // 2. Backup match hint: handwritten floor label inside red cap (e.g. 'G floor', '1st floor')
  if (!matchedUnitId && floorHint) {
    const hintToken = normalizeFloorHintToken(floorHint);
    if (hintToken) {
      const floorMatches = candidateUnits.filter(
        (u) => normalizeFloorHintToken(u.floor) === hintToken
      );
      if (floorMatches.length === 1) {
        matchedUnitId = floorMatches[0].id;
      } else {
        // Also try matching tenant name or unit name inside handwritten cap note
        const lowerHint = floorHint.toLowerCase();
        const nameMatch = candidateUnits.find(
          (u) =>
            (u.tenant_name && lowerHint.includes(u.tenant_name.toLowerCase())) ||
            (u.unit_name && lowerHint.includes(u.unit_name.toLowerCase()))
        );
        if (nameMatch) {
          matchedUnitId = nameMatch.id;
        } else if (floorMatches.length > 0) {
          matchedUnitId = floorMatches[0].id;
        }
      }
    }
  }

  if (kind === 'water_meter' && matchedUnitId && !waterSlot) {
    waterSlot = 1;
  }
  if (kind === 'eb_bill') {
    waterSlot = null;
  }

  const lowConfidence = Boolean(parsed.low_confidence);
  const waterReading = lowConfidence
    ? null
    : toNullableFiniteNumber(parsed.water_odometer_reading);
  const ebBillAmount = toNullableFiniteNumber(parsed.eb_bill_amount);
  const ebBillDate = normalizeIsoDateString(parsed.eb_bill_date);
  const ebDueDate = normalizeIsoDateString(parsed.eb_due_date);

  return {
    photo_kind: kind,
    matched_unit_id: matchedUnitId,
    matched_water_meter_slot: waterSlot,
    detected_serial_or_rr: serialOrRr,
    detected_account_id: accountId,
    handwritten_floor_hint: floorHint,
    water_odometer_reading: waterReading,
    eb_bill_amount: ebBillAmount,
    eb_bill_date: ebBillDate,
    eb_due_date: ebDueDate,
    low_confidence: lowConfidence,
    confidence_reason: String(parsed.confidence_reason || '').trim(),
  };
}

export async function analyzeBulkMeterPhotoWithGemini(
  file: File,
  candidateUnits: BulkMeterUnitCandidate[]
): Promise<BulkMeterVisionResult> {
  const env = (import.meta.env || {}) as Record<string, string | undefined>;
  const apiKey = (env.VITE_GEMINI_API_KEY || '').trim();

  if (!apiKey) {
    throw new Error('OCR skipped because Gemini API key is not configured.');
  }

  const imageBase64 = await fileToBase64(file);
  const mimeType = file.type || 'image/jpeg';
  const cleanBase64 = imageBase64.includes(',')
    ? imageBase64.split(',')[1]
    : imageBase64;

  const ai = new GoogleGenAI({ apiKey });

  const promptText = [
    'You are inspecting a utility meter or electricity bill photo for an Indian residential rental building.',
    'Classify the image as "water_meter" or "eb_bill" (BESCOM/TNEB electricity bill or sub-meter), match it to one of the candidate units below, and extract the reading/bill fields.',
    '',
    'Candidate Units JSON:',
    JSON.stringify(candidateUnits),
    '',
    'Rules for WATER METERS:',
    '- Read the printed serial number at the bottom of the dial (often formatted like 1052360-11/22) and match it against water_rr_number_1 (slot 1) or water_rr_number_2 (slot 2).',
    '- Also inspect the inside of the red flip cap / housing for any handwritten floor label or note (e.g., "G floor", "1st floor", "2nd floor", tenant name) as a backup match hint.',
    '- Extract the main odometer digits as water_odometer_reading ONLY if every digit is clearly legible. If condensation, water droplets, fog, or glare obscure digits, return water_odometer_reading: null and low_confidence: true.',
    '',
    'Rules for BESCOM / TNEB ELECTRICITY BILLS:',
    '- Read the printed RR No. and/or Account ID and match against eb_rr_number or eb_account_number.',
    '- Extract Net Payable / Bill Amount (INR) as eb_bill_amount.',
    '- Extract Bill Date as eb_bill_date (strict YYYY-MM-DD format) and Payment Due Date as eb_due_date (strict YYYY-MM-DD format).',
    '- If any critical bill number is unreadable, set low_confidence: true.',
    '',
    'Return JSON only matching the schema.',
  ].join('\n');

  const response = await ai.models.generateContent({
    model: 'gemini-4-hydrogen',
    contents: {
      parts: [
        {
          inlineData: {
            mimeType,
            data: cleanBase64,
          },
        },
        { text: promptText },
      ],
    },
    config: {
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          photo_kind: {
            type: Type.STRING,
            description: 'One of "water_meter", "eb_bill", or "unknown".',
          },
          matched_unit_id: {
            type: Type.STRING,
            nullable: true,
            description: 'The id of the matching unit from Candidate Units, or null if unmatched.',
          },
          matched_water_meter_slot: {
            type: Type.INTEGER,
            nullable: true,
            description: '1 if matched water_rr_number_1, 2 if matched water_rr_number_2, otherwise null.',
          },
          detected_serial_or_rr: {
            type: Type.STRING,
            description: 'Printed water meter serial (e.g. 1052360-11/22) or BESCOM RR No.',
          },
          detected_account_id: {
            type: Type.STRING,
            description: 'Printed BESCOM Account ID if separately shown.',
          },
          handwritten_floor_hint: {
            type: Type.STRING,
            description: 'Handwritten floor label inside red cap or margin, if any.',
          },
          water_odometer_reading: {
            type: Type.NUMBER,
            nullable: true,
            description: 'Clearly legible water meter odometer digits, or null if obscured by condensation/droplets.',
          },
          eb_bill_amount: {
            type: Type.NUMBER,
            nullable: true,
            description: 'Net payable BESCOM electricity bill amount in INR, or null if not clearly visible.',
          },
          eb_bill_date: {
            type: Type.STRING,
            nullable: true,
            description: 'BESCOM Bill Date in YYYY-MM-DD format, or null if not clearly shown.',
          },
          eb_due_date: {
            type: Type.STRING,
            nullable: true,
            description: 'BESCOM Payment Due Date in YYYY-MM-DD format, or null if not clearly shown.',
          },
          low_confidence: {
            type: Type.BOOLEAN,
            description: 'True if condensation, droplets, blur, or glare obscure the digits or ID.',
          },
          confidence_reason: {
            type: Type.STRING,
            description: 'Short explanation of match and legibility.',
          },
        },
        required: [
          'photo_kind',
          'detected_serial_or_rr',
          'handwritten_floor_hint',
          'low_confidence',
          'confidence_reason',
        ],
      },
    },
  });

  const parsed = JSON.parse((response.text || '{}').trim()) as Partial<BulkMeterVisionResult>;
  return applyDeterministicUnitMatching(parsed, candidateUnits);
}
