// Explain the actual quote-first ordering flow without promising unconfigured delivery or payment services.
import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
export const metadata = { title: 'Как заказать и получить детали' };

/** Show the supported customer journey and explicitly deferred delivery/payment confirmation. */
export default function HelpPage() {
  return <Suspense><SiteShell><div className="container checkout-layout"><div className="surface"><h1>Как заказать</h1><ol className="my-6 flex list-decimal flex-col gap-4 pl-6 text-muted-foreground"><li>Найдите деталь по названию, бренду или артикулу.</li><li>Добавьте нужное количество в корзину.</li><li>Отправьте заявку с контактами и городом.</li><li>Менеджер уточнит цену, наличие и совместимость перед подтверждением покупки.</li></ol><h2 id="delivery" className="mt-8 text-xl font-semibold">Доставка и самовывоз</h2><p className="detail-description">Доступность, адрес, стоимость и срок получения согласуются с менеджером. Выбор способа получения в заявке — пожелание клиента, а не подтверждённая доставка.</p><h2 className="text-xl font-semibold">Оплата</h2><p className="detail-description">Онлайн-оплата ещё не подключена. Отправка заявки не списывает деньги и не резервирует товар.</p></div></div></SiteShell></Suspense>;
}
