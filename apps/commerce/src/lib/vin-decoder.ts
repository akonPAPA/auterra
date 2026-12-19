// Real-time VIN decoder backed by the official NHTSA vPIC API with bounded timeout, in-memory TTL cache,
// Russian automotive terminology mapping, and local ISO 3779/3780 + Japanese FRAME fallback.
import { inspectVehicle, VehicleInput } from './vehicle';
import type { z } from 'zod';

export type DecodedVehicleSpecs = {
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

export type RealVinDecodeResult = {
  vehicle: ReturnType<typeof inspectVehicle>;
  decoded: DecodedVehicleSpecs;
  decoder_source: 'nhtsa_vpic' | 'nhtsa_vpic_partial' | 'local_jdm' | 'local_wmi';
  live_decoded: boolean;
  fitment_note: string;
};

type CacheEntry = { expires: number; specs: DecodedVehicleSpecs; live: boolean; partial: boolean };
const decodeCache = new Map<string, CacheEntry>();
const CACHE_TTL_MS = 10 * 60 * 1000;
const CACHE_MAX = 500;

function cleanVal(value: unknown): string | null {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (!trimmed || trimmed === 'Not Applicable' || trimmed === '0' || trimmed === 'null') return null;
  return trimmed;
}

function translateBody(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('sedan')) return 'Седан';
  if (lower.includes('sport utility') || lower.includes('suv') || lower.includes('multipurpose')) return 'Кроссовер / Внедорожник';
  if (lower.includes('hatchback') || lower.includes('liftback')) return 'Хэтчбек / Лифтбек';
  if (lower.includes('wagon')) return 'Универсал';
  if (lower.includes('coupe')) return 'Купе';
  if (lower.includes('convertible') || lower.includes('roadster')) return 'Кабриолет';
  if (lower.includes('minivan') || lower.includes('van')) return 'Минивэн / Фургон';
  if (lower.includes('pickup')) return 'Пикап';
  if (lower.includes('bus')) return 'Автобус';
  if (lower.includes('truck')) return 'Грузовой';
  return raw;
}

function translateFuel(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('gasoline') || lower.includes('petrol')) return 'Бензин';
  if (lower.includes('diesel')) return 'Дизель';
  if (lower.includes('electric') && lower.includes('hybrid')) return 'Гибрид';
  if (lower.includes('electric')) return 'Электро';
  if (lower.includes('flexible')) return 'Бензин / Flex-Fuel';
  if (lower.includes('compressed natural') || lower.includes('cng')) return 'Газ (CNG)';
  if (lower.includes('liquefied petroleum') || lower.includes('lpg')) return 'Газ (LPG)';
  return raw;
}

function translateDrive(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('all-wheel') || lower.includes('awd')) return 'Полный (AWD)';
  if (lower.includes('4wd') || lower.includes('4x4') || lower.includes('4-wheel')) return 'Полный (4WD)';
  if (lower.includes('fwd') || lower.includes('front-wheel')) return 'Передний (FWD)';
  if (lower.includes('rwd') || lower.includes('rear-wheel')) return 'Задний (RWD)';
  if (lower.includes('4x2')) return '2WD (4x2)';
  return raw;
}

function translateTransmission(raw: string | null): string | null {
  if (!raw) return null;
  const lower = raw.toLowerCase();
  if (lower.includes('continuously variable') || lower.includes('cvt')) return 'Вариатор (CVT)';
  if (lower.includes('dual-clutch') || lower.includes('dct')) return 'Робот (DCT / DSG)';
  if (lower.includes('automatic')) return 'Автомат (АКПП)';
  if (lower.includes('manual')) return 'Механика (МКПП)';
  return raw;
}

function translateCountry(raw: string | null): string | null {
  if (!raw) return null;
  const map: Record<string, string> = {
    'UNITED STATES (USA)': 'США',
    JAPAN: 'Япония',
    'SOUTH KOREA': 'Южная Корея',
    GERMANY: 'Германия',
    CANADA: 'Канада',
    MEXICO: 'Мексика',
    'UNITED KINGDOM (UK)': 'Великобритания',
    CHINA: 'Китай',
    FRANCE: 'Франция',
    SPAIN: 'Испания',
    ITALY: 'Италия',
    SWEDEN: 'Швеция',
    TURKEY: 'Турция',
    CZECHIA: 'Чехия',
    SLOVAKIA: 'Словакия',
    RUSSIA: 'Россия',
    THAILAND: 'Таиланд',
    INDIA: 'Индия',
  };
  return map[raw.toUpperCase()] || raw;
}

function formatMake(raw: string | null): string | null {
  if (!raw) return null;
  if (raw.length <= 4) return raw.toUpperCase();
  return raw
    .toLowerCase()
    .split(/([\s-]+)/)
    .map(part => (/^[a-z]/.test(part) ? part[0].toUpperCase() + part.slice(1) : part))
    .join('');
}

