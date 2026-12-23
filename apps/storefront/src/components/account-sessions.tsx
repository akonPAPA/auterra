'use client';
// Session management: shows where the account is signed in and lets the customer end other sessions.
import { useState } from 'react';
import { MonitorSmartphone, LogOut } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';

export type SessionRow = { id: string; created_at: string | null; last_seen_at: string | null; device?: string; current: boolean };

/** Render the session list and the "end other sessions" action with an explicit result message. */
export function AccountSessions({ initial }: { initial: SessionRow[] }) {
  const [rows, setRows] = useState<SessionRow[]>(initial);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState('');
  const [message, setMessage] = useState('');

  /** Reload the list after a revocation so the UI reflects the server, not an optimistic guess. */
  async function reload() {
    const response = await fetch('/api/account/sessions', { cache: 'no-store' });
    const data = await response.json();
    if (response.ok) setRows(data.sessions || []);
  }

  /** Ask the server to end every session except this one. */
  async function endOthers() {
    setBusy(true);
    setError('');
    setMessage('');
    try {
      const response = await fetch('/api/account/sessions', {
        method: 'DELETE',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ scope: 'others' }),
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Не удалось завершить сессии');
      setMessage(data.revoked > 0 ? `Завершено сессий: ${data.revoked}.` : 'Других активных сессий нет.');
      await reload();
    } catch (e) {
      setError((e as Error).message);
    } finally {
      setBusy(false);
    }
  }

  return <section className="account-security-row" aria-label="Активные сессии">
    <div>
      <h2><MonitorSmartphone size={15} className="inline mr-1" aria-hidden="true" />Активные сессии</h2>
      <p className="catalog-note">Каждая сессия — это браузер, где выполнен вход. Завершите лишние, если устройство потеряно.</p>
      <ul className="account-session-list">
        {rows.map((row) => <li key={row.id}>
          <span className="account-session-device">{row.device || `Сессия ${row.id}…`}</span>
          {row.current ? <span className="account-session-current">это устройство</span> : null}
          <span className="account-session-meta">
            {row.created_at ? `вход ${new Date(row.created_at).toLocaleDateString('ru-KZ')}` : ''}
            {row.last_seen_at ? ` · активность ${new Date(row.last_seen_at).toLocaleTimeString('ru-KZ')}` : ''}
          </span>
        </li>)}
        {!rows.length ? <li><span className="account-session-meta">Активных сессий не найдено.</span></li> : null}
      </ul>
      {error ? <Alert variant="destructive" className="mt-3"><AlertTitle>Не удалось</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
      {message ? <Alert className="mt-3"><AlertTitle>Готово</AlertTitle><AlertDescription>{message}</AlertDescription></Alert> : null}
    </div>
    <Button type="button" variant="outline" disabled={busy || rows.filter((row) => !row.current).length === 0} onClick={endOthers}>
      <LogOut size={16} data-icon="inline-start" />
      {busy ? 'Завершаем…' : 'Завершить другие сессии'}
    </Button>
  </section>;
}
