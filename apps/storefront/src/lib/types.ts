// Public projections intentionally exclude ERP internals, supplier costs and private customer data.
export type Product = { id: string; handle: string; title: string; description: string; brand: string; article: string; variant_id: string; category: string; category_name: string; demo: boolean; price: number | null; currency: string; availability: string; thumbnail: string | null; image_index: number | null };
export type Cart = { id: string; items: { id: string; title: string; variant_id: string; quantity: number; unit_price: number }[] };
