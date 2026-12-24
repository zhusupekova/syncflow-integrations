import crypto from 'node:crypto';
import type {
  CurrencyCode,
  FxRatesResponse,
  HubWeatherResponse,
} from '../shared/types.ts';
import { cacheStore } from './cache.ts';
import { appStore } from './store.ts';

const FALLBACK_FX_RATES: Record<CurrencyCode, number> = {
  USD: 1,
  EUR: 0.924,
  GBP: 0.788,
  CHF: 0.884,
  JPY: 151.4,
  CAD: 1.392,
};

const HUB_COORDS: Record<string, { lat: number; lon: number; label: string }> = {
  Berlin: { lat: 52.52, lon: 13.405, label: 'Berlin' },
  Zurich: { lat: 47.3769, lon: 8.5417, label: 'Zurich' },
  Tokyo: { lat: 35.6762, lon: 139.6503, label: 'Tokyo' },
  London: { lat: 51.5072, lon: -0.1276, label: 'London' },
};

export async function fetchExchangeRates(
  forceBypass = false,
): Promise<FxRatesResponse> {
  const cacheKey = 'fx:rates:USD';
  const startedAt = Date.now();

  if (!forceBypass) {
    const cached = cacheStore.get<Omit<FxRatesResponse, 'cacheStatus' | 'ttlRemainingSec' | 'latencyMs'>>(cacheKey);
    if (cached.hit && cached.value) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      appStore.addExternalApiLog({
        id: `ext_${crypto.randomBytes(4).toString('hex')}`,
        provider: 'Frankfurter ECB API',
        endpoint: 'GET /latest?from=USD',
        cacheStatus: 'HIT',
        statusCode: 200,
        latencyMs,
        summary: `Возвращено из Redis-кэша (TTL ${cached.ttlRemainingSec}с)`,
        timestamp: new Date().toISOString(),
      });
      return {
        ...cached.value,
        cacheStatus: 'HIT',
        ttlRemainingSec: cached.ttlRemainingSec,
        latencyMs,
      };
    }
  }

  let rates: Record<CurrencyCode, number> = { ...FALLBACK_FX_RATES };
  let source: FxRatesResponse['source'] = 'frankfurter-ecb';
  let statusCode = 200;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const resp = await fetch(
      'https://api.frankfurter.app/latest?from=USD&to=EUR,GBP,CHF,JPY,CAD',
      { signal: controller.signal },
    );
    clearTimeout(timeout);
    statusCode = resp.status;

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const json = (await resp.json()) as {
      rates?: Partial<Record<CurrencyCode, number>>;
    };
    if (json.rates) {
      rates = {
        USD: 1,
        EUR: json.rates.EUR ?? FALLBACK_FX_RATES.EUR,
        GBP: json.rates.GBP ?? FALLBACK_FX_RATES.GBP,
        CHF: json.rates.CHF ?? FALLBACK_FX_RATES.CHF,
        JPY: json.rates.JPY ?? FALLBACK_FX_RATES.JPY,
        CAD: json.rates.CAD ?? FALLBACK_FX_RATES.CAD,
      };
    }
  } catch {
    source = 'fallback-snapshot';
    statusCode = 503;
  }

  const latencyMs = Math.max(1, Date.now() - startedAt);
  const ttlSec = 60;
  const payload = {
    base: 'USD' as const,
    rates,
    source,
    fetchedAt: new Date().toISOString(),
  };

  cacheStore.set(cacheKey, payload, ttlSec, 'external-fx');

  appStore.addExternalApiLog({
    id: `ext_${crypto.randomBytes(4).toString('hex')}`,
    provider: 'Frankfurter ECB API',
    endpoint: 'GET /latest?from=USD',
    cacheStatus: source === 'fallback-snapshot' ? 'FALLBACK' : 'MISS',
    statusCode,
    latencyMs,
    summary:
      source === 'frankfurter-ecb'
        ? `Курсы EUR ${rates.EUR.toFixed(3)} / GBP ${rates.GBP.toFixed(3)} закэшированы на ${ttlSec}с`
        : `Внешний API недоступен, применён резервный снимок (кэш ${ttlSec}с)`,
    timestamp: new Date().toISOString(),
  });

  return {
    ...payload,
    cacheStatus: 'MISS',
    ttlRemainingSec: ttlSec,
    latencyMs,
  };
}

