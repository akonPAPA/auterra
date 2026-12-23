// Generate clean schema.org JSON-LD payloads for Google/Yandex automatic indexing without exposing internal IDs.
import type { Product, ReviewSummary } from './types';

/** Resolve the configured canonical public site origin, or empty string when running strictly locally. */
export function publicOrigin() {
  return (process.env.PUBLIC_SITE_URL || '').replace(/\/+$/, '');
}

/** Serialize JSON-LD safely for inline <script type="application/ld+json"> without closing-tag injection. */
export function safeJsonLd(data: unknown) {
  return JSON.stringify(data).replace(/</g, '\\u003c');
}

/** Publish Organization + WebSite SearchAction so search engines enable sitelinks search box automatically. */
export function siteJsonLd() {
  const origin = publicOrigin();
  const baseUrl = origin || 'https://auterra.kz';
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'AutoPartsStore',
        '@id': `${baseUrl}/#organization`,
        name: 'AUTERRA group',
        url: baseUrl,
        logo: `${baseUrl}/icon.svg`,
        areaServed: { '@type': 'Country', name: 'Kazakhstan' },
        currenciesAccepted: 'KZT',
      },
      {
        '@type': 'WebSite',
        '@id': `${baseUrl}/#website`,
        url: baseUrl,
        name: 'AUTERRA group — каталог автозапчастей',
        inLanguage: 'ru',
        publisher: { '@id': `${baseUrl}/#organization` },
        potentialAction: {
          '@type': 'SearchAction',
          target: {
            '@type': 'EntryPoint',
            urlTemplate: `${baseUrl}/?q={search_term_string}`,
          },
          'query-input': 'required name=search_term_string',
        },
      },
    ],
  };
}

/** Publish visible catalog items as a schema.org ItemList for automated crawler discovery. */
export function catalogListJsonLd(products: Product[]) {
  const origin = publicOrigin();
  const baseUrl = origin || 'https://auterra.kz';
  return {
    '@context': 'https://schema.org',
    '@type': 'ItemList',
    numberOfItems: products.length,
    itemListElement: products.map((product, index) => ({
      '@type': 'ListItem',
      position: index + 1,
      name: product.title,
      url: `${baseUrl}/products/${encodeURIComponent(product.handle)}`,
    })),
  };
}

/** Publish Product + BreadcrumbList JSON-LD with SKU, MPN, Brand and honest KZT Offer metadata. */
export function productJsonLd(product: Product, label: string, rating?: ReviewSummary | null) {
  const origin = publicOrigin();
  const baseUrl = origin || 'https://auterra.kz';
  const productUrl = `${baseUrl}/products/${encodeURIComponent(product.handle)}`;
  return {
    '@context': 'https://schema.org',
    '@graph': [
      {
        '@type': 'BreadcrumbList',
        itemListElement: [
          { '@type': 'ListItem', position: 1, name: 'Каталог', item: baseUrl },
          { '@type': 'ListItem', position: 2, name: product.category_name, item: `${baseUrl}/?category=${encodeURIComponent(product.category)}` },
          { '@type': 'ListItem', position: 3, name: label, item: productUrl },
        ],
      },
      {
        '@type': 'Product',
        name: label,
        description: product.description,
        sku: product.article || undefined,
        mpn: product.article || undefined,
        category: product.category_name,
        brand: product.brand ? { '@type': 'Brand', name: product.brand } : undefined,
        url: productUrl,
        // Only moderated (approved) reviews feed the summary, so the markup reflects what visitors can read.
        aggregateRating: rating && rating.count > 0 && rating.average !== null
          ? { '@type': 'AggregateRating', ratingValue: rating.average, reviewCount: rating.count, bestRating: 5, worstRating: 1 }
          : undefined,
        offers: product.price !== null
          ? {
              '@type': 'Offer',
              priceCurrency: product.currency || 'KZT',
              price: product.price,
              availability: 'https://schema.org/PreOrder',
              url: productUrl,
            }
          : {
              '@type': 'Offer',
              priceCurrency: product.currency || 'KZT',
              availability: 'https://schema.org/PreOrder',
              url: productUrl,
            },
      },
    ],
  };
}

/** Publish FAQPage structured data on the VIN / FRAME selection page for rich search snippets. */
export function vinFaqJsonLd() {
  return {
    '@context': 'https://schema.org',
    '@type': 'FAQPage',
    mainEntity: [
      {
        '@type': 'Question',
        name: 'Как правильно ввести VIN-код для подбора запчастей?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'VIN состоит ровно из 17 латинских букв и цифр (без символов I, O и Q). AUTERRA group автоматически проверяет структуру ISO 3779, код производителя WMI, год выпуска и контрольный символ.',
        },
      },
      {
        '@type': 'Question',
        name: 'Что вводить для японских автомобилей с правым рулём?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Для автомобилей японского рынка без 17-значного VIN используйте номер кузова FRAME в формате КОД-НОМЕР (например, NZE141-1234567 или ACV40-0012345). Система распознаёт код кузова автоматически.',
        },
      },
      {
        '@type': 'Question',
        name: 'Передаётся ли мой VIN во внешние сервисы?',
        acceptedAnswer: {
          '@type': 'Answer',
          text: 'Нет. Проверка формата и расшифровка структуры выполняются внутри AUTERRA group, а подбор совместимых деталей подтверждает менеджер по оригинальным каталогам.',
        },
      },
    ],
  };
}
