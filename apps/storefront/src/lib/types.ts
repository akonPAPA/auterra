// Public projections intentionally exclude ERP internals, supplier costs and private customer data.
export type Product = { id: string; handle: string; title: string; description: string; brand: string; article: string; model?: string; vehicle_makes?: string[]; vehicle_models?: string[]; variant_id: string; category: string; category_name: string; demo: boolean; price: number | null; currency: string; availability: string; thumbnail: string | null; image_index: number | null; match_kind?: 'exact' | 'alias' | 'layout' | 'fuzzy' | 'related' };
export type SearchFacets = {
  total_in_query: number;
  categories: Record<string, number>;
  brands: { name: string; count: number }[];
  price_ranges: { id: string; label: string; count: number }[];
};
export type SearchResult = {
  products: Product[];
  count: number;
  offset: number;
  limit: number;
  brands: string[];
  facets?: SearchFacets;
  query: string;
  interpretation: string | null;
  suggested_query?: string | null;
  auto_intent?: { brand: string | null; category: string | null; article_like: boolean } | null;
  approximate: boolean;
  demo: boolean;
};
export type CartItem = {
  id: string;
  title: string;
  article: string;
  brand: string;
  model: string;
  handle?: string;
  thumbnail?: string | null;
  image_index?: number | null;
  demo?: boolean;
  variant_id: string;
  quantity: number;
  unit_price: number | null;
  /** Base price reduced by the customer's server-owned discount; null when the price is on request. */
  effective_unit_price?: number | null;
};
export type CartDiscount = { percent: number; base_total: number; total: number };
export type Cart = { id: string; quote_version: string; items: CartItem[]; discount?: CartDiscount | null };
export type RecentRequest = { id: string; created_at: string; type: 'cart' | 'fitment'; summary: string };
export type ReviewStatus = 'pending' | 'approved' | 'rejected';
export type PublicReview = { id: string; author: string; rating: number; text: string; verified_purchase: boolean; created_at: string | null };
export type OwnReview = PublicReview & { status: ReviewStatus; moderation_note: string; product: { handle: string; title: string }; updated_at: string | null };
export type ReviewSummary = { average: number | null; count: number; distribution: { stars: number; count: number }[] };
export type ProductReviews = { summary: ReviewSummary; reviews: PublicReview[]; count: number; offset: number; limit: number; own: OwnReview | null };
