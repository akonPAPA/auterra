// Manager-only account queue: assign the per-client discount and activate or block an account.
// Every change is versioned so two managers cannot silently overwrite each other.
import { defineRouteConfig } from '@medusajs/admin-sdk';
import { Users } from '@medusajs/icons';
import { Container, Heading, Button, Table, Text, Badge, Input } from '@medusajs/ui';
import { useEffect, useState } from 'react';
import { adminApi } from '../../lib/api';

const statusLabels: Record<string, string> = { pending: 'Проверяется', active: 'Активен', blocked: 'Заблокирован' };
const presets = [0, 5, 10, 15, 20];
const actionLabels: Record<string, string> = {
  registered: 'регистрация на сайте',
  profile_updated: 'клиент обновил профиль',
  updated: 'изменено менеджером',
  seeded: 'создан тестовыми данными',
};

/** Render an audit entry for managers without changing the stored machine-readable record. */
function eventLabel(entry: { action?: string; detail?: string }) {
  if (entry.action === 'updated' && entry.detail) {
    return entry.detail
      .replace(/discount (\d+)% → (\d+)%/g, 'скидка $1% → $2%')
      .replace(/status (\w+) → (\w+)/g, (_, from: string, to: string) => `статус «${statusLabels[from] ?? from}» → «${statusLabels[to] ?? to}»`);
  }
  return actionLabels[entry.action ?? ''] ?? entry.detail ?? entry.action ?? '';
}

/** Translate service codes into manager-facing text. */
function message(code: string) {
  switch (code) {
    case 'VERSION_CONFLICT': return 'Данные уже изменены другим менеджером. Список обновлён — повторите действие.';
    case 'INVALID_UPDATE': return 'Скидка должна быть целым числом от 0 до 50.';
    case 'NOT_FOUND': return 'Клиент не найден.';
    default: return code;
  }
}

