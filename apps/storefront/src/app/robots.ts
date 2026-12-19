// Keep customer confirmations and corporate/admin surfaces out of crawler indexes.
import type { MetadataRoute } from 'next';
/** Allow public catalog indexing while excluding customer-session and administrative routes. */
export default function robots(): MetadataRoute.Robots { return { rules: { userAgent: '*', allow: '/', disallow: ['/api/', '/checkout', '/requests/', '/workspace', '/admin'] } }; }
