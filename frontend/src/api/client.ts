export const USER_ID_STORAGE_KEY = 'x_clone_user_id';

export class ApiError extends Error {
  readonly status: number;
  readonly code: string;
  readonly details?: unknown;

  constructor(status: number, code: string, message: string, details?: unknown) {
    super(message);
    this.name = 'ApiError';
    this.status = status;
    this.code = code;
    this.details = details;
  }
}

export function getStoredUserId(): string | null {
  try {
    return window.localStorage.getItem(USER_ID_STORAGE_KEY);
  } catch {
    return null;
  }
}

export function setStoredUserId(userId: string | null): void {
  try {
    if (userId) {
      window.localStorage.setItem(USER_ID_STORAGE_KEY, userId);
    } else {
      window.localStorage.removeItem(USER_ID_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors in restricted environments
  }
}

interface ErrorEnvelope {
  error?: {
    code?: unknown;
    message?: unknown;
    details?: unknown;
  };
}

export async function apiRequest<T>(path: string, opts: RequestInit = {}): Promise<T> {
  const headers = new Headers(opts.headers);
  if (!headers.has('Accept')) {
    headers.set('Accept', 'application/json');
  }
  if (opts.body !== undefined && !(opts.body instanceof FormData) && !headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }

  const storedUserId = getStoredUserId();
  if (storedUserId && !headers.has('x-user-id')) {
    headers.set('x-user-id', storedUserId);
  }

  const response = await fetch(path, {
    ...opts,
    headers,
  });

  let payload: unknown = null;
  const contentType = response.headers?.get('content-type') ?? '';
  if (response.status !== 204) {
    try {
      if (contentType.includes('application/json') || !contentType) {
        payload = await response.json();
      }
    } catch {
      payload = null;
    }
  }

  if (!response.ok) {
    const errObj = (payload as ErrorEnvelope | null)?.error;
    if (errObj && typeof errObj.message === 'string') {
      throw new ApiError(
        response.status,
        typeof errObj.code === 'string' ? errObj.code : 'API_ERROR',
        errObj.message,
        errObj.details,
      );
    }
    throw new ApiError(
      response.status,
      'HTTP_ERROR',
      response.statusText || `Request failed (${response.status})`,
    );
  }

  return payload as T;
}
