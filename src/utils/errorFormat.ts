/**
 * Defensively converts any thrown value, API error payload, or `{ code, message }`
 * object into a human-readable string so React never receives a raw object as a child.
 */
export function formatErrorMessage(
  err: unknown,
  fallback = 'An unexpected error occurred.'
): string {
  return extractErrorString(err, 0) || fallback;
}

function extractErrorString(err: unknown, depth: number): string {
  if (depth > 5 || err === null || err === undefined) return '';

  if (typeof err === 'string') {
    const trimmed = err.trim();
    if (!trimmed || trimmed === '[object Object]') return '';
    return trimmed;
  }

  if (typeof err === 'number' || typeof err === 'boolean' || typeof err === 'bigint') {
    return String(err);
  }

  if (err instanceof Error) {
    const errRecord = err as Error & {
      code?: unknown;
      error?: unknown;
      cause?: unknown;
    };
    const msg =
      err.message && err.message.trim() && err.message.trim() !== '[object Object]'
        ? err.message.trim()
        : '';

    const codeStr =
      typeof errRecord.code === 'string' || typeof errRecord.code === 'number'
        ? String(errRecord.code).trim()
        : '';

    if (msg) {
      return codeStr && !msg.includes(codeStr) ? `${msg} (Code: ${codeStr})` : msg;
    }

    if (errRecord.error !== undefined && errRecord.error !== err) {
      const nested = extractErrorString(errRecord.error, depth + 1);
      if (nested) return nested;
    }

    if (errRecord.cause !== undefined && errRecord.cause !== err) {
      const nestedCause = extractErrorString(errRecord.cause, depth + 1);
      if (nestedCause) return nestedCause;
    }

    return '';
  }

  if (Array.isArray(err)) {
    const parts = err
      .map((item) => extractErrorString(item, depth + 1))
      .filter(Boolean);
    if (parts.length > 0) return parts.join('; ');
    try {
      return JSON.stringify(err);
    } catch {
      return '';
    }
  }

  if (typeof err === 'object') {
    const rec = err as Record<string, unknown>;

    if (rec.error_description !== undefined && rec.error_description !== null) {
      const desc = extractErrorString(rec.error_description, depth + 1);
      if (desc) return desc;
    }

    if (rec.error !== undefined && rec.error !== null && rec.error !== err) {
      const nestedErr = extractErrorString(rec.error, depth + 1);
      if (nestedErr) return nestedErr;
    }

    const msgCandidate = rec.message ?? rec.detail ?? rec.msg ?? rec.reason;
    const codeStr =
      typeof rec.code === 'string' || typeof rec.code === 'number'
        ? String(rec.code).trim()
        : '';

    if (msgCandidate !== undefined && msgCandidate !== null && msgCandidate !== err) {
      const msg = extractErrorString(msgCandidate, depth + 1);
      if (msg) {
        return codeStr && !msg.includes(codeStr) ? `${msg} (Code: ${codeStr})` : msg;
      }
    }

    if (codeStr) {
      const statusText =
        typeof rec.status === 'string' && rec.status.trim()
          ? ` (${rec.status.trim()})`
          : '';
      return `Error code ${codeStr}${statusText}`;
    }

    try {
      const serialized = JSON.stringify(rec);
      return serialized && serialized !== '{}' ? serialized : '';
    } catch {
      return '';
    }
  }

  return '';
}

/**
 * Guarantees a value rendered inside JSX is always a primitive string (never an object).
 */
export function safeUiText(value: unknown, fallback = ''): string {
  if (value === null || value === undefined) return fallback;
  if (typeof value === 'string') return value;
  if (typeof value === 'number' || typeof value === 'boolean' || typeof value === 'bigint') {
    return String(value);
  }
  return formatErrorMessage(value, fallback);
}