/** Render the queue with an inline discount editor per row. */
export default function CustomerAccountsPage() {
  const [accounts, setAccounts] = useState<any[]>([]);
  const [count, setCount] = useState(0);
  const [offset, setOffset] = useState(0);
  const [filter, setFilter] = useState('');
  const [search, setSearch] = useState('');
  const [query, setQuery] = useState('');
  const [error, setError] = useState('');
  const [notice, setNotice] = useState('');
  const [busy, setBusy] = useState('');
  const [loading, setLoading] = useState(true);
  const [drafts, setDrafts] = useState<Record<string, string>>({});

  /** Reload the current page after a mutation or explicit refresh. */
  async function refresh() {
    setLoading(true);
    try {
      const params = new URLSearchParams({ offset: String(offset) });
      if (filter) params.set('status', filter);
      if (query) params.set('q', query);
      const data = await adminApi(`/admin/accounts?${params}`);
      setAccounts(data.accounts);
      setCount(data.count);
      setDrafts(Object.fromEntries(data.accounts.map((a: any) => [a.id, String(a.discount_percent)])));
      setError('');
    } catch (e) { setError(message((e as Error).message)); } finally { setLoading(false); }
  }
  useEffect(() => { void refresh(); }, [offset, filter, query]);
  useEffect(() => {
    const timer = setTimeout(() => { setOffset(0); setQuery(search.trim().length >= 2 ? search.trim() : ''); }, 300);
    return () => clearTimeout(timer);
  }, [search]);

  /** Send one versioned change and surface a conflict instead of retrying blindly. */
  async function save(account: any, changes: { discount_percent?: number; status?: string }) {
    if (changes.status === 'blocked' && !window.confirm(`Заблокировать ${account.email}? Клиент потеряет скидку, не сможет входить в новых сессиях и оставлять отзывы.`)) return;
    setBusy(account.id); setError(''); setNotice('');
    try {
      const body = {
        discount_percent: changes.discount_percent ?? account.discount_percent,
        ...(changes.status ? { status: changes.status } : {}),
        version: account.version,
      };
      await adminApi(`/admin/accounts/${account.id}`, { method: 'POST', body: JSON.stringify(body) });
      setNotice(`${account.email}: изменения сохранены.`);
      await refresh();
    } catch (e) {
      setError(message((e as Error).message));
      if ((e as Error).message === 'VERSION_CONFLICT') await refresh();
    } finally { setBusy(''); }
  }

  return <Container>
    <div className="flex items-center justify-between">
      <Heading>Клиенты и скидки</Heading>
      <Button variant="secondary" onClick={refresh} isLoading={loading}>Обновить</Button>
    </div>
    <Text className="my-3">Скидка применяется к публичным ценам и фиксируется в заявке на момент отправки. Максимум — 50%. Новые клиенты получают статус «Проверяется» — активируйте их после проверки.</Text>
    <div className="my-3 flex flex-wrap items-center gap-2">
      {['', 'pending', 'active', 'blocked'].map((value) => <Button key={value || 'all'} size="small" variant={filter === value ? 'primary' : 'secondary'} onClick={() => { setOffset(0); setFilter(value); }}>
        {value ? statusLabels[value] : 'Все'}
      </Button>)}
      <Input type="search" size="small" className="ml-auto w-72" placeholder="Поиск: email, имя, компания, телефон" value={search} onChange={(e) => setSearch(e.target.value.slice(0, 100))} />
    </div>
    {error ? <Text className="my-3 text-ui-fg-error" role="alert">{error}</Text> : null}
    {notice ? <Text className="my-3 text-ui-fg-interactive" role="status">{notice}</Text> : null}

    <Table>
      <Table.Header><Table.Row>
        <Table.HeaderCell>Клиент</Table.HeaderCell>
        <Table.HeaderCell>Компания и контакты</Table.HeaderCell>
        <Table.HeaderCell>Статус</Table.HeaderCell>
        <Table.HeaderCell>Скидка, %</Table.HeaderCell>
        <Table.HeaderCell>Действия</Table.HeaderCell>
      </Table.Row></Table.Header>
      <Table.Body>
        {accounts.map((account) => {
          const last = account.history?.slice(-1)[0];
          const draft = drafts[account.id] ?? String(account.discount_percent);
          return <Table.Row key={account.id} className="align-top">
            <Table.Cell className="py-3 align-top">
              <strong>{account.name}</strong>
              <div className="text-xs"><a className="text-ui-fg-interactive" href={`mailto:${account.email}`}>{account.email}</a></div>
              <Text size="xsmall">с {new Date(account.created_at).toLocaleDateString('ru-RU')}</Text>
            </Table.Cell>
            <Table.Cell className="py-3 align-top">
              <div>{account.company || '—'}</div>
              <div className="text-xs">{account.phone || '—'}</div>
              {account.whatsapp ? <a className="text-xs text-ui-fg-interactive" href={`https://wa.me/${account.whatsapp.replace(/\D/g, '')}`} target="_blank" rel="noreferrer">WhatsApp {account.whatsapp}</a> : <div className="text-xs">WhatsApp —</div>}
              {last ? <Text size="xsmall" className="mt-1">{new Date(last.at).toLocaleDateString('ru-RU')}: {eventLabel(last)}</Text> : null}
            </Table.Cell>
            <Table.Cell className="py-3 align-top"><Badge color={account.status === 'active' ? 'green' : account.status === 'blocked' ? 'red' : 'orange'}>{statusLabels[account.status]}</Badge></Table.Cell>
            <Table.Cell className="py-3 align-top">
              <Input type="number" min={0} max={50} value={draft} onChange={(e) => setDrafts((prev) => ({ ...prev, [account.id]: e.target.value }))} className="w-20" aria-label={`Скидка ${account.email}`} />
              <div className="mt-1 flex flex-wrap gap-1">
                {presets.map((value) => <button key={value} type="button" className={`rounded border px-1.5 text-xs ${draft === String(value) ? 'border-ui-fg-interactive text-ui-fg-interactive' : 'border-ui-border-base text-ui-fg-subtle'}`} onClick={() => setDrafts((prev) => ({ ...prev, [account.id]: String(value) }))}>{value}</button>)}
              </div>
            </Table.Cell>
            <Table.Cell className="py-3 align-top">
              <div className="flex flex-wrap gap-2">
                <Button
                  size="small"
                  disabled={Boolean(busy) || draft === String(account.discount_percent)}
                  isLoading={busy === account.id}
                  onClick={() => {
                    const value = Number(draft);
                    if (!Number.isInteger(value) || value < 0 || value > 50) { setError(message('INVALID_UPDATE')); return; }
                    void save(account, { discount_percent: value });
                  }}
                >Сохранить скидку</Button>
                {account.status !== 'active' ? <Button size="small" variant="secondary" disabled={Boolean(busy)} onClick={() => void save(account, { status: 'active' })}>Активировать</Button> : null}
                {account.status !== 'blocked' ? <Button size="small" variant="danger" disabled={Boolean(busy)} onClick={() => void save(account, { status: 'blocked' })}>Заблокировать</Button> : null}
              </div>
            </Table.Cell>
          </Table.Row>;
        })}
      </Table.Body>
    </Table>
    {!accounts.length && !loading ? <Text className="py-8">{query ? `По запросу «${query}» никого не найдено.` : 'Клиентов пока нет.'}</Text> : null}
    <div className="mt-5 flex items-center justify-end gap-3">
      <Text size="small">Всего: {count}</Text>
      <Button variant="secondary" disabled={!offset} onClick={() => setOffset(Math.max(0, offset - 50))}>Назад</Button>
      <Button variant="secondary" disabled={offset + 50 >= count} onClick={() => setOffset(offset + 50)}>Далее</Button>
    </div>
  </Container>;
}
export const config = defineRouteConfig({ label: 'Клиенты и скидки', icon: Users });
