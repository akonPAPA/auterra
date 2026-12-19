'use client';
// Kaspi-style interactive PDP gallery with click-to-zoom lightbox and structured specification tabs.
import { useState } from 'react';
import Link from 'next/link';
import { ZoomIn, ScanLine, ShieldCheck, Truck, PackageCheck, Copy, Check } from 'lucide-react';
import { toast } from 'sonner';
import { Dialog, DialogContent, DialogHeader, DialogTitle } from '@/components/ui/dialog';
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { Button } from '@/components/ui/button';
import { ProductImage } from './product';
import type { Product } from '@/lib/types';

/** Let buyers copy an exact OEM / article code in one click with visual confirmation. */
export function CopyArticleButton({ article }: { article: string }) {
  const [copied, setCopied] = useState(false);
  if (!article) return null;

  async function copy() {
    try {
      await navigator.clipboard.writeText(article);
      setCopied(true);
      toast.success(`Артикул ${article} скопирован`);
      setTimeout(() => setCopied(false), 1800);
    } catch {
      toast.error('Не удалось скопировать артикул');
    }
  }

  return <button type="button" onClick={copy} className="pdp-code-btn" aria-label={`Скопировать артикул ${article}`}>
    <span>Артикул: <strong>{article}</strong></span>
    {copied ? <Check size={14} className="text-primary" /> : <Copy size={14} />}
  </button>;
}

/** Clickable product photo with "Чтобы увеличить, нажмите на картинку" hint and zoom lightbox dialog. */
export function ProductGallery({ product, label }: { product: Product; label: string }) {
  const [zoomOpen, setZoomOpen] = useState(false);

  return <div className="pdp-gallery">
    <button
      type="button"
      className="pdp-zoom-stage"
      onClick={() => setZoomOpen(true)}
      aria-label={`Увеличить изображение: ${label}`}
    >
      <ProductImage product={product} />
      <span className="pdp-zoom-hint"><ZoomIn size={14} aria-hidden="true" />Чтобы увеличить, нажмите на картинку</span>
    </button>

    <div className="pdp-thumbs" aria-label="Миниатюры товара">
      <button type="button" className="pdp-thumb active" onClick={() => setZoomOpen(true)} aria-label="Основное изображение">
        <ProductImage product={product} />
      </button>
    </div>

    <Dialog open={zoomOpen} onOpenChange={setZoomOpen}>
      <DialogContent className="sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>{label}</DialogTitle>
        </DialogHeader>
        <div className="pdp-lightbox-body">
          <ProductImage product={product} />
          {product.demo ? <p className="catalog-note text-center">Иллюстрация демонстрационного товара. Реальное фото загружается из подтверждённого импорта.</p> : null}
        </div>
      </DialogContent>
    </Dialog>
  </div>;
}

/** Kaspi-style tabbed details below the main product card: specs, description, fulfillment, VIN check. */
export function ProductTabs({ product, label }: { product: Product; label: string }) {
  return <Tabs defaultValue="specs" className="pdp-tabs">
    <TabsList className="pdp-tabs-list" aria-label="Информация о товаре">
      <TabsTrigger value="specs">Характеристики</TabsTrigger>
      <TabsTrigger value="description">Описание</TabsTrigger>
      <TabsTrigger value="delivery">Наличие и получение</TabsTrigger>
      <TabsTrigger value="fitment">Подбор по VIN</TabsTrigger>
    </TabsList>

    <TabsContent value="specs" className="pdp-tab-panel">
      <h2>Характеристики {label}</h2>
      <dl className="detail-specs pdp-specs-table">
        <dt>Наименование</dt><dd>{product.title}</dd>
        <dt>Артикул / OEM</dt><dd>{product.article || 'Уточняется'}</dd>
        <dt>Бренд</dt><dd>{product.brand || 'Уточняется'}</dd>
        {product.model ? <><dt>Модель / применяемость</dt><dd>{product.model}</dd></> : null}
        <dt>Категория</dt><dd>{product.category_name}</dd>
        <dt>Наличие</dt><dd>Подтверждается менеджером по заявке</dd>
        <dt>Валюта</dt><dd>{product.currency}</dd>
      </dl>
    </TabsContent>

    <TabsContent value="description" className="pdp-tab-panel">
      <h2>Описание</h2>
      <p className="detail-description">{product.description || 'Подробные технические параметры, кросс-номера и применимость уточняются менеджером перед подтверждением заказа.'}</p>
    </TabsContent>

    <TabsContent value="delivery" className="pdp-tab-panel">
      <h2>Условия подтверждения и получения</h2>
      <div className="pdp-service-grid">
        <div className="pdp-service-item">
          <PackageCheck size={20} className="text-primary shrink-0" />
          <div>
            <strong>1. Подтверждение состава</strong>
            <p>После оформления заявки вы проверяете все позиции в окне подтверждения и получаете номер заявки.</p>
          </div>
        </div>
        <div className="pdp-service-item">
          <ShieldCheck size={20} className="text-primary shrink-0" />
          <div>
            <strong>2. Проверка наличия и цены</strong>
            <p>Менеджер подтверждает актуальную цену и наличие. Оплата не списывается до подтверждения.</p>
          </div>
        </div>
        <div className="pdp-service-item">
          <Truck size={20} className="text-primary shrink-0" />
          <div>
            <strong>3. Самовывоз или доставка</strong>
            <p>Способ и сроки получения согласовываются по выбранному городу. Статус доступен на странице заявки.</p>
          </div>
        </div>
      </div>
    </TabsContent>

    <TabsContent value="fitment" className="pdp-tab-panel">
      <h2>Проверка совместимости по VIN / FRAME</h2>
      <p className="detail-description">Одна и та же деталь может отличаться в зависимости от года выпуска, двигателя и комплектации автомобиля. Отправьте VIN или номер кузова (FRAME), чтобы менеджер проверил совместимость именно с вашей машиной.</p>
      <Button asChild><Link href={`/vin?${new URLSearchParams({ part: label })}`}><ScanLine data-icon="inline-start" />Проверить совместимость по VIN</Link></Button>
    </TabsContent>
  </Tabs>;
}
