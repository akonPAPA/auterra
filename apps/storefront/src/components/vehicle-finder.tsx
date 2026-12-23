'use client';
// Real VIN (NHTSA vPIC live API + ISO 3779/3780) & Japanese FRAME decoder + live catalog part search + fitment request.
import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { useRouter, useSearchParams } from 'next/navigation';
import { ScanLine, Search, ArrowRight, LoaderCircle, AlertTriangle, Check } from 'lucide-react';
import { Button } from '@/components/ui/button';
import { Input } from '@/components/ui/input';
import { InputGroup, InputGroupInput, InputGroupAddon, InputGroupText } from '@/components/ui/input-group';
import { Field, FieldGroup, FieldLabel, FieldDescription, FieldSet, FieldLegend } from '@/components/ui/field';
import { Checkbox } from '@/components/ui/checkbox';
import { Alert, AlertTitle, AlertDescription } from '@/components/ui/alert';
import { Badge } from '@/components/ui/badge';
import { Tabs, TabsList, TabsTrigger } from '@/components/ui/tabs';
import { categories } from '@/lib/navigation';
import { formatProductLabel } from '@/lib/format-product';
import type { Product } from '@/lib/types';
import { AddToCart } from './product';
import { useStore } from './store-provider';
import { VoiceRecorder, voicePayload, type VoiceNote } from './voice-recorder';

type DecodedVehicleSpecs = {
  make: string | null;
  model: string | null;
  year: number | null;
  body: string | null;
  engine: string | null;
  cylinders: string | null;
  displacement_l: string | null;
  fuel: string | null;
  drive: string | null;
  transmission: string | null;
  trim: string | null;
  plant_country: string | null;
  plant_city: string | null;
  vehicle_type: string | null;
};

type VehiclePartResult = Product & {
  fitment_status: 'model_match' | 'make_match' | 'verify_oem';
};

type DecodeResponse = {
  vehicle: {
    identifier: string;
    kind: 'vin' | 'frame';
    wmi: string | null;
    checksum: 'matches' | 'differs' | 'not_applicable';
    checksum_required?: boolean;
    year_candidates: number[];
    likely_year?: number | null;
    region?: string | null;
    country?: string | null;
    manufacturer_hint?: string | null;
    model_hint?: string | null;
    sections?: {
      wmi?: string;
      vds?: string;
      model_year_code?: string;
      plant_code?: string;
      serial?: string;
      chassis_code?: string;
    };
    warnings?: string[];
    fitment: 'unverified';
  };
  decoded: DecodedVehicleSpecs;
  decoder_source: 'nhtsa_vpic' | 'nhtsa_vpic_partial' | 'local_jdm' | 'local_wmi';
  live_decoded: boolean;
  fitment_note: string;
  parts: VehiclePartResult[];
  parts_count: number;
};

const SOURCE_LABELS: Record<DecodeResponse['decoder_source'], string> = {
  nhtsa_vpic: 'NHTSA vPIC (онлайн)',
  nhtsa_vpic_partial: 'NHTSA vPIC + ISO 3779',
  local_jdm: 'База кузовов JDM',
  local_wmi: 'ISO 3779 / WMI',
};

