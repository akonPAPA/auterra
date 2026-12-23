// Require preview and explicit confirmation before a CSV/XLSX file changes the live public catalog.
import { defineRouteConfig } from '@medusajs/admin-sdk';
import { ArrowUpTray } from '@medusajs/icons';
import { Container, Heading, Button, Text, Table } from '@medusajs/ui';
import { useState } from 'react';
import { adminApi } from '../../lib/api';

/** Preview bounded catalog files, show row errors, then confirm the immutable saved preview. */
export default function CatalogImportPage() {
  const [preview, setPreview] = useState<any>(null); const [error, setError] = useState(''); const [busy, setBusy] = useState(false); const [result, setResult] = useState<any>(null);
  /** Convert the chosen local file to a bounded transport payload and ask the backend for a dry-run. */
  async function upload(file?: File) {
    if (!file) return; setError(''); setPreview(null); setResult(null);
    if (file.size > 2 * 1024 * 1024) { setError('Максимальный размер файла — 2 МБ'); return; }
    setBusy(true);
    try {
      const bytes = new Uint8Array(await file.arrayBuffer()); let text = '';
      for (let offset = 0; offset < bytes.length; offset += 8192) text += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
      const data = await adminApi('/admin/catalog-imports', { method: 'POST', body: JSON.stringify({ filename: file.name, content: btoa(text) }) }); setPreview(data.preview);
    } catch (e) { setError((e as Error).message); } finally { setBusy(false); }
  }
  /** Confirm only the previously previewed rows; errors prevent committing any batch. */
  async function confirm() { setBusy(true); setError(''); try { const data = await adminApi(`/admin/catalog-imports/${preview.id}/confirm`, { method: 'POST', body: '{}' }); setResult(data.result); } catch (e) { setError((e as Error).message); } finally { setBusy(false); } }
  return <Container><Heading>Импорт каталога</Heading><Text className="my-4">CSV или XLSX, до 2 МБ и 500 товаров. Колонки: title, brand, article, category, price, image_url, aliases. Цена, изображение и aliases необязательны. Альтернативные названия разделяются | (до 20 названий). Категории: brakes, filters, suspension, engine.</Text><Text className="my-4">Сначала проверьте предпросмотр. Повторный импорт обновляет товар по бренду и артикулу. Наличие и совместимость не импортируются как подтверждённые факты.</Text><label className="flex flex-col gap-2">Выберите файл<input type="file" accept=".csv,.xlsx" disabled={busy} onChange={e => upload(e.target.files?.[0])} /></label>
    {busy ? <Text className="my-4" role="status">Обработка…</Text> : null}{error ? <Text className="my-4 text-ui-fg-error" role="alert">{error}</Text> : null}
    {preview ? <><Heading level="h2" className="mt-6">Предпросмотр: {preview.rows.length} товаров</Heading>{preview.errors.map((e: any) => <Text key={e.row} className="text-ui-fg-error">Строка {e.row}: {e.error}</Text>)}<Table><Table.Header><Table.Row><Table.HeaderCell>Название</Table.HeaderCell><Table.HeaderCell>Бренд / артикул</Table.HeaderCell><Table.HeaderCell>Категория</Table.HeaderCell><Table.HeaderCell>Цена ₸</Table.HeaderCell><Table.HeaderCell>Другие названия</Table.HeaderCell></Table.Row></Table.Header><Table.Body>{preview.rows.map((r: any) => <Table.Row key={`${r.brand}:${r.article}`}><Table.Cell>{r.title}</Table.Cell><Table.Cell>{r.brand} · {r.article}</Table.Cell><Table.Cell>{r.category}</Table.Cell><Table.Cell>{r.price ?? 'По запросу'}</Table.Cell><Table.Cell>{r.aliases?.join(' · ') || '—'}</Table.Cell></Table.Row>)}</Table.Body></Table><Button className="mt-5" disabled={busy || !!preview.errors.length || !!result} onClick={confirm}>Подтвердить импорт</Button></> : null}
    {result ? <Text className="my-4" role="status">Импорт завершён. Обработано товаров: {result.processed}.</Text> : null}
  </Container>;
}
export const config = defineRouteConfig({ label: 'Импорт каталога', icon: ArrowUpTray });
