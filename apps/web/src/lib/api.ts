import { useCallback, useEffect, useState } from 'react';

export class ApiError extends Error {
  constructor(public status: number, message: string) { super(message); }
}

export async function api<T>(path: string, init?: { method?: string; body?: unknown; signal?: AbortSignal; keepalive?: boolean }) {
  let result;
  try {
    result = await fetch(path, {
      method: init?.method, signal: init?.signal, keepalive: init?.keepalive,
      credentials: 'same-origin', headers: init?.body === undefined ? undefined : { 'Content-Type': 'application/json' },
      body: init?.body === undefined ? undefined : JSON.stringify(init.body)
    });
  } catch (error) {
    if (init?.signal?.aborted) throw error;
    throw new ApiError(0, 'No se pudo contactar con UmbraStream.');
  }
  if (!result.ok) {
    if (result.status === 401 && !path.startsWith('/api/auth/')) window.dispatchEvent(new Event('nova:session-expired'));
    const detail = await result.json().catch(() => null);
    throw new ApiError(result.status, detail?.message || 'No se pudo completar la solicitud.');
  }
  return (result.status === 204 ? undefined : await result.json()) as T;
}

export function errorText(error: unknown) {
  return error instanceof Error ? error.message : 'Ha ocurrido un error inesperado.';
}

export function useDebouncedValue<T>(value: T, delay: number) {
  const [settled, setSettled] = useState(value);
  useEffect(() => {
    const timer = setTimeout(() => setSettled(value), delay);
    return () => clearTimeout(timer);
  }, [value, delay]);
  return settled;
}

export function useResource<T>(url: string | null, interval?: number) {
  const [state, setState] = useState<{ url: string | null; data?: T; error?: string; loading: boolean }>({ url, loading: Boolean(url) });
  const [revision, setRevision] = useState(0);
  const refresh = useCallback(() => setRevision(current => current + 1), []);
  useEffect(() => {
    if (!url) return;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let paused = false;
    const resume = () => {
      if (!document.hidden && paused) {
        paused = false;
        void load();
      }
    };
    const load = async () => {
      try {
        const data = await api<T>(url, { signal: controller.signal });
        if (!controller.signal.aborted) setState({ url, data, loading: false });
      } catch (error) {
        if (!controller.signal.aborted) setState(current => ({ url, data: current.url === url ? current.data : undefined, loading: false, error: errorText(error) }));
      } finally {
        if (interval && !controller.signal.aborted) timer = setTimeout(() => {
          if (document.hidden) paused = true;
          else void load();
        }, interval);
      }
    };
    void load();
    if (interval) document.addEventListener('visibilitychange', resume);
    return () => { controller.abort(); clearTimeout(timer); if (interval) document.removeEventListener('visibilitychange', resume); };
  }, [url, revision, interval]);

  return { ...(state.url === url ? state : { data: undefined, error: undefined, loading: Boolean(url) }), refresh };
}