/** Real VIN / FRAME decoder with live NHTSA vPIC specs, interactive catalog search and durable OEM request handoff. */
export function VehicleFinder() {
  const { city: preferredCity, rememberRequest } = useStore();
  const params = useSearchParams();
  const router = useRouter();

  const [kind, setKind] = useState<'vin' | 'frame'>('vin');
  const [identifier, setIdentifier] = useState('');
  const [make, setMake] = useState('');
  const [model, setModel] = useState('');
  const [year, setYear] = useState('');
  const [engine, setEngine] = useState('');
  const [part, setPart] = useState((params.get('part') || '').slice(0, 300));
  const [cityInput, setCityInput] = useState(preferredCity);

  const [decodedResult, setDecodedResult] = useState<DecodeResponse | null>(null);
  const [partFilter, setPartFilter] = useState('');
  const [partCategory, setPartCategory] = useState('');
  const [checking, setChecking] = useState(false);
  const [searchingParts, setSearchingParts] = useState(false);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState('');
  const [checkError, setCheckError] = useState('');
  const [consent, setConsent] = useState(false);
  const [voice, setVoice] = useState<VoiceNote | null>(null);

  const retryKey = useRef<string | null>(null);
  const checkController = useRef<AbortController | null>(null);

  useEffect(() => { setCityInput((prev) => prev || preferredCity); }, [preferredCity]);

  /** Run real VIN / FRAME decoding + catalog search through /api/vehicle/decode. */
  const runDecode = useCallback(async (
    targetKind: 'vin' | 'frame' | 'auto',
    rawId: string,
    opts?: { partQuery?: string; category?: string; keepFormValues?: boolean },
  ) => {
    const clean = rawId.trim();
    if (clean.length < 5) return;
    checkController.current?.abort();
    const controller = new AbortController();
    checkController.current = controller;
    if (opts?.keepFormValues) setSearchingParts(true); else setChecking(true);
    setCheckError('');
    try {
      const response = await fetch('/api/vehicle/decode', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          kind: targetKind,
          identifier: clean,
          part_query: opts?.partQuery ?? '',
          category: opts?.category ?? '',
        }),
        signal: controller.signal,
      });
      const data = await response.json();
      if (!response.ok) throw new Error(data.message || 'Не удалось расшифровать номер');
      if (controller.signal.aborted) return;

      const result = data as DecodeResponse;
      setDecodedResult(result);
      setKind(result.vehicle.kind);

      if (!opts?.keepFormValues) {
        if (result.decoded.make) setMake(result.decoded.make);
        if (result.decoded.model) setModel(result.decoded.model);
        if (result.decoded.year) setYear(String(result.decoded.year));
        if (result.decoded.engine) setEngine(result.decoded.engine);
      }
    } catch (e) {
      if (!controller.signal.aborted) {
        setCheckError((e as Error).message);
        if (!opts?.keepFormValues) setDecodedResult(null);
      }
    } finally {
      if (!controller.signal.aborted) {
        setChecking(false);
        setSearchingParts(false);
      }
    }
  }, []);

  // Load any VIN/FRAME routed from the header search bar or catalog VIN strip and decode immediately.
  useEffect(() => {
    try {
      const draft = sessionStorage.getItem('auterra-vin-draft');
      if (draft) {
        const clean = draft.slice(0, 30).toUpperCase();
        sessionStorage.removeItem('auterra-vin-draft');
        setIdentifier(clean);
        const detected: 'vin' | 'frame' = /^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(clean) ? 'frame' : 'vin';
        setKind(detected);
        void runDecode('auto', clean);
      }
    } catch { /* Storage optional. */ }
    return () => checkController.current?.abort();
  }, [runDecode]);

  function changeIdentifier(value: string) {
    checkController.current?.abort();
    const upper = value.toUpperCase().replace(/\s+/g, '');
    setChecking(false);
    setIdentifier(upper);
    setDecodedResult(null);
    setCheckError('');
    if (/^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(upper)) setKind('frame');
    else if (/^[A-Z0-9]{17}$/.test(upper)) setKind('vin');
  }

  // Auto-decode once user completes typing/pasting a full 17-char VIN or valid FRAME.
  useEffect(() => {
    const isCompleteVin = kind === 'vin' && identifier.length === 17;
    const isCompleteFrame = kind === 'frame' && /^[A-Z0-9]{2,10}-[0-9]{3,10}$/.test(identifier);
    if (!isCompleteVin && !isCompleteFrame) return;
    if (decodedResult?.vehicle.identifier === identifier) return;
    const timer = setTimeout(() => { void runDecode(kind, identifier); }, 280);
    return () => clearTimeout(timer);
  }, [identifier, kind, decodedResult?.vehicle.identifier, runDecode]);

  /** Filter catalog parts for the decoded vehicle in real time. */
  function handlePartSearch(e: React.FormEvent) {
    e.preventDefault();
    if (!decodedResult) return;
    void runDecode(decodedResult.vehicle.kind, decodedResult.vehicle.identifier, {
      partQuery: partFilter,
      category: partCategory,
      keepFormValues: true,
    });
  }

  function selectPartCategory(catId: string) {
    setPartCategory(catId);
    if (!decodedResult) return;
    void runDecode(decodedResult.vehicle.kind, decodedResult.vehicle.identifier, {
      partQuery: partFilter,
      category: catId,
      keepFormValues: true,
    });
  }

  /** Submit durable OEM fitment request with decoded vehicle metadata preserved. */
  async function submit(event: React.FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (sending) return;
    setSending(true);
    setError('');
    const form = new FormData(event.currentTarget);
    retryKey.current ||= crypto.randomUUID();
    try {
      const response = await fetch('/api/fitment-requests', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          idempotency_key: retryKey.current,
          vehicle: { kind, identifier, make, model, year, engine },
          part: part.trim(),
          ...(voice ? { voice: await voicePayload(voice) } : {}),
          customer: {
            name: form.get('name'),
            phone: form.get('phone'),
            city: cityInput,
            delivery: form.get('delivery'),
            comment: '',
            consent,
          },
        }),
      });
      const data = await response.json();
      if (!response.ok) {
        if (response.status === 409) retryKey.current = null;
        throw new Error(data.message === 'IDEMPOTENCY_CONFLICT' ? 'Данные изменились после предыдущей отправки. Проверьте их и повторите.' : data.message);
      }
      rememberRequest({ id: data.request.id, created_at: new Date().toISOString(), type: 'fitment', summary: `Подбор: ${(part.trim() || (voice ? 'голосовое сообщение' : '') || `${make} ${model}` || identifier).slice(0, 60)}` });
      router.push(`/requests/${data.request.id}`);
    } catch (e) {
      setError((e as Error).message);
      setSending(false);
    }
  }

  const decodedTitle = decodedResult
    ? [decodedResult.decoded.make, decodedResult.decoded.model, decodedResult.decoded.year].filter(Boolean).join(' ') || decodedResult.vehicle.identifier
    : '';

  return <div className="vin-workspace">
    {/* Step 1: Real VIN / FRAME Decoder */}
    <section className="surface vin-decode-panel" aria-label="Расшифровка VIN или FRAME">
      <div className="vin-panel-head">
        <div>
          <h2>1. Введите VIN или номер кузова FRAME</h2>
          <p className="page-subtitle">Определяем марку, модель, год, двигатель и кузов через NHTSA vPIC + базу ISO 3779 / JDM.</p>
        </div>
        <Tabs value={kind} onValueChange={(v) => { setKind(v as 'vin' | 'frame'); setDecodedResult(null); setCheckError(''); }}>
          <TabsList aria-label="Тип номера">
            <TabsTrigger value="vin">VIN (17)</TabsTrigger>
            <TabsTrigger value="frame">FRAME (JDM)</TabsTrigger>
          </TabsList>
        </Tabs>
      </div>

      <div className="vin-input-wrap">
        <div className="vin-label-row">
          <label htmlFor="vehicle-identifier" className="text-sm font-semibold">{kind === 'vin' ? 'VIN-код автомобиля' : 'Номер кузова FRAME'}</label>
          <span className={`vin-counter${kind === 'vin' && identifier.length === 17 ? ' ready' : ''}`}>
            {kind === 'vin' ? `${identifier.length} / 17` : `${identifier.length} симв.`}
          </span>
        </div>
        <div className="identifier-row">
          <InputGroup>
            <InputGroupAddon><InputGroupText><ScanLine size={16} />{kind.toUpperCase()}</InputGroupText></InputGroupAddon>
            <InputGroupInput
              id="vehicle-identifier"
              value={identifier}
              onChange={(e) => changeIdentifier(e.target.value)}
              onKeyDown={(e) => { if (e.key === 'Enter') { e.preventDefault(); void runDecode(kind, identifier); } }}
              maxLength={30}
              autoComplete="off"
              spellCheck={false}
              placeholder={kind === 'vin' ? '4T1BF1FK5EU123456' : 'NZE141-1234567'}
              aria-invalid={!!checkError}
            />
          </InputGroup>
          <Button type="button" onClick={() => runDecode(kind, identifier)} disabled={checking || identifier.trim().length < 5}>
            {checking ? <LoaderCircle className="search-spinner" data-icon="inline-start" /> : <Search data-icon="inline-start" />}
            Найти авто
          </Button>
        </div>
        <div className="vin-examples">
          <span>Примеры:</span>
          <button type="button" onClick={() => { setKind('vin'); setIdentifier('4T1BF1FK5EU123456'); void runDecode('vin', '4T1BF1FK5EU123456'); }}>4T1BF1FK5EU123456 (Toyota Camry)</button>
          <button type="button" onClick={() => { setKind('vin'); setIdentifier('JTDKN3DU0A0123456'); void runDecode('vin', 'JTDKN3DU0A0123456'); }}>JTDKN3DU0A0123456 (Toyota Prius)</button>
          <button type="button" onClick={() => { setKind('frame'); setIdentifier('NZE141-1234567'); void runDecode('frame', 'NZE141-1234567'); }}>NZE141-1234567 (Corolla JDM)</button>
        </div>
        {checkError ? <p role="alert" className="text-sm text-destructive mt-2">{checkError}</p> : null}
      </div>

      {/* Decoded Vehicle Passport Table */}
      {decodedResult ? <div className="vin-passport" role="region" aria-label="Данные автомобиля">
        <div className="vin-passport-head">
          <div>
            <code className="vin-passport-code">{decodedResult.vehicle.identifier}</code>
            <h3>{decodedTitle}</h3>
          </div>
          <div className="vin-passport-badges">
            <Badge variant={decodedResult.live_decoded ? 'default' : 'secondary'}>{SOURCE_LABELS[decodedResult.decoder_source]}</Badge>
            {decodedResult.vehicle.kind === 'vin' ? (
              <Badge variant="outline">
                {decodedResult.vehicle.checksum === 'matches' ? <><Check size={12} className="mr-1" />ISO 3779 OK</> : 'Контрольный знак опционален'}
              </Badge>
            ) : null}
          </div>
        </div>

        <table className="vin-spec-table">
          <tbody>
            <tr><th>Марка</th><td>{decodedResult.decoded.make || '—'}</td><th>Модель</th><td>{decodedResult.decoded.model || 'Не указана в реестре'}</td></tr>
            <tr><th>Год выпуска</th><td>{decodedResult.decoded.year || (decodedResult.vehicle.year_candidates.join(' / ') || '—')}</td><th>Двигатель</th><td>{decodedResult.decoded.engine || '—'}</td></tr>
            <tr><th>Кузов</th><td>{decodedResult.decoded.body || '—'}</td><th>Привод / КПП</th><td>{[decodedResult.decoded.drive, decodedResult.decoded.transmission].filter(Boolean).join(' · ') || '—'}</td></tr>
            <tr><th>Страна сборки</th><td>{[decodedResult.decoded.plant_country, decodedResult.decoded.plant_city].filter(Boolean).join(', ') || '—'}</td><th>Секции номера</th><td><code>{decodedResult.vehicle.kind === 'vin' ? `${decodedResult.vehicle.sections?.wmi} · ${decodedResult.vehicle.sections?.vds} · ${decodedResult.vehicle.sections?.model_year_code}${decodedResult.vehicle.sections?.plant_code}${decodedResult.vehicle.sections?.serial}` : `${decodedResult.vehicle.sections?.chassis_code} - ${decodedResult.vehicle.sections?.serial}`}</code></td></tr>
          </tbody>
        </table>

        <p className="vin-fitment-note">{decodedResult.fitment_note}</p>

        {decodedResult.vehicle.warnings?.length ? <ul className="vin-warnings">
          {decodedResult.vehicle.warnings.map((w) => <li key={w}><AlertTriangle size={13} className="shrink-0 mt-0.5" aria-hidden="true" /><span>{w}</span></li>)}
        </ul> : null}
      </div> : null}
    </section>

    {/* Step 2: Live Parts Search in Catalog for Decoded Vehicle */}
    {decodedResult ? <section className="surface vin-parts-panel" aria-label="Запчасти в каталоге">
      <div className="vin-panel-head">
        <div>
          <h2>2. Поиск запчастей в каталоге для {decodedTitle}</h2>
          <p className="page-subtitle">Выберите узел или введите название детали — совместимость по OEM дополнительно проверит менеджер.</p>
        </div>
      </div>

      <form onSubmit={handlePartSearch} className="vin-part-search-bar">
        <Input
          value={partFilter}
          onChange={(e) => setPartFilter(e.target.value)}
          placeholder="Деталь, артикул или бренд (например: амортизатор, колодки, фильтр)…"
          aria-label="Поиск детали для автомобиля"
        />
        <Button type="submit" variant="outline" disabled={searchingParts}>
          {searchingParts ? <LoaderCircle className="search-spinner" size={15} /> : <Search size={15} />}
          Найти деталь
        </Button>
      </form>

      <div className="vin-cat-tabs" role="tablist" aria-label="Категории узлов">
        {categories.map((cat) => (
          <button
            key={cat.id}
            type="button"
            role="tab"
            aria-selected={partCategory === cat.id}
            className={`vin-cat-tab${partCategory === cat.id ? ' active' : ''}`}
            onClick={() => selectPartCategory(cat.id)}
          >
            {cat.name}
          </button>
        ))}
      </div>

      {decodedResult.parts.length ? <div className="vin-parts-table-wrap">
        <table className="vin-parts-table">
          <thead>
            <tr>
              <th>Деталь / Артикул</th>
              <th>Бренд</th>
              <th>Применяемость</th>
              <th>Цена</th>
              <th aria-label="Действия" />
            </tr>
          </thead>
          <tbody>
            {decodedResult.parts.map((item) => {
              const label = formatProductLabel({ title: item.title, article: item.article, model: item.model, brand: item.brand });
              return <tr key={item.id}>
                <td>
                  <Link href={`/products/${item.handle}`} className="vin-part-link">{item.title}</Link>
                  <div className="vin-part-sku"><code>{item.article || '—'}</code> · {item.category_name}</div>
                </td>
                <td className="font-semibold">{item.brand || '—'}</td>
                <td>
                  <Badge variant={item.fitment_status === 'model_match' ? 'default' : 'secondary'}>
                    {item.fitment_status === 'model_match' ? 'По модели' : item.fitment_status === 'make_match' ? 'По марке' : 'Сверка по OEM'}
                  </Badge>
                </td>
                <td className="vin-part-price">{item.price === null ? 'По запросу' : `${new Intl.NumberFormat('ru-KZ').format(item.price)} ₸`}</td>
                <td className="vin-part-cta">
                  <div className="vin-part-cta-inner">
                    <AddToCart product={item} />
                    <button type="button" className="vin-pick-btn" onClick={() => setPart(label)}>В заявку на подбор</button>
                  </div>
                </td>
              </tr>;
            })}
          </tbody>
        </table>
      </div> : <p className="text-sm text-muted-foreground my-4">По запросу ничего не найдено в текущем каталоге. Оставьте заявку ниже — менеджер подберёт деталь по оригинальному OEM-каталогу.</p>}
    </section> : null}

    {/* Step 3: Manual OEM Fitment Request (auto-filled from decoded VIN) */}
    <section className="surface" aria-label="Заявка на OEM-подбор">
      <form onSubmit={submit} method="post" className="vehicle-form">
        <FieldGroup>
          <FieldSet disabled={sending}>
            <FieldLegend>{decodedResult ? '3. Заявка на точный OEM-подбор по этому VIN' : '2. Заявка на подбор запчасти по автомобилю'}</FieldLegend>
            <FieldDescription>Поля автомобиля заполняются автоматически после расшифровки VIN — вы можете уточнить комплектацию и нужную деталь.</FieldDescription>
            <div className="vehicle-fields">
              <Field><FieldLabel htmlFor="vehicle-make">Марка</FieldLabel><Input id="vehicle-make" name="make" value={make} onChange={e => setMake(e.target.value)} maxLength={80} placeholder="Toyota" autoComplete="off" /></Field>
              <Field><FieldLabel htmlFor="vehicle-model">Модель</FieldLabel><Input id="vehicle-model" name="model" value={model} onChange={e => setModel(e.target.value)} maxLength={80} placeholder="Camry" autoComplete="off" /></Field>
              <Field><FieldLabel htmlFor="vehicle-year">Год</FieldLabel><Input id="vehicle-year" name="year" value={year} onChange={e => setYear(e.target.value)} inputMode="numeric" maxLength={4} placeholder="2014" /></Field>
              <Field><FieldLabel htmlFor="vehicle-engine">Двигатель / КПП</FieldLabel><Input id="vehicle-engine" name="engine" value={engine} onChange={e => setEngine(e.target.value)} maxLength={80} placeholder="2.5 л · Бензин" /></Field>
            </div>
            <Field>
              <FieldLabel htmlFor="vehicle-part">Какие запчасти подобрать?</FieldLabel>
              <Input id="vehicle-part" name="part" value={part} onChange={e => setPart(e.target.value)} required={!voice} minLength={voice ? undefined : 2} maxLength={300} placeholder="Например: передние амортизаторы и опорные подшипники" />
            </Field>
            <Field>
              <FieldLabel>Или скажите голосом</FieldLabel>
              <FieldDescription>Опишите, что нужно, своими словами — до 2 минут. Запись уйдёт менеджеру вместе с заявкой; текст тогда можно не заполнять.</FieldDescription>
              <VoiceRecorder value={voice} onChange={setVoice} disabled={sending} />
            </Field>
          </FieldSet>

          <FieldSet disabled={sending}>
            <FieldLegend>Контакты для ответа</FieldLegend>
            <div className="vehicle-fields">
              <Field><FieldLabel htmlFor="fitment-name">Имя</FieldLabel><Input id="fitment-name" name="name" required minLength={2} maxLength={100} autoComplete="name" /></Field>
              <Field><FieldLabel htmlFor="fitment-phone">Телефон</FieldLabel><Input id="fitment-phone" name="phone" type="tel" required minLength={10} maxLength={25} autoComplete="tel" placeholder="+7 700 000 00 00" /></Field>
              <Field><FieldLabel htmlFor="fitment-city">Город</FieldLabel><Input id="fitment-city" name="city" value={cityInput} onChange={(e) => setCityInput(e.target.value)} required minLength={2} maxLength={100} autoComplete="address-level2" /></Field>
              <Field><FieldLabel htmlFor="fitment-delivery">Получение</FieldLabel><select id="fitment-delivery" name="delivery" className="native-select"><option value="pickup">Самовывоз</option><option value="delivery">Доставка</option></select></Field>
            </div>
            <Field orientation="horizontal"><Checkbox id="fitment-consent" checked={consent} onCheckedChange={value => setConsent(value === true)} /><FieldLabel htmlFor="fitment-consent">Согласен на обработку данных заявки. <Link href="/privacy" className="text-primary underline">Подробнее</Link></FieldLabel></Field>
          </FieldSet>

          {error ? <Alert variant="destructive"><AlertTitle>Не удалось отправить заявку</AlertTitle><AlertDescription>{error}</AlertDescription></Alert> : null}
          <div className="fitment-submit">
            <Button type="submit" size="lg" disabled={!consent || sending || identifier.trim().length < 5}>
              {sending ? 'Отправляем…' : 'Отправить на подбор по VIN'}<ArrowRight data-icon="inline-end" />
            </Button>
            <p>Менеджер проверит совместимость по OEM-каталогу и сообщит точную цену.</p>
          </div>
        </FieldGroup>
      </form>
    </section>
  </div>;
}
