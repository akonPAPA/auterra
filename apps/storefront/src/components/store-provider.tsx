'use client';
// Synchronize the cart with the server; client state is only a view, never the authoritative basket.
import { createContext, useCallback, useContext, useEffect, useRef, useState } from 'react';
import { toast } from 'sonner';
import type { Cart, RecentRequest } from '@/lib/types';

export const CITIES = ['Алматы', 'Астана', 'Шымкент', 'Караганда', 'Актобе', 'Атырау', 'Усть-Каменогорск'] as const;

type Context = {
  cart: Cart | null;
  loading: boolean;
  busy: boolean;
  open: boolean;
  setOpen: (v: boolean) => void;
  city: string;
  setCity: (value: string) => void;
  recentRequests: RecentRequest[];
  rememberRequest: (entry: RecentRequest) => void;
  refresh: () => Promise<void>;
  mutate: (input: Record<string, unknown>) => Promise<boolean>;
};
const StoreContext = createContext<Context | null>(null);

const CITY_KEY = 'auterra-city';
const REQUESTS_KEY = 'auterra-recent-requests';

/** Read saved browser preferences safely even in restricted or private-browsing contexts. */
function readStorage<T>(key: string, fallback: T): T {
  try {
    const raw = localStorage.getItem(key);
    return raw ? (JSON.parse(raw) as T) : fallback;
  } catch {
    return fallback;
  }
}

/** Provide one cart state, city widget state, and recent-request tracker across the storefront. */
export function StoreProvider({ children }: { children: React.ReactNode }) {
  const [cart, setCart] = useState<Cart | null>(null);
  const [loading, setLoading] = useState(true);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState(false);
  const [city, setCityState] = useState<string>('Алматы');
  const [recentRequests, setRecentRequests] = useState<RecentRequest[]>([]);
  const mutationRunning = useRef(false);

  const setCity = useCallback((value: string) => {
    setCityState(value);
    try { localStorage.setItem(CITY_KEY, JSON.stringify(value)); } catch { /* ignore */ }
  }, []);

  const rememberRequest = useCallback((entry: RecentRequest) => {
    setRecentRequests((prev) => {
      const next = [entry, ...prev.filter((item) => item.id !== entry.id)].slice(0, 8);
      try { localStorage.setItem(REQUESTS_KEY, JSON.stringify(next)); } catch { /* ignore */ }
      return next;
    });
  }, []);

  /** Re-read a basket after the server refreshes a changed price or quantity. */
  const refresh = useCallback(async () => {
    const response = await fetch('/api/cart');
    if (!response.ok) throw new Error('Корзина временно недоступна');
    const result = await response.json();
    setCart(result.cart);
  }, []);

  useEffect(() => {
    let active = true;
    setCityState(readStorage<string>(CITY_KEY, 'Алматы'));
    setRecentRequests(readStorage<RecentRequest[]>(REQUESTS_KEY, []));
    fetch('/api/cart')
      .then(async r => { if (!r.ok) throw new Error('Корзина временно недоступна'); return r.json(); })
      .then(r => { if (active) setCart(r.cart); })
      .catch(e => { if (active) toast.error(e.message); })
      .finally(() => { if (active) setLoading(false); });
    return () => { active = false; };
  }, []);

  /** Apply one server mutation and keep failures visible without replacing the existing basket. */
  const mutate = useCallback(async (input: Record<string, unknown>) => {
    if (mutationRunning.current) return false;
    mutationRunning.current = true;
    setBusy(true);
    try {
      const response = await fetch('/api/cart', { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input) });
      const result = await response.json();
      if (!response.ok) throw new Error(result.message);
      setCart(result.cart);
      return true;
    } catch (e) { toast.error((e as Error).message); return false; }
    finally { mutationRunning.current = false; setBusy(false); }
  }, []);

  return <StoreContext.Provider value={{ cart, loading, busy, open, setOpen, city, setCity, recentRequests, rememberRequest, refresh, mutate }}>{children}</StoreContext.Provider>;
}

/** Require cart controls to live within the shared storefront provider. */
export function useStore() { const value = useContext(StoreContext); if (!value) throw new Error('StoreProvider missing'); return value; }
