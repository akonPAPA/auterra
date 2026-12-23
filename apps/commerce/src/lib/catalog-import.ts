// Parse bounded CSV/XLSX input into one canonical catalog shape without evaluating formulas or macros.
import { parse } from 'csv-parse/sync';
import ExcelJS from 'exceljs';
import { normalizeArticle } from './request-policy';
export type ImportRow = { title: string; brand: string; article: string; normalized_article: string; category: string; price: number | null; image_url: string | null; aliases: string[]; vehicle_makes: string[]; vehicle_models: string[] };
const categories = ['brakes', 'filters', 'suspension', 'engine'];

/** Check ZIP central-directory sizes before allowing an XLSX parser to allocate decompressed data. */
function validateXlsxArchive(buffer: Buffer) {
  let end = -1;
  for (let n = buffer.length - 22; n >= Math.max(0, buffer.length - 65557); n--) if (buffer.readUInt32LE(n) === 0x06054b50) { end = n; break; }
  if (end < 0) throw new Error('Некорректный XLSX архив');
  const entries = buffer.readUInt16LE(end + 10); let offset = buffer.readUInt32LE(end + 16); let bytes = 0;
  if (entries > 1000 || entries === 65535) throw new Error('Слишком сложный XLSX архив');
  for (let n = 0; n < entries; n++) {
    if (offset + 46 > buffer.length || buffer.readUInt32LE(offset) !== 0x02014b50) throw new Error('Некорректная структура XLSX');
    const size = buffer.readUInt32LE(offset + 24); bytes += size;
    if (size > 8 * 1024 * 1024 || bytes > 16 * 1024 * 1024) throw new Error('Распакованный XLSX слишком большой');
    offset += 46 + buffer.readUInt16LE(offset + 28) + buffer.readUInt16LE(offset + 30) + buffer.readUInt16LE(offset + 32);
  }
}

/** Read plain scalar cells only; formulas and rich/linked cell objects must be corrected in the source file. */
function scalar(value: ExcelJS.CellValue) {
  if (value === null || value === undefined) return '';
  if (typeof value === 'string' || typeof value === 'number') return String(value);
  throw new Error('Формулы, ссылки и сложные значения в XLSX не поддерживаются');
}

/** Produce a dry-run result with row-level errors and duplicate detection, never a partial silent import. */
export async function parseCatalog(filename: string, buffer: Buffer) {
  if (buffer.length > 2 * 1024 * 1024) throw new Error('Максимальный размер файла — 2 МБ');
  let raw: Record<string, string>[];
  if (/\.csv$/i.test(filename)) raw = parse(buffer, { columns: true, bom: true, skip_empty_lines: true, trim: true, max_record_size: 16000 });
  else if (/\.xlsx$/i.test(filename)) {
    validateXlsxArchive(buffer);
    const book = new ExcelJS.Workbook(); await book.xlsx.load(buffer as any);
    const sheet = book.worksheets[0];
    if (!sheet || sheet.rowCount > 501 || sheet.columnCount > 12) throw new Error('Допускается до 500 строк и 12 колонок');
    const header = (sheet.getRow(1).values as ExcelJS.CellValue[]).slice(1).map(scalar);
    raw = [];
    for (let index = 2; index <= sheet.rowCount; index++) {
      const row: Record<string, string> = {};
      header.forEach((key, n) => { row[key] = scalar(sheet.getRow(index).getCell(n + 1).value); });
      if (Object.values(row).some(Boolean)) raw.push(row);
    }
  } else throw new Error('Поддерживаются CSV и XLSX');
  if (raw.length > 500 || !raw.length) throw new Error('В файле должно быть от 1 до 500 товаров');
  const rows: ImportRow[] = []; const errors: Record<string, unknown>[] = []; const seen = new Set<string>();
  for (const [index, r] of raw.entries()) {
    const title = String(r.title || '').trim(); const brand = String(r.brand || '').trim().toUpperCase(); const article = String(r.article || '').trim();
    const normalized_article = normalizeArticle(article); const category = String(r.category || '').trim();
    const price = r.price?.trim() ? Number(r.price.replace(',', '.')) : null;
    const image_url = r.image_url?.trim() || null;
    const aliases = String(r.aliases || '').split('|').map(value => value.trim()).filter(Boolean);
    // Vehicle columns are optional navigation aids; an empty value means "not stated", never "fits everything".
    const vehicle_makes = String(r.vehicle_makes || '').split('|').map(value => value.trim()).filter(Boolean);
    const vehicle_models = String(r.vehicle_models || '').split('|').map(value => value.trim()).filter(Boolean);
    const key = `${normalizeArticle(brand)}:${normalized_article}`;
    let error = '';
    if (!title || title.length > 200 || !brand || brand.length > 80 || !normalized_article || article.length > 100) error = 'Проверьте title, brand, article';
    else if (!categories.includes(category)) error = 'category: brakes, filters, suspension или engine';
    else if (price !== null && (!Number.isFinite(price) || price <= 0 || price > 1000000000)) error = 'price должна быть положительной либо пустой';
    else if (image_url && (!/^https:\/\//.test(image_url) || image_url.length > 2000)) error = 'image_url: HTTPS URL либо пустое значение';
    else if (aliases.length > 20 || aliases.some(value => value.length > 60)) error = 'aliases: до 20 названий по 60 символов, разделённых |';
    else if (vehicle_makes.length > 10 || vehicle_makes.some(value => value.length > 60)) error = 'vehicle_makes: до 10 марок по 60 символов, разделённых |';
    else if (vehicle_models.length > 10 || vehicle_models.some(value => value.length > 60)) error = 'vehicle_models: до 10 моделей по 60 символов, разделённых |';
    else if (seen.has(key)) error = 'Дубликат бренда и артикула в файле';
    if (error) errors.push({ row: index + 2, error });
    else { seen.add(key); rows.push({ title, brand, article, normalized_article, category, price, image_url, aliases, vehicle_makes, vehicle_models }); }
  }
  return { rows, errors };
}
