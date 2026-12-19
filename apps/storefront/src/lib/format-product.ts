/** Build the public product line: name | артикул | модель | бренд (empty segments omitted). */
export type ProductLabelParts = {
  title?: string | null;
  article?: string | null;
  model?: string | null;
  brand?: string | null;
};

/** Join identity parts with " | " for catalog, search, cart, and confirmation surfaces. */
export function formatProductLabel(parts: ProductLabelParts): string {
  const segments = [parts.title, parts.article, parts.model, parts.brand]
    .map((value) => (typeof value === 'string' ? value.trim() : ''))
    .filter((value, index, all) => value.length > 0 && all.indexOf(value) === index);
  return segments.join(' | ');
}
