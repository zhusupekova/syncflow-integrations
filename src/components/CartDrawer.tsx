import { useState } from 'react';
import {
  CheckCircle2,
  CreditCard,
  Loader2,
  Minus,
  Plus,
  ShieldAlert,
  ShoppingBag,
  Trash2,
  X,
} from 'lucide-react';
import type { CurrencyCode, Order, Product } from '../../shared/types.ts';
import { formatMoney } from '../lib/format.ts';

export interface CartEntry {
  product: Product;
  quantity: number;
}

interface CartDrawerProps {
  open: boolean;
  onClose: () => void;
  items: CartEntry[];
  currency: CurrencyCode;
  fxRate: number;
  onUpdateQty: (productId: string, delta: number) => void;
  onRemoveItem: (productId: string) => void;
  onClearCart: () => void;
  onOrderCreated: (order: Order) => void;
  onOpenPaymentsTab: () => void;
}

export function CartDrawer({
  open,
  onClose,
  items,
  currency,
  fxRate,
  onUpdateQty,
  onRemoveItem,
  onClearCart,
  onOrderCreated,
  onOpenPaymentsTab,
}: CartDrawerProps) {
  const [customerName, setCustomerName] = useState('Алексей Соколов');
  const [customerEmail, setCustomerEmail] = useState('alexey@example.com');
  const [shippingHub, setShippingHub] = useState('Berlin');
  const [submitting, setSubmitting] = useState(false);
  const [webhookBusy, setWebhookBusy] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [createdOrder, setCreatedOrder] = useState<Order | null>(null);
  const [webhookResultMsg, setWebhookResultMsg] = useState<string | null>(null);

  if (!open) return null;

  const totalUsd = items.reduce(
    (sum, item) => sum + item.product.priceUsd * item.quantity,
    0,
  );
  const totalConverted = totalUsd * fxRate;

  async function handleCheckout(e: React.FormEvent) {
    e.preventDefault();
    if (items.length === 0) return;

    setSubmitting(true);
    setErrorMsg(null);
    setWebhookResultMsg(null);

    try {
      const resp = await fetch('/api/orders', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          items: items.map((i) => ({
            productId: i.product.id,
            quantity: i.quantity,
          })),
          currency,
          customerName,
          customerEmail,
          shippingHub,
        }),
      });
      const data = (await resp.json()) as { order?: Order; error?: string };
      if (!resp.ok || !data.order) {
        throw new Error(data.error || 'Не удалось создать платёжное намерение');
      }
      setCreatedOrder(data.order);
      onOrderCreated(data.order);
      onClearCart();
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка оформления');
    } finally {
      setSubmitting(false);
    }
  }

  async function handleSimulateWebhook(
    eventType: 'payment_intent.succeeded' | 'payment_intent.payment_failed',
    tamperSignature = false,
  ) {
    if (!createdOrder) return;
    setWebhookBusy(true);
    setWebhookResultMsg(null);
    try {
      const resp = await fetch('/api/payments/dispatch-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: createdOrder.id,
          eventType,
          tamperSignature,
        }),
      });
      const data = (await resp.json()) as {
        dispatchedEventId?: string;
        webhookHttpStatus?: number;
        webhookResponse?: { status?: string; error?: string };
      };
      if (data.webhookHttpStatus === 200) {
        setCreatedOrder((prev) =>
          prev
            ? {
                ...prev,
                status:
                  eventType === 'payment_intent.succeeded' ? 'paid' : 'failed',
              }
            : null,
        );
        setWebhookResultMsg(
          `Webhook ${data.dispatchedEventId} принят (HTTP 200). Фоновые задачи поставлены в очередь.`,
        );
      } else {
        setWebhookResultMsg(
          `Webhook отклонён сервером (HTTP ${data.webhookHttpStatus}): ${data.webhookResponse?.error ?? 'Ошибка подписи'}`,
        );
      }
    } catch {
      setWebhookResultMsg('Сетевая ошибка при отправке webhook');
    } finally {
      setWebhookBusy(false);
    }
  }

  return (
    <div className="fixed inset-0 z-50 flex justify-end bg-slate-950/35 backdrop-blur-[2px]">
      <div
        className="w-full max-w-md bg-white h-full border-l border-slate-200 flex flex-col justify-between overflow-hidden"
        role="dialog"
        aria-modal="true"
        aria-label="Корзина и оформление оплаты"
      >
        <div className="flex items-center justify-between px-6 py-5 border-b border-slate-200">
          <div className="flex items-center gap-2.5">
            <ShoppingBag className="w-5 h-5 text-slate-800" />
            <h2 className="text-lg font-semibold text-slate-900">
              {createdOrder ? `Заказ ${createdOrder.id}` : 'Корзина и оплата'}
            </h2>
          </div>
          <button
            type="button"
            onClick={() => {
              setCreatedOrder(null);
              setWebhookResultMsg(null);
              onClose();
            }}
            className="p-2 rounded-lg text-slate-500 hover:text-slate-900 hover:bg-slate-100 transition-colors"
            aria-label="Закрыть корзину"
          >
            <X className="w-5 h-5" />
          </button>
        </div>

        <div className="flex-1 overflow-y-auto px-6 py-5 space-y-6">
          {createdOrder ? (
            <div className="space-y-5">
              <div className="p-4 rounded-xl border border-slate-200 bg-slate-50 space-y-2">
                <div className="flex items-center justify-between text-xs text-slate-500">
                  <span>PaymentIntent</span>
                  <span className="font-mono text-slate-700">
                    {createdOrder.paymentIntentId}
                  </span>
                </div>
                <div className="flex items-center justify-between">
                  <span className="text-sm text-slate-600">Сумма к оплате</span>
                  <span className="text-lg font-semibold text-slate-900 tabular-nums">
                    {formatMoney(createdOrder.displayAmount, createdOrder.currency)}
                  </span>
                </div>
                <div className="flex items-center justify-between text-xs text-slate-500 pt-1 border-t border-slate-200">
                  <span>Статус заказа</span>
                  <span
                    className={`font-medium ${
                      createdOrder.status === 'paid'
                        ? 'text-emerald-700'
                        : createdOrder.status === 'failed'
                          ? 'text-red-700'
                          : 'text-amber-700'
                    }`}
                  >
                    {createdOrder.status === 'paid'
                      ? 'Оплачен'
                      : createdOrder.status === 'failed'
                        ? 'Ошибка оплаты'
                        : 'Ожидает подтверждения Stripe'}
                  </span>
                </div>
              </div>

              <div className="space-y-2.5">
                <p className="text-xs font-medium text-slate-500">
                  Отправить подписанный HMAC-SHA256 webhook на сервер
                </p>
                <button
                  type="button"
                  disabled={webhookBusy}
                  onClick={() => handleSimulateWebhook('payment_intent.succeeded')}
                  className="w-full py-2.5 px-4 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  {webhookBusy ? (
                    <Loader2 className="w-4 h-4 animate-spin" />
                  ) : (
                    <CheckCircle2 className="w-4 h-4" />
                  )}
                  Подтвердить оплату (payment_intent.succeeded)
                </button>

                <button
                  type="button"
                  disabled={webhookBusy}
                  onClick={() =>
                    handleSimulateWebhook('payment_intent.payment_failed')
                  }
                  className="w-full py-2 px-4 rounded-lg border border-slate-200 text-slate-700 text-sm font-medium hover:bg-slate-50 disabled:opacity-50 transition-colors"
                >
                  Имитировать отказ карты (payment_failed)
                </button>

                <button
                  type="button"
                  disabled={webhookBusy}
                  onClick={() =>
                    handleSimulateWebhook('payment_intent.succeeded', true)
                  }
                  className="w-full py-2 px-4 rounded-lg border border-red-200 text-red-700 text-sm font-medium hover:bg-red-50 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
                >
                  <ShieldAlert className="w-4 h-4" />
                  Отправить с поддельной подписью (400)
                </button>
              </div>

              {webhookResultMsg && (
                <div className="p-3.5 rounded-lg border border-slate-200 bg-slate-50 text-xs text-slate-700 leading-relaxed">
                  {webhookResultMsg}
                </div>
              )}

              <button
                type="button"
                onClick={() => {
                  onClose();
                  onOpenPaymentsTab();
                }}
                className="w-full py-2 px-4 rounded-lg text-sm font-medium text-blue-700 hover:bg-blue-50 transition-colors"
              >
                Открыть инспектор Webhooks и заказов →
              </button>
            </div>
          ) : items.length === 0 ? (
            <div className="py-16 text-center space-y-3">
              <ShoppingBag className="w-8 h-8 text-slate-300 mx-auto" />
              <p className="text-sm font-medium text-slate-700">
                Корзина пока пуста
              </p>
              <p className="text-xs text-slate-500 max-w-xs mx-auto">
                Добавьте товары из витрины, чтобы создать PaymentIntent в Stripe и запустить фоновую обработку.
              </p>
            </div>
          ) : (
            <>
              <div className="divide-y divide-slate-200">
                {items.map(({ product, quantity }) => (
                  <div
                    key={product.id}
                    className="py-3.5 flex items-start justify-between gap-3"
                  >
                    <div className="min-w-0">
                      <p className="text-sm font-medium text-slate-900 truncate">
                        {product.name}
                      </p>
                      <p className="text-xs text-slate-500 font-mono mt-0.5 tabular-nums">
                        {formatMoney(product.priceUsd * fxRate, currency)} × {quantity}
                      </p>
                    </div>
                    <div className="flex items-center gap-1.5 shrink-0">
                      <button
                        type="button"
                        onClick={() => onUpdateQty(product.id, -1)}
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                        aria-label="Уменьшить количество"
                      >
                        <Minus className="w-3.5 h-3.5" />
                      </button>
                      <span className="w-6 text-center text-xs font-mono tabular-nums">
                        {quantity}
                      </span>
                      <button
                        type="button"
                        onClick={() => onUpdateQty(product.id, 1)}
                        className="w-7 h-7 rounded border border-slate-200 flex items-center justify-center text-slate-600 hover:bg-slate-100"
                        aria-label="Увеличить количество"
                      >
                        <Plus className="w-3.5 h-3.5" />
                      </button>
                      <button
                        type="button"
                        onClick={() => onRemoveItem(product.id)}
                        className="w-7 h-7 rounded text-slate-400 hover:text-red-600 flex items-center justify-center"
                        aria-label="Удалить товар"
                      >
                        <Trash2 className="w-3.5 h-3.5" />
                      </button>
                    </div>
                  </div>
                ))}
              </div>

              <form
                id="checkout-form"
                onSubmit={handleCheckout}
                className="space-y-3.5 pt-4 border-t border-slate-200"
              >
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Покупатель
                  </label>
                  <input
                    type="text"
                    required
                    value={customerName}
                    onChange={(e) => setCustomerName(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    E-mail для квитанции (фоновая задача)
                  </label>
                  <input
                    type="email"
                    required
                    value={customerEmail}
                    onChange={(e) => setCustomerEmail(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 focus:outline-none focus:ring-2 focus:ring-blue-600"
                  />
                </div>
                <div>
                  <label className="block text-xs font-medium text-slate-600 mb-1">
                    Логистический хаб доставки
                  </label>
                  <select
                    value={shippingHub}
                    onChange={(e) => setShippingHub(e.target.value)}
                    className="w-full px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
                  >
                    <option value="Berlin">Berlin Hub (DE)</option>
                    <option value="Zurich">Zurich Hub (CH)</option>
                    <option value="London">London Hub (UK)</option>
                    <option value="Tokyo">Tokyo Hub (JP)</option>
                  </select>
                </div>
                {errorMsg && (
                  <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
                    {errorMsg}
                  </p>
                )}
              </form>
            </>
          )}
        </div>

        {!createdOrder && items.length > 0 && (
          <div className="px-6 py-4 border-t border-slate-200 bg-slate-50 space-y-3">
            <div className="flex items-center justify-between">
              <span className="text-sm text-slate-600">
                Итого ({currency}, курс {fxRate.toFixed(3)})
              </span>
              <span className="text-lg font-semibold text-slate-900 tabular-nums">
                {formatMoney(totalConverted, currency)}
              </span>
            </div>
            <button
              type="submit"
              form="checkout-form"
              disabled={submitting}
              className="w-full py-2.5 px-4 rounded-lg bg-blue-700 text-white text-sm font-medium hover:bg-blue-800 disabled:opacity-50 transition-colors flex items-center justify-center gap-2"
            >
              {submitting ? (
                <Loader2 className="w-4 h-4 animate-spin" />
              ) : (
                <CreditCard className="w-4 h-4" />
              )}
              Создать Stripe PaymentIntent
            </button>
          </div>
        )}
      </div>
    </div>
  );
}
