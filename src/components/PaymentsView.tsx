import { useState } from 'react';
import {
  CheckCircle2,
  ChevronDown,
  ChevronUp,
  Copy,
  Download,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  XCircle,
} from 'lucide-react';
import type { Order, SystemSnapshot, WebhookEventLog } from '../../shared/types.ts';
import { formatMoney, formatTime } from '../lib/format.ts';

interface PaymentsViewProps {
  snapshot: SystemSnapshot;
  onGoToStorefront: () => void;
}

export function PaymentsView({ snapshot, onGoToStorefront }: PaymentsViewProps) {
  const [busyKey, setBusyKey] = useState<string | null>(null);
  const [feedback, setFeedback] = useState<string | null>(null);
  const [expandedEventId, setExpandedEventId] = useState<string | null>(null);

  async function dispatchWebhook(options: {
    orderId: string;
    eventType:
      | 'payment_intent.succeeded'
      | 'payment_intent.payment_failed'
      | 'charge.refunded';
    tamperSignature?: boolean;
    replayEventId?: string;
    actionKey: string;
  }) {
    setBusyKey(options.actionKey);
    setFeedback(null);
    try {
      const resp = await fetch('/api/payments/dispatch-webhook', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          orderId: options.orderId,
          eventType: options.eventType,
          tamperSignature: options.tamperSignature,
          replayEventId: options.replayEventId,
        }),
      });
      const data = (await resp.json()) as {
        dispatchedEventId?: string;
        webhookHttpStatus?: number;
        webhookResponse?: { duplicate?: boolean; error?: string };
      };
      if (data.webhookHttpStatus === 200) {
        if (data.webhookResponse?.duplicate) {
          setFeedback(
            `Идемпотентность сработала: событие ${data.dispatchedEventId} уже обработано ранее (HTTP 200, дубликат пропущен).`,
          );
        } else {
          setFeedback(
            `Webhook ${data.dispatchedEventId} (${options.eventType}) прошёл проверку HMAC-SHA256 и обработан (HTTP 200).`,
          );
        }
      } else {
        setFeedback(
          `Сервер отклонил webhook (HTTP ${data.webhookHttpStatus}): ${data.webhookResponse?.error ?? 'Неверная подпись'}`,
        );
      }
    } catch {
      setFeedback('Ошибка соединения с сервером');
    } finally {
      setBusyKey(null);
    }
  }

  function renderOrderStatus(order: Order) {
    if (order.status === 'paid') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Оплачен
        </span>
      );
    }
    if (order.status === 'failed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
          <XCircle className="w-3.5 h-3.5" />
          Ошибка оплаты
        </span>
      );
    }
    if (order.status === 'refunded') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-slate-600">
          <RotateCcw className="w-3.5 h-3.5" />
          Возврат
        </span>
      );
    }
    return (
      <span className="text-xs font-medium text-amber-700">
        Ожидает webhook
      </span>
    );
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Платёжная система Stripe и проверка Webhooks
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Режим: {snapshot.capabilities.stripeMode === 'live-api' ? 'Live Stripe API' : 'HMAC-SHA256 Sandbox'} · Проверка подписи выполняется по сырому буферу тела запроса (raw body)
          </p>
        </div>
        <button
          type="button"
          onClick={onGoToStorefront}
          className="px-4 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 transition-colors whitespace-nowrap"
        >
          Создать новый заказ на витрине
        </button>
      </div>

      {feedback && (
        <div className="p-4 rounded-xl border border-slate-200 bg-white text-sm text-slate-800">
          {feedback}
        </div>
      )}

      {/* Orders Table */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Заказы и PaymentIntents ({snapshot.orders.length})
          </h2>
          <span className="text-xs text-slate-500">
            Отправка webhook меняет статус заказа и ставит задачи в очередь
          </span>
        </div>

        {snapshot.orders.length === 0 ? (
          <div className="px-6 py-12 text-center space-y-3">
            <p className="text-sm font-medium text-slate-800">
              Заказов пока нет
            </p>
            <p className="text-xs text-slate-500 max-w-md mx-auto">
              Добавьте любой товар в корзину на витрине и создайте PaymentIntent, чтобы протестировать валидные и поддельные webhook-события.
            </p>
            <button
              type="button"
              onClick={onGoToStorefront}
              className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 transition-colors"
            >
              Перейти в каталог
            </button>
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Заказ</th>
                  <th className="py-3 px-4">PaymentIntent</th>
                  <th className="py-3 px-4">Покупатель</th>
                  <th className="py-3 px-4 text-right">Сумма</th>
                  <th className="py-3 px-4">Статус</th>
                  <th className="py-3 px-4 text-right">Действия Webhook</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-sm">
                {snapshot.orders.map((order) => (
                  <tr key={order.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4 font-mono text-xs font-medium text-slate-900">
                      {order.id}
                    </td>
                    <td className="py-3 px-4 font-mono text-xs text-slate-600">
                      {order.paymentIntentId}
                    </td>
                    <td className="py-3 px-4 text-xs text-slate-700">
                      <div>{order.customerName}</div>
                      <div className="text-slate-400">{order.customerEmail}</div>
                    </td>
                    <td className="py-3 px-4 text-right font-mono text-xs font-medium text-slate-900 tabular-nums">
                      {formatMoney(order.displayAmount, order.currency)}
                    </td>
                    <td className="py-3 px-4">
                      <div className="space-y-1">
                        {renderOrderStatus(order)}
                        {order.invoiceObjectId && (
                          <div>
                            <a
                              href={`/api/storage/objects/${order.invoiceObjectId}/download`}
                              className="inline-flex items-center gap-1 text-[11px] font-medium text-blue-700 hover:underline"
                            >
                              <Download className="w-3 h-3" />
                              Счёт (S3)
                            </a>
                          </div>
                        )}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex flex-wrap justify-end gap-1.5">
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            dispatchWebhook({
                              orderId: order.id,
                              eventType: 'payment_intent.succeeded',
                              actionKey: `${order.id}-ok`,
                            })
                          }
                          className="px-2.5 py-1 rounded border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          Оплачен
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            dispatchWebhook({
                              orderId: order.id,
                              eventType: 'payment_intent.payment_failed',
                              actionKey: `${order.id}-fail`,
                            })
                          }
                          className="px-2.5 py-1 rounded border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          Отказ
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            dispatchWebhook({
                              orderId: order.id,
                              eventType: 'charge.refunded',
                              actionKey: `${order.id}-ref`,
                            })
                          }
                          className="px-2.5 py-1 rounded border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-100 disabled:opacity-50 whitespace-nowrap"
                        >
                          Возврат
                        </button>
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            dispatchWebhook({
                              orderId: order.id,
                              eventType: 'payment_intent.succeeded',
                              tamperSignature: true,
                              actionKey: `${order.id}-tamper`,
                            })
                          }
                          className="px-2.5 py-1 rounded border border-red-200 bg-red-50/50 text-xs font-medium text-red-700 hover:bg-red-50 disabled:opacity-50 whitespace-nowrap"
                        >
                          Подмена подписи
                        </button>
                      </div>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </section>

      {/* Webhook Delivery Log */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Журнал входящих Stripe Webhooks ({snapshot.webhookEvents.length})
          </h2>
          <span className="text-xs font-mono text-slate-500">
            POST /api/webhooks/stripe
          </span>
        </div>

        {snapshot.webhookEvents.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            Входящие webhook-события появятся здесь после первого тестового платежа.
          </div>
        ) : (
          <div className="divide-y divide-slate-100">
            {snapshot.webhookEvents.map((ev: WebhookEventLog) => {
              const isExpanded = expandedEventId === ev.id;
              return (
                <div key={ev.id} className="px-6 py-4 space-y-3">
                  <div className="flex flex-wrap items-center justify-between gap-3">
                    <div className="flex flex-wrap items-center gap-3 text-xs">
                      <span
                        className={`font-mono font-semibold ${
                          ev.httpStatus === 200
                            ? 'text-emerald-700'
                            : 'text-red-700'
                        }`}
                      >
                        HTTP {ev.httpStatus}
                      </span>
                      <span className="font-mono text-slate-900 font-medium">
                        {ev.type}
                      </span>
                      <span className="text-slate-400">·</span>
                      <span className="font-mono text-slate-500">
                        {ev.eventId}
                      </span>
                      <span className="text-slate-400">·</span>
                      {ev.signatureValid ? (
                        <span className="text-emerald-700 font-medium">
                          HMAC-SHA256 подтверждена
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1 text-red-700 font-medium">
                          <ShieldAlert className="w-3.5 h-3.5" />
                          Неверная подпись
                        </span>
                      )}
                      {ev.idempotentDuplicate && (
                        <>
                          <span className="text-slate-400">·</span>
                          <span className="text-amber-700 font-medium">
                            Дубликат (Idempotency)
                          </span>
                        </>
                      )}
                    </div>

                    <div className="flex items-center gap-2">
                      <span className="font-mono text-xs text-slate-500 tabular-nums">
                        {ev.processingMs} мс · {formatTime(ev.receivedAt)}
                      </span>
                      {ev.orderId && ev.signatureValid && (
                        <button
                          type="button"
                          disabled={busyKey !== null}
                          onClick={() =>
                            dispatchWebhook({
                              orderId: ev.orderId!,
                              eventType: ev.type as
                                | 'payment_intent.succeeded'
                                | 'payment_intent.payment_failed'
                                | 'charge.refunded',
                              replayEventId: ev.eventId,
                              actionKey: `replay-${ev.id}`,
                            })
                          }
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-50 whitespace-nowrap"
                          title="Повторить событие с тем же event_id для проверки идемпотентности"
                        >
                          <RefreshCw className="w-3 h-3" />
                          Повтор (Idempotency)
                        </button>
                      )}
                      <button
                        type="button"
                        onClick={() =>
                          setExpandedEventId(isExpanded ? null : ev.id)
                        }
                        className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
                        aria-label="Показать тело запроса"
                      >
                        {isExpanded ? (
                          <ChevronUp className="w-4 h-4" />
                        ) : (
                          <ChevronDown className="w-4 h-4" />
                        )}
                      </button>
                    </div>
                  </div>

                  <p className="text-xs text-slate-600">{ev.payloadSummary}</p>

                  {isExpanded && (
                    <div className="bg-slate-950 text-slate-100 rounded-lg p-4 text-xs font-mono space-y-2 overflow-x-auto">
                      <div className="flex items-center justify-between text-slate-400 border-b border-slate-800 pb-2">
                        <span className="truncate">
                          Stripe-Signature: {ev.signatureHeader}
                        </span>
                        <button
                          type="button"
                          onClick={() =>
                            void navigator.clipboard.writeText(ev.rawPayload)
                          }
                          className="inline-flex items-center gap-1 text-slate-300 hover:text-white shrink-0 ml-2"
                        >
                          <Copy className="w-3 h-3" />
                          Копировать JSON
                        </button>
                      </div>
                      <pre className="whitespace-pre-wrap break-all leading-relaxed">
                        {ev.rawPayload}
                      </pre>
                    </div>
                  )}
                </div>
              );
            })}
          </div>
        )}
      </section>

      {/* Outbound Partner Webhook Sink */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex flex-wrap items-center justify-between gap-3">
          <div>
            <h2 className="text-base font-semibold text-slate-900">
              Исходящие Webhooks партнёру ({snapshot.partnerDeliveries.length})
            </h2>
            <p className="text-xs text-slate-500 mt-0.5">
              Реальная доставка через POST /api/partner-sink с подписью X-NordicCraft-Signature
            </p>
          </div>
          <button
            type="button"
            onClick={() => void fetch('/api/partner-sink/toggle', { method: 'POST' })}
            className={`px-3 py-1.5 rounded-lg border text-xs font-medium transition-colors whitespace-nowrap ${
              snapshot.partnerHealthy
                ? 'border-emerald-200 bg-emerald-50/60 text-emerald-800 hover:bg-emerald-50'
                : 'border-red-200 bg-red-50/60 text-red-800 hover:bg-red-50'
            }`}
          >
            Приёмник партнёра: {snapshot.partnerHealthy ? '200 OK (Включён)' : '503 Сбой (Выкл.)'}
          </button>
        </div>

        {snapshot.partnerDeliveries.length === 0 ? (
          <div className="px-6 py-8 text-center text-xs text-slate-500">
            Исходящих доставок пока нет. Выполните возврат заказа или запустите задачу webhook.merchant_notify.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-2.5 px-4">Событие</th>
                  <th className="py-2.5 px-4">Задача</th>
                  <th className="py-2.5 px-4">Подпись</th>
                  <th className="py-2.5 px-4 text-right">HTTP</th>
                  <th className="py-2.5 px-4 text-right">Время</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {snapshot.partnerDeliveries.map((d) => (
                  <tr key={d.id}>
                    <td className="py-2.5 px-4 font-mono text-slate-900">
                      {d.event} · {d.payloadSummary}
                    </td>
                    <td className="py-2.5 px-4 font-mono text-slate-500">
                      {d.jobId}
                    </td>
                    <td className="py-2.5 px-4 text-emerald-700 font-medium">
                      {d.signatureValid ? 'HMAC подтверждена' : 'Ошибка'}
                    </td>
                    <td
                      className={`py-2.5 px-4 text-right font-mono font-semibold ${
                        d.httpStatus === 200 ? 'text-emerald-700' : 'text-red-700'
                      }`}
                    >
                      {d.httpStatus}
                    </td>
                    <td className="py-2.5 px-4 text-right font-mono tabular-nums text-slate-500">
                      {d.latencyMs} мс · {formatTime(d.deliveredAt)}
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
