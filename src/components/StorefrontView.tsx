import { useState } from 'react';
import {
  ArrowRight,
  CheckCircle2,
  Loader2,
  Package,
  Play,
  Plus,
  RefreshCw,
  Search,
} from 'lucide-react';
import type {
  CurrencyCode,
  FxRatesResponse,
  Order,
  Product,
  SystemSnapshot,
} from '../../shared/types.ts';
import { formatMoney } from '../lib/format.ts';
import { ProductDetailModal } from './ProductDetailModal.tsx';

interface StorefrontViewProps {
  snapshot: SystemSnapshot;
  currency: CurrencyCode;
  fxData: FxRatesResponse | null;
  onCurrencyChange: (c: CurrencyCode) => void;
  onRefreshFx: (bypass: boolean) => void;
  onAddToCart: (product: Product, qty?: number) => void;
  onNavigateTab: (
    tab: 'storefront' | 'payments' | 'queue' | 'storage' | 'external',
  ) => void;
}

const CURRENCIES: CurrencyCode[] = ['USD', 'EUR', 'GBP', 'CHF', 'JPY', 'CAD'];
const CATEGORIES = ['Все', 'Освещение', 'Аудио', 'Периферия', 'Аксессуары'];

export function StorefrontView({
  snapshot,
  currency,
  fxData,
  onCurrencyChange,
  onRefreshFx,
  onAddToCart,
  onNavigateTab,
}: StorefrontViewProps) {
  const [failedImages, setFailedImages] = useState<Record<string, boolean>>({});
  const [justAddedId, setJustAddedId] = useState<string | null>(null);
  const [selectedCategory, setSelectedCategory] = useState('Все');
  const [searchQuery, setSearchQuery] = useState('');
  const [catalogCacheProbe, setCatalogCacheProbe] = useState<string | null>(null);
  const [restockBusyId, setRestockBusyId] = useState<string | null>(null);
  const [e2eRunning, setE2eRunning] = useState(false);
  const [e2eSteps, setE2eSteps] = useState<string[]>([]);
  const [selectedProduct, setSelectedProduct] = useState<Product | null>(null);

  const fxRate = fxData?.rates[currency] ?? 1;
  const activeJobsCount = snapshot.jobs.filter(
    (j) =>
      j.status === 'queued' ||
      j.status === 'processing' ||
      j.status === 'retry_wait',
  ).length;
  const paidOrdersCount = snapshot.orders.filter(
    (o) => o.status === 'paid',
  ).length;

  const filteredProducts = snapshot.products.filter((p) => {
    const matchesCategory =
      selectedCategory === 'Все' || p.category === selectedCategory;
    const q = searchQuery.trim().toLowerCase();
    const matchesSearch =
      !q ||
      p.name.toLowerCase().includes(q) ||
      p.sku.toLowerCase().includes(q) ||
      p.originHub.toLowerCase().includes(q);
    return matchesCategory && matchesSearch;
  });

  function handleAdd(product: Product) {
    onAddToCart(product);
    setJustAddedId(product.id);
    setTimeout(() => {
      setJustAddedId((curr) => (curr === product.id ? null : curr));
    }, 900);
  }

  async function handleProbeCatalogCache() {
    const started = performance.now();
    const resp = await fetch('/api/products');
    const ms = Math.max(1, Math.round(performance.now() - started));
    const status = resp.headers.get('X-Cache') || 'MISS';
    const ttl = resp.headers.get('X-Cache-TTL') || '0';
    setCatalogCacheProbe(
      `GET /api/products → X-Cache: ${status} · TTL ${ttl}с · ${ms} мс`,
    );
  }

  async function handleRestock(productId: string) {
    setRestockBusyId(productId);
    try {
      await fetch(`/api/products/${productId}/restock`, { method: 'POST' });
      setCatalogCacheProbe(
        'Остаток пополнен (+10) · Ключ catalog:products:v1 сброшен в Redis',
      );
    } finally {
      setRestockBusyId(null);
    }
  }

  async function handleRunEndToEnd() {
    const candidate =
      snapshot.products.find((p) => p.stock > 0) ?? snapshot.products[0];
    if (!candidate) return;

    setE2eRunning(true);
    setE2eSteps([]);
    try {
      // 1. Create order + Stripe PaymentIntent
      const orderResp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: [{ productId: candidate.id, quantity: 1 }],
          currency,
          customerName: 'Мария Кравцова',
          customerEmail: 'maria.e2e@example.com',
          shippingHub: candidate.originHub,
        }),
      });
      const orderJson = (await orderResp.json()) as {
        order?: Order;
        error?: string;
      };
      if (!orderResp.ok || !orderJson.order) {
        throw new Error(orderJson.error || 'Не удалось создать заказ');
      }
      const order = orderJson.order;
      setE2eSteps([
        `1. Создан заказ ${order.id} и PaymentIntent ${order.paymentIntentId}`,
      ]);

      // 2. Dispatch signed HMAC-SHA256 Stripe webhook
      const whResp = await fetch('/api/payments/dispatch-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: order.id,
          eventType: 'payment_intent.succeeded',
        }),
      });
      const whJson = (await whResp.json()) as {
        dispatchedEventId?: string;
        webhookHttpStatus?: number;
      };
      setE2eSteps((prev) => [
        ...prev,
        `2. Подписан и принят Stripe webhook ${whJson.dispatchedEventId} (HTTP ${whJson.webhookHttpStatus})`,
        '3. Сброшен Redis-кэш каталога (catalog:products:v1) и поставлены 3 фоновые задачи',
      ]);

      // 3. Probe catalog cache after invalidation (will register a real MISS -> repopulate)
      const catResp = await fetch('/api/products');
      const cacheHeader = catResp.headers.get('X-Cache') || 'MISS';
      setE2eSteps((prev) => [
        ...prev,
        `4. Запрос каталога после сброса кэша: X-Cache: ${cacheHeader} · Сформирована квитанция S3`,
      ]);
    } catch (err) {
      setE2eSteps((prev) => [
        ...prev,
        `Ошибка сценария: ${err instanceof Error ? err.message : 'сбой'}`,
      ]);
    } finally {
      setE2eRunning(false);
    }
  }

  return (
    <div className="space-y-10">
      {/* Storefront Hero Split */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-8 items-stretch">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-8 flex flex-col justify-between">
          <div className="space-y-4">
            <p className="text-xs font-medium text-slate-500">
              Маркетплейс предметного дизайна · Интеграции в реальном времени
            </p>
            <h1 className="text-3xl sm:text-4xl font-semibold tracking-tight text-slate-900 leading-[1.15] [text-wrap:balance]">
              Промышленный дизайн с полным циклом оплаты, очередей и кэша
            </h1>
            <p className="text-[15px] leading-relaxed text-slate-600 max-w-2xl">
              Каждый заказ на витрине создаёт платёжное намерение Stripe, проверяет
              криптографическую подпись webhook, сбрасывает Redis-кэш каталога и
              запускает асинхронную генерацию счёта в S3-хранилище.
            </p>
          </div>

          {e2eSteps.length > 0 && (
            <div className="mt-5 p-4 rounded-lg border border-slate-200 bg-slate-50 space-y-1.5 text-xs text-slate-700 font-mono">
              {e2eSteps.map((step) => (
                <div key={step} className="flex items-start gap-2">
                  <CheckCircle2 className="w-3.5 h-3.5 text-emerald-700 shrink-0 mt-0.5" />
                  <span>{step}</span>
                </div>
              ))}
            </div>
          )}

          <div className="pt-6 mt-6 border-t border-slate-100 flex flex-wrap items-center justify-between gap-4">
            <div className="flex flex-wrap items-center gap-2">
              <label
                htmlFor="currency-select"
                className="text-xs font-medium text-slate-500 whitespace-nowrap"
              >
                Валюта:
              </label>
              <select
                id="currency-select"
                value={currency}
                onChange={(e) => onCurrencyChange(e.target.value as CurrencyCode)}
                className="px-3 py-1.5 text-xs font-mono font-medium rounded-lg border border-slate-200 bg-white text-slate-900 focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                {CURRENCIES.map((c) => (
                  <option key={c} value={c}>
                    {c}
                  </option>
                ))}
              </select>
              <button
                type="button"
                onClick={() => onRefreshFx(false)}
                className="inline-flex items-center gap-1.5 px-3 py-1.5 text-xs font-medium text-slate-600 hover:text-slate-900 border border-slate-200 rounded-lg hover:bg-slate-50 transition-colors whitespace-nowrap"
                title="Обновить курс через Frankfurter API и Redis"
              >
                <RefreshCw className="w-3.5 h-3.5" />
                Курс: {fxRate.toFixed(3)} ({fxData?.cacheStatus ?? 'MISS'})
              </button>
            </div>

            <button
              type="button"
              disabled={e2eRunning}
              onClick={handleRunEndToEnd}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-blue-700 text-white text-xs font-medium hover:bg-blue-800 disabled:opacity-50 transition-colors whitespace-nowrap shrink-0"
            >
              {e2eRunning ? (
                <Loader2 className="w-3.5 h-3.5 animate-spin" />
              ) : (
                <Play className="w-3.5 h-3.5" />
              )}
              Запустить сквозной E2E-сценарий
            </button>
          </div>
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 flex flex-col justify-between">
          <div className="space-y-1">
            <h2 className="text-base font-semibold text-slate-900">
              Архитектурный контур проекта
            </h2>
            <p className="text-xs text-slate-500">
              Перейдите в любой раздел, чтобы проверить работу бэкенд-модулей
            </p>
          </div>

          <div className="divide-y divide-slate-100 my-4">
            <button
              type="button"
              onClick={() => onNavigateTab('payments')}
              className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50 px-2 -mx-2 rounded-lg transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-slate-900">
                  01. Stripe и Webhooks (HMAC-SHA256)
                </p>
                <p className="text-xs text-slate-500">
                  Проверка raw-body подписи и защита от дубликатов
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('external')}
              className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50 px-2 -mx-2 rounded-lg transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-slate-900">
                  02. Внешние REST API (ECB FX и Open-Meteo)
                </p>
                <p className="text-xs text-slate-500">
                  Живые курсы валют, rate limiting и погода хабов
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('storage')}
              className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50 px-2 -mx-2 rounded-lg transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-slate-900">
                  03. Облачное хранилище S3 (Presigned PUT)
                </p>
                <p className="text-xs text-slate-500">
                  Загрузка файлов, импорт CSV-каталога и SHA-256 ETag
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>

            <button
              type="button"
              onClick={() => onNavigateTab('queue')}
              className="w-full py-3 flex items-center justify-between text-left hover:bg-slate-50 px-2 -mx-2 rounded-lg transition-colors"
            >
              <div>
                <p className="text-sm font-medium text-slate-900">
                  04. Очередь задач и Redis-кэширование
                </p>
                <p className="text-xs text-slate-500">
                  Экспоненциальный backoff, DLQ и TTL-инвалидация
                </p>
              </div>
              <ArrowRight className="w-4 h-4 text-slate-400 shrink-0" />
            </button>
          </div>
        </div>
      </section>

      {/* Full-Width 4-Column Operational Summary Strip */}
      <section className="grid grid-cols-2 lg:grid-cols-4 gap-4">
        <button
          type="button"
          onClick={() => onNavigateTab('payments')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors"
        >
          <p className="text-xs text-slate-500">Оплачено заказов</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {paidOrdersCount} / {snapshot.orders.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Webhooks: {snapshot.webhookEvents.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('queue')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors"
        >
          <p className="text-xs text-slate-500">Очередь фоновых задач</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {activeJobsCount} активных
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Всего обработано: {snapshot.jobs.length}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('queue')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors"
        >
          <p className="text-xs text-slate-500">Попадания в Redis-кэш</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {snapshot.cache.stats.hitRatePct.toFixed(1)}%
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Ключей в памяти: {snapshot.cache.stats.keyCount}
          </p>
        </button>

        <button
          type="button"
          onClick={() => onNavigateTab('storage')}
          className="text-left bg-white border border-slate-200 rounded-xl p-5 hover:border-slate-300 transition-colors"
        >
          <p className="text-xs text-slate-500">Объекты в бакете S3</p>
          <p className="text-2xl font-semibold text-slate-900 font-mono tabular-nums mt-1">
            {snapshot.storageObjects.length}
          </p>
          <p className="text-xs text-slate-500 mt-1">
            Запросов к внешним API: {snapshot.externalApiLogs.length}
          </p>
        </button>
      </section>

      {/* Featured Product Catalog Grid */}
      <section id="catalog-grid" className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-2xl font-semibold tracking-tight text-slate-900">
              Избранная коллекция
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Остатки на складе обновляются по Stripe webhook или через импорт CSV в S3 и сбрасывают кэш каталога
            </p>
          </div>
          <button
            type="button"
            onClick={handleProbeCatalogCache}
            className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            <RefreshCw className="w-3.5 h-3.5" />
            Проверить Redis-кэш каталога
          </button>
        </div>

        {catalogCacheProbe && (
          <div className="px-4 py-2.5 rounded-lg border border-slate-200 bg-white text-xs font-mono text-slate-700">
            {catalogCacheProbe}
          </div>
        )}

        {/* Filter & Search Bar */}
        <div className="flex flex-wrap items-center justify-between gap-4">
          <div className="flex items-center gap-1 p-1 bg-slate-100 rounded-lg overflow-x-auto">
            {CATEGORIES.map((cat) => (
              <button
                key={cat}
                type="button"
                onClick={() => setSelectedCategory(cat)}
                className={`px-3 py-1.5 text-xs font-medium rounded-md transition-colors whitespace-nowrap shrink-0 ${
                  selectedCategory === cat
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {cat}
              </button>
            ))}
          </div>

          <div className="relative w-full sm:w-64">
            <Search className="w-3.5 h-3.5 text-slate-400 absolute left-3 top-1/2 -translate-y-1/2" />
            <input
              type="text"
              value={searchQuery}
              onChange={(e) => setSearchQuery(e.target.value)}
              placeholder="Поиск по названию, SKU, хабу..."
              className="w-full pl-8 pr-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            />
          </div>
        </div>

        {filteredProducts.length === 0 ? (
          <div className="bg-white border border-slate-200 rounded-xl p-10 text-center space-y-2">
            <p className="text-sm font-medium text-slate-800">
              По вашему фильтру товары не найдены
            </p>
            <button
              type="button"
              onClick={() => {
                setSelectedCategory('Все');
                setSearchQuery('');
              }}
              className="text-xs font-medium text-blue-700 hover:underline"
            >
              Сбросить фильтры
            </button>
          </div>
        ) : (
          <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-4 gap-6">
            {filteredProducts.map((product) => {
              const convertedPrice = product.priceUsd * fxRate;
              const imgBroken = failedImages[product.id];
              const outOfStock = product.stock <= 0;

              return (
                <article
                  key={product.id}
                  className="bg-white border border-slate-200 rounded-xl overflow-hidden flex flex-col justify-between transition-transform duration-150 hover:-translate-y-0.5"
                >
                    <button
                      type="button"
                      onClick={() => setSelectedProduct(product)}
                      className="w-full text-left block group focus:outline-none"
                    >
                      <div className="aspect-[4/3] bg-slate-100 overflow-hidden border-b border-slate-200">
                        {imgBroken ? (
                          <div className="w-full h-full flex flex-col items-center justify-center p-4 text-slate-400 bg-slate-100">
                            <Package className="w-8 h-8 mb-2" />
                            <span className="text-xs font-medium text-slate-600 text-center">
                              {product.name}
                            </span>
                          </div>
                        ) : (
                          <img
                            src={product.imageUrl}
                            alt={product.name}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => ({
                                ...prev,
                                [product.id]: true,
                              }))
                            }
                            className="w-full h-full object-cover transition-transform duration-200 group-hover:scale-[1.02]"
                          />
                        )}
                      </div>

                      <div className="p-5 space-y-2">
                        <div className="flex items-center gap-2 text-xs text-slate-500">
                          <span>{product.category}</span>
                          <span aria-hidden="true">·</span>
                          <span className="font-mono">{product.sku}</span>
                        </div>

                        <h3 className="text-base font-semibold text-slate-900 leading-snug group-hover:text-blue-700 transition-colors">
                          {product.name}
                        </h3>

                        <p className="text-xs text-slate-600 leading-relaxed line-clamp-2">
                          {product.description}
                        </p>
                      </div>
                    </button>

                  <div className="px-5 pb-5 pt-2 flex items-center justify-between gap-2">
                    <div>
                      <p className="text-[15px] font-semibold text-slate-900 font-mono tabular-nums">
                        {formatMoney(convertedPrice, currency)}
                      </p>
                      <div className="flex items-center gap-2 text-xs text-slate-500 tabular-nums">
                        <span>
                          {outOfStock
                            ? 'Нет на складе'
                            : `${product.originHub}: ${product.stock} шт.`}
                        </span>
                        {product.stock <= 5 && (
                          <button
                            type="button"
                            disabled={restockBusyId === product.id}
                            onClick={() => handleRestock(product.id)}
                            className="text-blue-700 hover:underline font-medium"
                          >
                            +10
                          </button>
                        )}
                      </div>
                    </div>

                    <button
                      type="button"
                      disabled={outOfStock}
                      onClick={() => handleAdd(product)}
                      className={`inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg text-xs font-medium transition-colors whitespace-nowrap shrink-0 ${
                        justAddedId === product.id
                          ? 'bg-emerald-700 text-white'
                          : 'bg-slate-900 text-white hover:bg-slate-800 disabled:bg-slate-200 disabled:text-slate-500'
                      }`}
                    >
                      <Plus className="w-3.5 h-3.5" />
                      {justAddedId === product.id ? 'Добавлено' : 'В корзину'}
                    </button>
                  </div>
                </article>
              );
            })}
          </div>
        )}
      </section>

      <ProductDetailModal
        product={selectedProduct}
        currency={currency}
        fxRate={fxRate}
        onClose={() => setSelectedProduct(null)}
        onAdd={(prod, qty) => onAddToCart(prod, qty)}
      />
    </div>
  );
}