export async function fetchHubWeather(
  cityInput: string,
  forceBypass = false,
): Promise<HubWeatherResponse> {
  const hub = HUB_COORDS[cityInput] ?? HUB_COORDS.Berlin;
  const cacheKey = `weather:hub:${hub.label}`;
  const startedAt = Date.now();

  if (!forceBypass) {
    const cached = cacheStore.get<
      Omit<HubWeatherResponse, 'cacheStatus' | 'ttlRemainingSec' | 'latencyMs'>
    >(cacheKey);
    if (cached.hit && cached.value) {
      const latencyMs = Math.max(1, Date.now() - startedAt);
      appStore.addExternalApiLog({
        id: `ext_${crypto.randomBytes(4).toString('hex')}`,
        provider: 'Open-Meteo API',
        endpoint: `GET /forecast?city=${hub.label}`,
        cacheStatus: 'HIT',
        statusCode: 200,
        latencyMs,
        summary: `Погода хаба ${hub.label} из кэша (${cached.value.temperatureC}°C)`,
        timestamp: new Date().toISOString(),
      });
      return {
        ...cached.value,
        cacheStatus: 'HIT',
        ttlRemainingSec: cached.ttlRemainingSec,
        latencyMs,
      };
    }
  }

  let temperatureC = 11.4;
  let windKmh = 14.2;
  let weatherCode = 2;
  let source: HubWeatherResponse['source'] = 'open-meteo';
  let statusCode = 200;

  try {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 3500);
    const url = `https://api.open-meteo.com/v1/forecast?latitude=${hub.lat}&longitude=${hub.lon}&current=temperature_2m,wind_speed_10m,weather_code`;
    const resp = await fetch(url, { signal: controller.signal });
    clearTimeout(timeout);
    statusCode = resp.status;

    if (!resp.ok) {
      throw new Error(`HTTP ${resp.status}`);
    }
    const data = (await resp.json()) as {
      current?: {
        temperature_2m?: number;
        wind_speed_10m?: number;
        weather_code?: number;
      };
    };
    if (data.current) {
      temperatureC = data.current.temperature_2m ?? temperatureC;
      windKmh = data.current.wind_speed_10m ?? windKmh;
      weatherCode = data.current.weather_code ?? weatherCode;
    }
  } catch {
    source = 'fallback-snapshot';
    statusCode = 503;
  }

  const conditionLabel = describeWmoCode(weatherCode);
  const logisticsAdvisory: HubWeatherResponse['logisticsAdvisory'] =
    windKmh > 45 || weatherCode >= 65
      ? 'Задержка возможна'
      : windKmh > 25 || weatherCode >= 51
        ? 'Умеренный ветер'
        : 'Оптимально';

  const ttlSec = 120;
  const latencyMs = Math.max(1, Date.now() - startedAt);
  const payload = {
    city: hub.label,
    temperatureC,
    windKmh,
    conditionLabel,
    logisticsAdvisory,
    source,
    fetchedAt: new Date().toISOString(),
  };

  cacheStore.set(cacheKey, payload, ttlSec, 'external-weather');

  appStore.addExternalApiLog({
    id: `ext_${crypto.randomBytes(4).toString('hex')}`,
    provider: 'Open-Meteo API',
    endpoint: `GET /forecast?city=${hub.label}`,
    cacheStatus: source === 'fallback-snapshot' ? 'FALLBACK' : 'MISS',
    statusCode,
    latencyMs,
    summary: `${hub.label}: ${temperatureC}°C, ${conditionLabel} (кэш ${ttlSec}с)`,
    timestamp: new Date().toISOString(),
  });

  return {
    ...payload,
    cacheStatus: 'MISS',
    ttlRemainingSec: ttlSec,
    latencyMs,
  };
}

function describeWmoCode(code: number): string {
  if (code === 0) return 'Ясно';
  if (code <= 3) return 'Переменная облачность';
  if (code <= 48) return 'Туман';
  if (code <= 57) return 'Морось';
  if (code <= 67) return 'Дождь';
  if (code <= 77) return 'Снег';
  if (code <= 82) return 'Ливень';
  return 'Штормовой фронт';
}
