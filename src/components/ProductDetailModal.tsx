import { useEffect, useState } from 'react';
import { CloudSun, Minus, Plus, ShoppingBag, X } from 'lucide-react';
import type {
  CurrencyCode,
  HubWeatherResponse,
  Product,
} from '../../shared/types.ts';
import { formatMoney } from '../lib/format.ts';

interface ProductDetailModalProps {
  product: Product | null;
  currency: CurrencyCode;
  fxRate: number;
  onClose: () => void;
  onAdd: (product: Product, qty: number) => void;
}

export function ProductDetailModal({
  product,
  currency,
  fxRate,
  onClose,
  onAdd,
}: ProductDetailModalProps) {
  const [qty, setQty] = useState(1);
  const [weather, setWeather] = useState<HubWeatherResponse | null>(null);
  const [loadingWeather, setLoadingWeather] = useState(false);

  useEffect(() => {
    if (!product) return;
    setQty(1);
    setLoadingWeather(true);
    fetch(`/api/external/weather?city=${encodeURIComponent(product.originHub)}`)
      .then((r) => (r.ok ? r.json() : null))
      .then((data: HubWeatherResponse | null) => setWeather(data))
      .catch(() => setWeather(null))
      .finally(() => setLoadingWeather(false));
  }, [product]);

  if (!product) return null;

  const convertedPrice = product.priceUsd * fxRate;
  const maxQty = Math.max(1, product.stock);

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center p-4 bg-slate-950/40 backdrop-blur-[2px]">
      <div
        className="w-full max-w-2xl bg-white border border-slate-200 rounded-xl overflow-hidden grid grid-cols-1 md:grid-cols-12"
        role="dialog"
        aria-modal="true"
        aria-label={product.name}
      >
        <div className="md:col-span-6 bg-slate-100 border-b md:border-b-0 md:border-r border-slate-200">
          <img
            src={product.imageUrl}
            alt={product.name}
            referrerPolicy="no-referrer"
            className="w-full h-full object-cover aspect-[4/3] md:aspect-auto"
          />
        </div>

        <div className="md:col-span-6 p-6 flex flex-col justify-between space-y-5">
          <div className="space-y-3">
            <div className="flex items-start justify-between gap-2">
              <div className="text-xs text-slate-500">
                <span>{product.category}</span>
                <span className="mx-1.5">·</span>
                <span className="font-mono">{product.sku}</span>
              </div>
              <button
                type="button"
                onClick={onClose}
                className="p-1.5 rounded-lg text-slate-400 hover:text-slate-900 hover:bg-slate-100 -mt-1 -mr-1"
                aria-label="Закрыть карточку"
              >
                <X className="w-4 h-4" />
              </button>
            </div>

            <h2 className="text-xl font-semibold text-slate-900 leading-snug">
              {product.name}
            </h2>

            <p className="text-xs text-slate-600 leading-relaxed">
              {product.description}
            </p>

            <div className="pt-2 border-t border-slate-100 space-y-1.5 text-xs">
              <div className="flex justify-between">
                <span className="text-slate-500">Вес отправления</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {product.weightKg.toFixed(1)} кг
                </span>
              </div>
              <div className="flex justify-between">
                <span className="text-slate-500">Склад отгрузки</span>
                <span className="font-mono text-slate-900">
                  {product.originHub} ({product.stock} шт.)
                </span>
              </div>
              <div className="flex justify-between items-center">
                <span className="inline-flex items-center gap-1 text-slate-500">
                  <CloudSun className="w-3.5 h-3.5" />
                  Погода в хабе
                </span>
                <span className="font-mono text-slate-800">
                  {loadingWeather
                    ? 'запрос...'
                    : weather
                      ? `${weather.temperatureC.toFixed(1)}°C · ${weather.logisticsAdvisory} (${weather.cacheStatus})`
                      : '—'}
                </span>
              </div>
            </div>
          </div>

          <div className="pt-4 border-t border-slate-200 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-lg font-semibold font-mono tabular-nums text-slate-900">
                {formatMoney(convertedPrice * qty, currency)}
              </span>

              <div className="flex items-center gap-1.5">
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.max(1, q - 1))}
                  className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"
                  aria-label="Меньше"
                >
                  <Minus className="w-3.5 h-3.5" />
                </button>
                <span className="w-8 text-center text-xs font-mono tabular-nums">
                  {qty}
                </span>
                <button
                  type="button"
                  onClick={() => setQty((q) => Math.min(maxQty, q + 1))}
                  className="w-8 h-8 rounded-lg border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-50"
                  aria-label="Больше"
                >
                  <Plus className="w-3.5 h-3.5" />
                </button>
              </div>
            </div>

            <button
              type="button"
              disabled={product.stock <= 0}
              onClick={() => {
                onAdd(product, qty);
                onClose();
              }}
              className="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500 transition-colors flex items-center justify-center gap-2"
            >
              <ShoppingBag className="w-4 h-4" />
              {product.stock <= 0 ? 'Нет на складе' : 'Добавить в корзину'}
            </button>
          </div>
        </div>
      </div>
    </div>
  );
}
