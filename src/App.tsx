import { useCallback, useEffect, useState } from 'react';
import { ShoppingBag } from 'lucide-react';
import type {
  CurrencyCode,
  FxRatesResponse,
  Order,
  Product,
  SystemSnapshot,
} from '../shared/types.ts';
import { CartDrawer, type CartEntry } from './components/CartDrawer.tsx';
import { ExternalApiView } from './components/ExternalApiView.tsx';
import { PaymentsView } from './components/PaymentsView.tsx';
import { QueueCacheView } from './components/QueueCacheView.tsx';
import { StorageView } from './components/StorageView.tsx';
import { StorefrontView } from './components/StorefrontView.tsx';

type ActiveTab = 'storefront' | 'payments' | 'queue' | 'storage' | 'external';

const NAV_ITEMS: Array<{ id: ActiveTab; label: string }> = [
  { id: 'storefront', label: 'Витрина' },
  { id: 'payments', label: 'Платежи' },
  { id: 'queue', label: 'Очередь и Redis' },
  { id: 'storage', label: 'Хранилище S3' },
  { id: 'external', label: 'Внешние API' },
];

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('storefront');
  const [snapshot, setSnapshot] = useState<SystemSnapshot | null>(null);
  const [loading, setLoading] = useState(true);
  const [loadError, setLoadError] = useState<string | null>(null);

  const [currency, setCurrency] = useState<CurrencyCode>('USD');
  const [fxData, setFxData] = useState<FxRatesResponse | null>(null);
  const [cart, setCart] = useState<CartEntry[]>([]);
  const [cartOpen, setCartOpen] = useState(false);

  const fetchSnapshot = useCallback(async () => {
    try {
      const resp = await fetch('/api/snapshot');
      if (!resp.ok) {
        throw new Error(`HTTP ${resp.status}`);
      }
      const data = (await resp.json()) as SystemSnapshot;
      setSnapshot(data);
      setLoadError(null);
    } catch {
      setLoadError('Не удалось получить состояние сервера');
    } finally {
      setLoading(false);
    }
  }, []);

  const fetchFx = useCallback(async (bypass = false) => {
    try {
      const resp = await fetch(
        `/api/external/fx-rates?bypass=${bypass ? '1' : '0'}`,
      );
      if (resp.ok) {
        const data = (await resp.json()) as FxRatesResponse;
        setFxData(data);
      }
    } catch {
      // Non-fatal; fallback stays USD=1
    }
  }, []);

  useEffect(() => {
    if (import.meta.env.MODE === 'pages') {
      import('./demo.json').then(({ default: demo }) => {
        const products = demo.products.map(product => ({
          ...product, imageUrl: import.meta.env.BASE_URL + product.imageUrl.slice(1),
        }));
        setSnapshot({ ...demo, products } as SystemSnapshot);
        setLoading(false);
      });
      return;
    }
    void fetchSnapshot();
    void fetchFx(false);

    const es = new EventSource('/api/events/stream');
    es.addEventListener('update', () => {
      void fetchSnapshot();
    });

    // Keep TTL countdowns & queue timings fresh while active
    const interval = setInterval(() => {
      void fetchSnapshot();
    }, 3000);

    return () => {
      es.close();
      clearInterval(interval);
    };
  }, [fetchSnapshot, fetchFx]);

  function handleAddToCart(product: Product, qty = 1) {
    setCart((prev) => {
      const existing = prev.find((i) => i.product.id === product.id);
      if (existing) {
        return prev.map((i) =>
          i.product.id === product.id
            ? { ...i, quantity: Math.min(product.stock, i.quantity + qty) }
            : i,
        );
      }
      return [...prev, { product, quantity: Math.min(product.stock, qty) }];
    });
  }

  function handleUpdateQty(productId: string, delta: number) {
    setCart((prev) =>
      prev
        .map((item) =>
          item.product.id === productId
            ? {
                ...item,
                quantity: Math.min(item.product.stock, item.quantity + delta),
              }
            : item,
        )
        .filter((item) => item.quantity > 0),
    );
  }

  function handleRemoveItem(productId: string) {
    setCart((prev) => prev.filter((item) => item.product.id !== productId));
  }

  function handleOrderCreated(_order: Order) {
    void fetchSnapshot();
  }

  const cartCount = cart.reduce((sum, item) => sum + item.quantity, 0);
  const fxRate = fxData?.rates[currency] ?? 1;

  return (
    <div className="min-h-screen flex flex-col bg-neutral-50 text-slate-900">
      {/* 3-Zone Top Bar Contract */}
      <header className="bg-white border-b border-slate-200 sticky top-0 z-30">
        <div className="max-w-[1280px] mx-auto px-6 py-4 flex items-center justify-between gap-8">
          {/* Zone 1: Single text element wordmark */}
          <button
            type="button"
            onClick={() => setActiveTab('storefront')}
            className="text-lg font-semibold tracking-tight text-slate-900 whitespace-nowrap shrink-0 font-display"
          >
            NordicCraft
          </button>

          {/* Zone 2: 5 concise single-line navigation links */}
          <nav
            aria-label="Основная навигация"
            className="hidden md:flex items-center gap-6 text-sm font-medium text-slate-600"
          >
            {NAV_ITEMS.map((item) => {
              const isActive = activeTab === item.id;
              return (
                <button
                  key={item.id}
                  type="button"
                  onClick={() => setActiveTab(item.id)}
                  className={`py-1 border-b-2 transition-colors whitespace-nowrap shrink-0 ${
                    isActive
                      ? 'border-slate-900 text-slate-900'
                      : 'border-transparent hover:text-slate-900'
                  }`}
                >
                  {item.label}
                </button>
              );
            })}
          </nav>

          {/* Zone 3: 1 primary action */}
          <div className="shrink-0">
            <button
              type="button"
              onClick={() => setCartOpen(true)}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors whitespace-nowrap shrink-0"
            >
              <ShoppingBag className="w-3.5 h-3.5" />
              Корзина{cartCount > 0 ? ` (${cartCount})` : ''}
            </button>
          </div>
        </div>

        {/* Mobile navigation strip */}
        <div className="md:hidden border-t border-slate-100 px-4 py-2 flex items-center gap-4 overflow-x-auto text-xs font-medium text-slate-600">
          {NAV_ITEMS.map((item) => (
            <button
              key={item.id}
              type="button"
              onClick={() => setActiveTab(item.id)}
              className={`py-1 whitespace-nowrap shrink-0 ${
                activeTab === item.id
                  ? 'text-slate-900 font-semibold'
                  : 'text-slate-500'
              }`}
            >
              {item.label}
            </button>
          ))}
        </div>
      </header>

      {/* Main Content */}
      <main className="flex-1 max-w-[1280px] w-full mx-auto px-6 py-8">
        {loading && !snapshot ? (
          <div className="grid grid-cols-1 md:grid-cols-2 lg:grid-cols-4 gap-6 py-8">
            {[1, 2, 3, 4].map((n) => (
              <div
                key={n}
                className="h-80 rounded-xl border border-slate-200 bg-white animate-pulse"
              />
            ))}
          </div>
        ) : loadError && !snapshot ? (
          <div className="bg-white border border-red-200 rounded-xl p-8 text-center space-y-3">
            <p className="text-sm font-medium text-red-700">{loadError}</p>
            <button
              type="button"
              onClick={() => void fetchSnapshot()}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium"
            >
              Повторить запрос
            </button>
          </div>
        ) : snapshot ? (
          <>
            {activeTab === 'storefront' && (
              <StorefrontView
                snapshot={snapshot}
                currency={currency}
                fxData={fxData}
                onCurrencyChange={setCurrency}
                onRefreshFx={(bypass) => void fetchFx(bypass)}
                onAddToCart={handleAddToCart}
                onNavigateTab={setActiveTab}
              />
            )}
            {activeTab === 'payments' && (
              <PaymentsView
                snapshot={snapshot}
                onGoToStorefront={() => setActiveTab('storefront')}
              />
            )}
            {activeTab === 'queue' && <QueueCacheView snapshot={snapshot} />}
            {activeTab === 'storage' && <StorageView snapshot={snapshot} />}
            {activeTab === 'external' && (
              <ExternalApiView
                snapshot={snapshot}
                fxData={fxData}
                onRefreshFx={fetchFx}
              />
            )}
          </>
        ) : null}
      </main>

      {/* Quiet Footer */}
      <footer className="border-t border-slate-200 bg-white mt-12">
        <div className="max-w-[1280px] mx-auto px-6 py-6 flex flex-wrap items-center justify-between gap-4 text-xs text-slate-500">
          <span>NordicCraft · Архитектурный маркетплейс и бэкенд-интеграции</span>
          <div className="flex items-center gap-5">
            <button
              type="button"
              onClick={() => setActiveTab('payments')}
              className="hover:text-slate-900"
            >
              Stripe Webhooks
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('storage')}
              className="hover:text-slate-900"
            >
              S3 Storage
            </button>
            <button
              type="button"
              onClick={() => setActiveTab('queue')}
              className="hover:text-slate-900"
            >
              Очередь и Redis
            </button>
          </div>
        </div>
      </footer>

      <CartDrawer
        open={cartOpen}
        onClose={() => setCartOpen(false)}
        items={cart}
        currency={currency}
        fxRate={fxRate}
        onUpdateQty={handleUpdateQty}
        onRemoveItem={handleRemoveItem}
        onClearCart={() => setCart([])}
        onOrderCreated={handleOrderCreated}
        onOpenPaymentsTab={() => setActiveTab('payments')}
      />
    </div>
  );
}
