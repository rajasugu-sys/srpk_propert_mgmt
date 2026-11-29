export interface EbOcrResult {
  bill_amount: number;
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
        reject(new Error('Failed to read image file'));
      }
    };
    reader.onerror = () => reject(new Error('Failed to read image file'));
    reader.readAsDataURL(file);
  });
}

import { AUTH_SESSION_STORAGE_KEY, getAuthFetchHeaders } from '../config/authConfig';
import { formatErrorMessage } from '../utils/errorFormat';

export async function extractBillOrMeterWithGemini(
  file: File,
  mode: 'eb_bill' | 'common_eb' | 'water_meter'
): Promise<EbOcrResult | WaterMeterOcrResult> {
  const imageBase64 = await fileToBase64(file);
  let authToken: string | undefined;
  try {
    const raw = sessionStorage.getItem(AUTH_SESSION_STORAGE_KEY);
    if (raw) {
      authToken = (JSON.parse(raw) as { authToken?: string }).authToken;
    }
  } catch {
    // ignore storage errors
  }

  const res = await fetch('/api/ocr/extract', {
    method: 'POST',
    headers: getAuthFetchHeaders(authToken, { 'Content-Type': 'application/json' }),
    body: JSON.stringify({
      imageBase64,
      mimeType: file.type || 'image/jpeg',
      mode,
    }),
  });

  const data = (await res.json().catch(() => ({}))) as {
    error?: unknown;
    extracted?: EbOcrResult | WaterMeterOcrResult;
  };
  if (!res.ok || !data.extracted) {
    throw new Error(
      formatErrorMessage(
        data.error !== undefined ? data.error : data,
        `OCR extraction failed (${res.status})`
      )
    );
  }

  return data.extracted;
}
