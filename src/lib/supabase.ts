import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { formatErrorMessage } from '../utils/errorFormat';

export const BILL_SCREENSHOTS_BUCKET = 'bill-screenshots';
export const METER_READINGS_BUCKET = 'meter-readings';

const env = (import.meta.env || {}) as Record<string, string | undefined>;
const supabaseUrl = (env.VITE_SUPABASE_URL || '').trim();
const supabaseAnonKey = (env.VITE_SUPABASE_ANON_KEY || '').trim();

export const isSupabaseConfigured = Boolean(supabaseUrl && supabaseAnonKey);

let clientInstance: SupabaseClient | null = null;

if (isSupabaseConfigured) {
  clientInstance = createClient(supabaseUrl, supabaseAnonKey, {
    auth: {
      persistSession: true,
      autoRefreshToken: true,
      detectSessionInUrl: true,
    },
  });
}

export const supabase: SupabaseClient | null = clientInstance;

export function requireSupabaseClient(): SupabaseClient {
  if (!clientInstance) {
    throw new Error(
      'Supabase is not configured. Set VITE_SUPABASE_URL and VITE_SUPABASE_ANON_KEY in your environment variables.'
    );
  }
  return clientInstance;
}

const MAX_IMAGE_DIMENSION = 1600;
const JPEG_COMPRESSION_QUALITY = 0.8;

/**
 * Resizes and compresses large mobile camera photos via HTML5 Canvas so Storage
 * uploads succeed fast and reliably without hitting payload/timeout limits.
 * Falls back cleanly to the original File if the browser cannot decode it.
 */
export async function compressImageForUpload(file: File): Promise<File> {
  if (!file.type.startsWith('image/')) return file;
  if (typeof document === 'undefined' || typeof Image === 'undefined') {
    return file;
  }

  // Skip canvas re-encoding for already tiny (< 220 KB) JPEGs/PNGs
  if (file.size <= 220 * 1024 && (file.type === 'image/jpeg' || file.type === 'image/png')) {
    return file;
  }

  let objectUrl: string | null = null;
  try {
    objectUrl = URL.createObjectURL(file);
    const img = await new Promise<HTMLImageElement>((resolve, reject) => {
      const imageEl = new Image();
      imageEl.onload = () => resolve(imageEl);
      imageEl.onerror = () => reject(new Error('Could not decode image for compression.'));
      imageEl.src = objectUrl!;
    });

    const srcW = img.naturalWidth || img.width;
    const srcH = img.naturalHeight || img.height;
    if (!srcW || !srcH) return file;

    const scale = Math.min(1, MAX_IMAGE_DIMENSION / Math.max(srcW, srcH));
    const targetW = Math.max(1, Math.round(srcW * scale));
    const targetH = Math.max(1, Math.round(srcH * scale));

    const canvas = document.createElement('canvas');
    canvas.width = targetW;
    canvas.height = targetH;
    const ctx = canvas.getContext('2d');
    if (!ctx) return file;

    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, targetW, targetH);
    ctx.drawImage(img, 0, 0, targetW, targetH);

    const compressedBlob = await new Promise<Blob | null>((resolve) =>
      canvas.toBlob(resolve, 'image/jpeg', JPEG_COMPRESSION_QUALITY)
    );

    if (!compressedBlob) return file;
    // If original was not resized and is smaller than re-encoded JPEG, keep original
    if (scale === 1 && compressedBlob.size >= file.size) {
      return file;
    }

    const baseName = file.name.replace(/\.[^.]+$/, '') || 'meter';
    return new File([compressedBlob], `${baseName}.jpg`, {
      type: 'image/jpeg',
      lastModified: Date.now(),
    });
  } catch {
    return file;
  } finally {
    if (objectUrl) {
      URL.revokeObjectURL(objectUrl);
    }
  }
}

async function uploadImageToStorageBucket(
  bucketName: string,
  file: File,
  folderPrefix: string
): Promise<string> {
  const client = requireSupabaseClient();
  const safeFolder = folderPrefix
    .replace(/[^a-zA-Z0-9/_-]/g, '-')
    .replace(/^\/+|\/+$/g, '');

  const preparedFile = await compressImageForUpload(file);

  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(preparedFile.name);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const baseName = preparedFile.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const storagePath = `${safeFolder}/${Date.now()}-${baseName || 'image'}.${ext}`;

  let uploadRes = await client.storage
    .from(bucketName)
    .upload(storagePath, preparedFile, {
      cacheControl: '3600',
      upsert: true,
      contentType: preparedFile.type || 'image/jpeg',
    });

  // Retry once with compressed JPEG if initial upload fails on oversized raw file
  if (uploadRes.error && preparedFile === file && file.type.startsWith('image/')) {
    const forcedCompressed = await compressImageForUpload(
      new File([file], file.name, { type: 'image/webp' })
    );
    if (forcedCompressed !== preparedFile) {
      uploadRes = await client.storage
        .from(bucketName)
        .upload(storagePath, forcedCompressed, {
          cacheControl: '3600',
          upsert: true,
          contentType: forcedCompressed.type || 'image/jpeg',
        });
    }
  }

  if (uploadRes.error) {
    throw new Error(
      formatErrorMessage(
        uploadRes.error,
        `Could not upload image to Supabase Storage bucket "${bucketName}".`
      )
    );
  }

  const { data } = client.storage.from(bucketName).getPublicUrl(storagePath);

  if (!data?.publicUrl) {
    throw new Error('Uploaded file but failed to resolve public URL.');
  }

  return data.publicUrl;
}

export async function uploadBillScreenshot(
  file: File,
  folderPrefix: string
): Promise<string> {
  return uploadImageToStorageBucket(BILL_SCREENSHOTS_BUCKET, file, folderPrefix);
}

export async function uploadMeterReadingScreenshot(
  file: File,
  folderPrefix: string
): Promise<string> {
  return uploadImageToStorageBucket(METER_READINGS_BUCKET, file, folderPrefix);
}
