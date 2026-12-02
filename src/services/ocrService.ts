import { GoogleGenAI, Type } from '@google/genai';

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
      ? 'Extract the total payable electricity bill amount (in INR) from this Indian common-area BESCOM / TNEB electricity bill screenshot or receipt, along with RR / Consumer Number, utility provider, and billing period.'
      : 'Extract the total payable electricity bill amount (in INR) from this Indian BESCOM / TNEB electricity bill screenshot or photo, along with RR / Account ID / Consumer Number, utility provider, and billing month.';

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
            description: 'Short summary of extracted bill amount.',
          },
        },
        required: ['bill_amount', 'confidence', 'notes'],
      },
    },
  });

  return JSON.parse((response.text || '{}').trim()) as EbOcrResult;
}