/** Query the official NHTSA vPIC VIN decoder API with strict timeout and in-memory caching. */
async function fetchNhtsaVpic(vin: string): Promise<{ specs: DecodedVehicleSpecs; live: boolean; partial: boolean } | null> {
  const now = Date.now();
  const cached = decodeCache.get(vin);
  if (cached && cached.expires > now) {
    return { specs: cached.specs, live: cached.live, partial: cached.partial };
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 4500);
  try {
    const url = `https://vpic.nhtsa.dot.gov/api/vehicles/DecodeVinValuesExtended/${encodeURIComponent(vin)}?format=json`;
    const response = await fetch(url, {
      method: 'GET',
      headers: { Accept: 'application/json', 'User-Agent': 'AUTERRA-VIN-Decoder/1.0' },
      signal: controller.signal,
    });
    if (!response.ok) return null;
    const payload = (await response.json()) as { Results?: Record<string, unknown>[] };
    const row = payload?.Results?.[0];
    if (!row) return null;

    const make = formatMake(cleanVal(row.Make));
    const model = cleanVal(row.Model);
    const yearRaw = cleanVal(row.ModelYear);
    const yearNum = yearRaw && /^(19|20)\d{2}$/.test(yearRaw) ? Number(yearRaw) : null;
    const displacement = cleanVal(row.DisplacementL);
    const dispShort = displacement ? `${Number(displacement).toFixed(1).replace(/\.0$/, '.0')} л` : null;
    const cylinders = cleanVal(row.EngineCylinders);
    const fuel = translateFuel(cleanVal(row.FuelTypePrimary));
    const engineModel = cleanVal(row.EngineModel);
    const engineParts = [dispShort, cylinders ? `${cylinders} цил.` : null, engineModel, fuel].filter(Boolean);

    const specs: DecodedVehicleSpecs = {
      make,
      model,
      year: yearNum,
      body: translateBody(cleanVal(row.BodyClass)),
      engine: engineParts.length ? engineParts.join(' · ') : null,
      cylinders,
      displacement_l: displacement ? Number(displacement).toFixed(1) : null,
      fuel,
      drive: translateDrive(cleanVal(row.DriveType)),
      transmission: translateTransmission(cleanVal(row.TransmissionStyle)),
      trim: cleanVal(row.Trim) || cleanVal(row.Series),
      plant_country: translateCountry(cleanVal(row.PlantCountry)),
      plant_city: cleanVal(row.PlantCity),
      vehicle_type: cleanVal(row.VehicleType),
    };

    const hasCore = Boolean(specs.make && specs.model);
    const hasAny = Boolean(specs.make || specs.model || specs.year || specs.engine || specs.body);
    if (!hasAny) return null;

    if (decodeCache.size >= CACHE_MAX) {
      const oldest = decodeCache.keys().next().value;
      if (oldest) decodeCache.delete(oldest);
    }
    decodeCache.set(vin, { expires: now + CACHE_TTL_MS, specs, live: true, partial: !hasCore });
    return { specs, live: true, partial: !hasCore };
  } catch {
    return null;
  } finally {
    clearTimeout(timer);
  }
}

/** Decode a VIN via real NHTSA vPIC API + local ISO 3779/3780 intelligence, or Japanese FRAME via local JDM directory. */
export async function decodeVehicleReal(input: z.infer<typeof VehicleInput>): Promise<RealVinDecodeResult> {
  const vehicle = inspectVehicle(input);

  if (vehicle.kind === 'frame') {
    return {
      vehicle,
      decoded: {
        make: vehicle.manufacturer_hint,
        model: vehicle.model_hint,
        year: null,
        body: 'Правый руль (JDM)',
        engine: null,
        cylinders: null,
        displacement_l: null,
        fuel: null,
        drive: null,
        transmission: null,
        trim: vehicle.sections.chassis_code || null,
        plant_country: 'Япония',
        plant_city: null,
        vehicle_type: null,
      },
      decoder_source: 'local_jdm',
      live_decoded: false,
      fitment_note: 'Код кузова расшифрован по базе JDM. Окончательную применяемость по комплектации подтверждает менеджер.',
    };
  }

  const vpic = await fetchNhtsaVpic(vehicle.identifier);
  if (vpic) {
    const merged: DecodedVehicleSpecs = {
      ...vpic.specs,
      make: vpic.specs.make || vehicle.manufacturer_hint,
      year: vpic.specs.year || vehicle.likely_year,
      plant_country: vpic.specs.plant_country || vehicle.country,
    };
    return {
      vehicle,
      decoded: merged,
      decoder_source: vpic.partial ? 'nhtsa_vpic_partial' : 'nhtsa_vpic',
      live_decoded: true,
      fitment_note: 'Данные автомобиля получены через официальный декодер NHTSA vPIC. Точную применяемость конкретной детали по OEM-номеру подтверждает менеджер.',
    };
  }

  return {
    vehicle,
    decoded: {
      make: vehicle.manufacturer_hint,
      model: null,
      year: vehicle.likely_year,
      body: null,
      engine: null,
      cylinders: null,
      displacement_l: null,
      fuel: null,
      drive: null,
      transmission: null,
      trim: null,
      plant_country: vehicle.country,
      plant_city: null,
      vehicle_type: null,
    },
    decoder_source: 'local_wmi',
    live_decoded: false,
    fitment_note: 'Выполнена локальная расшифровка по стандарту ISO 3779 / 3780 (WMI). Уточните модель и двигатель для точного OEM-подбора.',
  };
}
