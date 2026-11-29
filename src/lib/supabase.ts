import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { formatErrorMessage } from '../utils/errorFormat';

export const BILL_SCREENSHOTS_BUCKET = 'bill-screenshots';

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

export async function uploadBillScreenshot(
  file: File,
  folderPrefix: string
): Promise<string> {
  const client = requireSupabaseClient();
  const safeFolder = folderPrefix
    .replace(/[^a-zA-Z0-9/_-]/g, '-')
    .replace(/^\/+|\/+$/g, '');
  const extMatch = /\.([a-zA-Z0-9]{2,5})$/.exec(file.name);
  const ext = extMatch ? extMatch[1].toLowerCase() : 'jpg';
  const baseName = file.name
    .replace(/\.[^.]+$/, '')
    .replace(/[^a-zA-Z0-9_-]/g, '_')
    .slice(0, 40);
  const storagePath = `${safeFolder}/${Date.now()}-${baseName || 'bill'}.${ext}`;

  const { error } = await client.storage
    .from(BILL_SCREENSHOTS_BUCKET)
    .upload(storagePath, file, {
      cacheControl: '3600',
      upsert: true,
      contentType: file.type || 'image/jpeg',
    });

  if (error) {
    throw new Error(
      formatErrorMessage(
        error,
        'Could not upload screenshot to Supabase Storage bucket "bill-screenshots".'
      )
    );
  }

  const { data } = client.storage
    .from(BILL_SCREENSHOTS_BUCKET)
    .getPublicUrl(storagePath);

  if (!data?.publicUrl) {
    throw new Error('Uploaded file but failed to resolve public URL.');
  }

  return data.publicUrl;
}
