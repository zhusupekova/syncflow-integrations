import { useEffect, useState } from 'react';
import { CloudSun, Globe, Loader2, RefreshCw } from 'lucide-react';
import type {
  CurrencyCode,
  FxRatesResponse,
  HubWeatherResponse,
  SystemSnapshot,
} from '../../shared/types.ts';
import { formatTime } from '../lib/format.ts';

interface ExternalApiViewProps {
  snapshot: SystemSnapshot;
  fxData: FxRatesResponse | null;
  onRefreshFx: (bypass: boolean) => Promise<void>;
}

const HUBS = ['Berlin', 'Zurich', 'London', 'Tokyo'];

export function ExternalApiView({
  snapshot,
  fxData,
  onRefreshFx,
}: ExternalApiViewProps) {
  const [selectedHub, setSelectedHub] = useState('Berlin');
  const [weather, setWeather] = useState<HubWeatherResponse | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);
  const [loadingFx, setLoadingFx] = useState(false);

  async function loadWeather(city: string, bypass = false) {
    setLoadingWeather(true);
    try {
      const resp = await fetch(
        `/api/external/weather?city=${encodeURIComponent(city)}&bypass=${bypass ? '1' : '0'}`,
      );
      if (resp.ok) {
        const data = (await resp.json()) as HubWeatherResponse;
        setWeather(data);
      }
    } finally {
      setLoadingWeather(false);
    }
  }

  useEffect(() => {
    void loadWeather(selectedHub, false);
  }, [selectedHub]);

  async function handleFxClick(bypass: boolean) {
    setLoadingFx(true);
    try {
      await onRefreshFx(bypass);
    } finally {
      setLoadingFx(false);
    }
  }

  const rateRows: Array<{ code: CurrencyCode; label: string }> = [
    { code: 'EUR', label: 'Евро (EUR)' },
    { code: 'GBP', label: 'Фунт стерлингов (GBP)' },
    { code: 'CHF', label: 'Швейцарский франк (CHF)' },
    { code: 'JPY', label: 'Японская иена (JPY)' },
    { code: 'CAD', label: 'Канадский доллар (CAD)' },
  ];

  return (
    <div className="space-y-8">
      <div className="border-b border-slate-200 pb-4">
        <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
          Внешние REST API и кэширование ответов
        </h1>
        <p className="text-sm text-slate-500 mt-1">
          Интеграция с публичными API Frankfurter (ЕЦБ) и Open-Meteo с таймаутами, резервным fallback и Redis-кэшированием
        </p>
      </div>

      <div className="grid grid-cols-1 lg:grid-cols-2 gap-6">
        {/* Card 1: Frankfurter ECB FX API */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <Globe className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Курсы валют (Frankfurter ECB API)
                </h2>
                <p className="text-xs text-slate-500">
                  Источник: {fxData?.source === 'frankfurter-ecb' ? 'api.frankfurter.app' : 'резервный снимок'} · База USD
                </p>
              </div>
            </div>

            {fxData && (
              <span
                className={`font-mono text-xs font-semibold ${
                  fxData.cacheStatus === 'HIT'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {fxData.cacheStatus} · {fxData.latencyMs} мс
              </span>
            )}
          </div>

          <div className="divide-y divide-slate-100 border-y border-slate-100">
            {rateRows.map((row) => (
              <div
                key={row.code}
                className="py-2.5 flex items-center justify-between text-sm"
              >
                <span className="text-slate-700">{row.label}</span>
                <span className="font-mono font-medium text-slate-900 tabular-nums">
                  {fxData ? fxData.rates[row.code].toFixed(4) : '—'}
                </span>
              </div>
            ))}
          </div>

          <div className="flex flex-wrap items-center justify-between gap-3">
            <span className="text-xs font-mono text-slate-500 tabular-nums">
              TTL: {fxData?.ttlRemainingSec ?? 0}с
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingFx}
                onClick={() => handleFxClick(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                {loadingFx ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Запросить (через кэш)
              </button>
              <button
                type="button"
                disabled={loadingFx}
                onClick={() => handleFxClick(true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Обход кэша (Force)
              </button>
            </div>
          </div>
        </section>

        {/* Card 2: Open-Meteo Logistics Weather API */}
        <section className="bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex items-start justify-between gap-4">
            <div className="flex items-center gap-2.5">
              <CloudSun className="w-5 h-5 text-slate-700" />
              <div>
                <h2 className="text-base font-semibold text-slate-900">
                  Погода логистических хабов (Open-Meteo)
                </h2>
                <p className="text-xs text-slate-500">
                  Оценка условий доставки по координатам склада
                </p>
              </div>
            </div>

            {weather && (
              <span
                className={`font-mono text-xs font-semibold ${
                  weather.cacheStatus === 'HIT'
                    ? 'text-emerald-700'
                    : 'text-amber-700'
                }`}
              >
                {weather.cacheStatus} · {weather.latencyMs} мс
              </span>
            )}
          </div>

          <div className="flex items-center gap-1.5 p-1 bg-slate-100 rounded-lg">
            {HUBS.map((city) => (
              <button
                key={city}
                type="button"
                onClick={() => setSelectedHub(city)}
                className={`flex-1 py-1.5 px-2.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap ${
                  selectedHub === city
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {city}
              </button>
            ))}
          </div>

          {weather ? (
            <div className="grid grid-cols-3 gap-4 py-2">
              <div>
                <p className="text-xs text-slate-500">Температура</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {weather.temperatureC.toFixed(1)}°C
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Ветер</p>
                <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
                  {weather.windKmh.toFixed(1)} км/ч
                </p>
              </div>
              <div>
                <p className="text-xs text-slate-500">Доставка</p>
                <p className="text-sm font-medium text-slate-900 mt-2">
                  {weather.logisticsAdvisory}
                </p>
              </div>
            </div>
          ) : (
            <div className="py-6 text-xs text-slate-500">Загрузка...</div>
          )}

          <div className="flex flex-wrap items-center justify-between gap-3 pt-2 border-t border-slate-100">
            <span className="text-xs text-slate-500">
              {weather?.conditionLabel ?? '—'} · TTL {weather?.ttlRemainingSec ?? 0}с
            </span>
            <div className="flex items-center gap-2">
              <button
                type="button"
                disabled={loadingWeather}
                onClick={() => loadWeather(selectedHub, false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50"
              >
                {loadingWeather ? (
                  <Loader2 className="w-3.5 h-3.5 animate-spin" />
                ) : (
                  <RefreshCw className="w-3.5 h-3.5" />
                )}
                Проверить (кэш)
              </button>
              <button
                type="button"
                disabled={loadingWeather}
                onClick={() => loadWeather(selectedHub, true)}
                className="px-3 py-1.5 rounded-lg border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50"
              >
                Обход кэша
              </button>
            </div>
          </div>
        </section>
      </div>

      {/* Outbound API Trace Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Журнал обращений к внешним API ({snapshot.externalApiLogs.length})
          </h2>
          <span className="text-xs text-slate-500">
            Сравните задержку HIT (~1 мс) и живого сетевого вызова MISS
          </span>
        </div>

        {snapshot.externalApiLogs.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            Журнал обращений пока пуст.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Провайдер</th>
                  <th className="py-3 px-4">Endpoint</th>
                  <th className="py-3 px-4">Кэш</th>
                  <th className="py-3 px-4 text-right">HTTP</th>
                  <th className="py-3 px-4 text-right">Задержка</th>
                  <th className="py-3 px-4">Сводка</th>
                  <th className="py-3 px-4 text-right">Время</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {snapshot.externalApiLogs.map((log) => (
                  <tr key={log.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-medium text-slate-900">
                      {log.provider}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {log.endpoint}
                    </td>
                    <td className="py-3 px-4">
                      <span
                        className={`font-mono font-semibold ${
                          log.cacheStatus === 'HIT'
                            ? 'text-emerald-700'
                            : log.cacheStatus === 'MISS'
                              ? 'text-amber-700'
                              : 'text-red-700'
                        }`}
                      >
                        {log.cacheStatus}
                      </span>
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {log.statusCode}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-900">
                      {log.latencyMs} мс
                    </td>
                    <td className="py-3 px-4 text-slate-600">{log.summary}</td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-400">
                      {formatTime(log.timestamp)}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>
    </div>
  );
}
