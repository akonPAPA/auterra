// Describe the limited data collected by the local request pilot and flag the production policy prerequisite.
import { Suspense } from 'react';
import { SiteShell } from '@/components/site-shell';
export const metadata = { title: 'Обработка данных заявки' };

/** Disclose the current data flow without inventing legal contacts or retention terms for the business. */
export default function PrivacyPage() {
  return <Suspense><SiteShell><div className="container checkout-layout"><div className="surface"><h1>Данные заявки</h1><p className="detail-description">Форма сохраняет имя, телефон, город, способ получения, комментарий и выбранные детали для рассмотрения заявки AUTERRA. При подборе по автомобилю дополнительно сохраняются VIN / FRAME, указанные вами марка, модель, год, двигатель и описание детали. Данные доступны авторизованным менеджерам магазина. Проверка структуры номера выполняется внутри AUTERRA; внешним VIN-сервисам он не передаётся.</p><p className="detail-description">Технические cookies связывают браузер с его корзиной и заявками. Они не содержат контактных данных. Ссылка на заявку открывается только в браузере владельца с сохранённой сессией.</p><p className="detail-description">Это локальная тестовая версия. Используйте тестовые контакты. Перед публичным запуском владелец должен утвердить политику обработки, сроки хранения и контакт для обращений.</p></div></div></SiteShell></Suspense>;
}
