// Real VIN / FRAME lookup page with NHTSA vPIC decoding, catalog parts search and OEM fitment handoff.
import { Suspense } from 'react';
import Link from 'next/link';
import { SiteShell } from '@/components/site-shell';
import { VehicleFinder } from '@/components/vehicle-finder';
import { safeJsonLd, vinFaqJsonLd } from '@/lib/seo';

export const metadata = {
  title: 'Поиск и подбор запчастей по VIN / FRAME',
  description: 'Расшифровка VIN через NHTSA vPIC и базу ISO 3779 / JDM FRAME, поиск запчастей по каталогу и заявка на OEM-подбор в AUTERRA group.',
};

/** Present real VIN decoding, catalog lookup and OEM manager verification without wrapper bloat. */
export default function VinPage() {
  return <Suspense><SiteShell><div className="container">
    <script type="application/ld+json" dangerouslySetInnerHTML={{ __html: safeJsonLd(vinFaqJsonLd()) }} />
    <div className="breadcrumbs"><Link href="/">Каталог</Link><span>/</span><span>Поиск по VIN / FRAME</span></div>
    <div className="page-heading">
      <div>
        <h1>Поиск запчастей по VIN / FRAME</h1>
        <p className="page-subtitle">Расшифровка автомобиля по базе NHTSA vPIC и ISO 3779 / JDM с поиском по каталогу AUTERRA group</p>
      </div>
    </div>
    <div className="vin-layout">
      <VehicleFinder />
      <aside className="vin-guide">
        <h2>Справка по номерам</h2>
        <p><strong>VIN (17 символов)</strong> — международный номер кузова из техпаспорта (СТС). Не содержит букв <code>I</code>, <code>O</code> и <code>Q</code>.</p>
        <h3>Японский номер FRAME</h3>
        <p>Для праворульных автомобилей без VIN вводите код кузова через дефис, например <code>NZE141-1234567</code> или <code>GRJ150-0012345</code>.</p>
        <h3>Проверка совместимости</h3>
        <p>Онлайн-декодер определяет марку, модель, год и двигатель. Окончательную совместимость по заводскому OEM-каталогу подтверждает менеджер до оплаты.</p>
        <Link href="/">← Вернуться в каталог</Link>
      </aside>
    </div>
  </div></SiteShell></Suspense>;
}
