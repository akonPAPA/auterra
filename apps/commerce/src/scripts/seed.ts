// Seed only explicitly marked demo catalog data; no fixture is represented as authoritative price or stock.
import type { ExecArgs } from '@medusajs/framework/types';
import { createProductsWorkflow, createProductCategoriesWorkflow, createRegionsWorkflow, createSalesChannelsWorkflow, createApiKeysWorkflow, linkSalesChannelsToApiKeyWorkflow, updateStoresWorkflow } from '@medusajs/medusa/core-flows';
import { ContainerRegistrationKeys, Modules } from '@medusajs/framework/utils';
import { writeFile, mkdir } from 'node:fs/promises';
import path from 'node:path';

/** Populate an idempotent development sales channel, region and quote-only demo assortment. */
export default async function seed({ container }: ExecArgs) {
  const query = container.resolve(ContainerRegistrationKeys.QUERY);
  const existingChannels = await container.resolve(Modules.SALES_CHANNEL).listSalesChannels({ name: 'AUTERRA' });
  const channel = existingChannels[0] || (await createSalesChannelsWorkflow(container).run({ input: { salesChannelsData: [{ name: 'AUTERRA' }] } })).result[0];
  const existingRegions = await container.resolve(Modules.REGION).listRegions({ name: 'Казахстан' });
  const region = existingRegions[0] || (await createRegionsWorkflow(container).run({ input: { regions: [{ name: 'Казахстан', currency_code: 'kzt', countries: ['kz'], payment_providers: [] }] } })).result[0];
  const stores = await container.resolve(Modules.STORE).listStores();
  await updateStoresWorkflow(container).run({ input: { selector: { id: stores[0].id }, update: { supported_currencies: [{ currency_code: 'kzt', is_default: true }], default_sales_channel_id: channel.id } } });
  const keys = await container.resolve(Modules.API_KEY).listApiKeys({ title: 'AUTERRA storefront' });
  const apiKey = keys[0] || (await createApiKeysWorkflow(container).run({ input: { api_keys: [{ title: 'AUTERRA storefront', type: 'publishable', created_by: '' }] } })).result[0];
  if (!keys.length) await linkSalesChannelsToApiKeyWorkflow(container).run({ input: { id: apiKey.id, add: [channel.id] } });
  const categories = [ ['brakes', 'Тормозная система'], ['filters', 'Фильтры'], ['suspension', 'Подвеска'], ['engine', 'Двигатель'] ];
  for (const [handle, name] of categories) {
    const found = await container.resolve(Modules.PRODUCT).listProductCategories({ handle });
    if (!found.length) await createProductCategoriesWorkflow(container).run({ input: { product_categories: [{ handle, name, is_active: true }] } });
  }
  const products = [
    ['brake-disc', 'Диск тормозной передний', 'BREMBO', '09.B345.11', 'brakes', 0],
    ['oil-filter', 'Фильтр масляный', 'MANN-FILTER', 'W712/95', 'filters', 1],
    ['brake-pads', 'Колодки тормозные', 'BREMBO', 'P85150', 'brakes', 2],
    ['shock-absorber', 'Амортизатор', 'KYB', '334838', 'suspension', 3],
    ['spark-plug', 'Свеча зажигания', 'BOSCH', '0242235668', 'engine', 4],
    ['air-filter', 'Фильтр воздушный', 'MANN-FILTER', 'C27009', 'filters', 5],
  ];
  for (const [handle, title, brand, sku, categoryHandle, imageIndex] of products) {
    const { data: found } = await query.graph({ entity: 'product', fields: ['id'], filters: { handle } });
    if (found.length) continue;
    const cat = await container.resolve(Modules.PRODUCT).listProductCategories({ handle: String(categoryHandle) });
    await createProductsWorkflow(container).run({ input: { products: [{
      title: String(title), handle: String(handle), status: 'published',
      description: 'Демонстрационная карточка. Совместимость, цена и наличие подтверждаются менеджером по данным поставщика или 1С.',
      metadata: { brand, demo: true, image_index: imageIndex, request_only: true },
      category_ids: [cat[0].id], sales_channels: [{ id: channel.id }],
      options: [{ title: 'Вариант', values: ['Стандарт'] }],
      variants: [{ title: 'Стандарт', sku: String(sku), manage_inventory: false, options: { 'Вариант': 'Стандарт' }, prices: [{ currency_code: 'kzt', amount: 0 }] }],
    }] } });
  }
  const dir = path.resolve(process.cwd(), '../../data');
  await mkdir(dir, { recursive: true });
  await writeFile(path.join(dir, 'store-config.json'), JSON.stringify({ region: region.id, publishableKey: apiKey.token }));
  console.log('AUTERRA: demo catalog seeded; checkout disabled.');
}
