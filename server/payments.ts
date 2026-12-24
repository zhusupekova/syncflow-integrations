import crypto from 'node:crypto';
import type { Order, WebhookEventLog } from '../shared/types.ts';
import { cacheStore } from './cache.ts';
import { jobQueue } from './queue.ts';
import { appStore } from './store.ts';

// Ephemeral HMAC secret per runtime boot if STRIPE_WEBHOOK_SECRET is not set in env
const EPHEMERAL_WEBHOOK_SECRET = crypto.randomBytes(32).toString('hex');

export function getStripeMode(): 'live-api' | 'hmac-sandbox' {
  return process.env.STRIPE_SECRET_KEY ? 'live-api' : 'hmac-sandbox';
}

function getWebhookSecret(): string {
  return process.env.STRIPE_WEBHOOK_SECRET || EPHEMERAL_WEBHOOK_SECRET;
}

export async function createStripePaymentIntent(
  order: Order,
): Promise<{ paymentIntentId: string; mode: 'live-api' | 'hmac-sandbox' }> {
  const secretKey = process.env.STRIPE_SECRET_KEY;
  if (secretKey) {
    try {
      const body = new URLSearchParams({
        amount: String(Math.round(order.amountUsd * 100)),
        currency: 'usd',
        'metadata[orderId]': order.id,
        'automatic_payment_methods[enabled]': 'true',
      });
      const resp = await fetch('https://api.stripe.com/v1/payment_intents', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${secretKey}`,
          'Content-Type': 'application/x-www-form-urlencoded',
        },
        body: body.toString(),
      });
      if (resp.ok) {
        const data = (await resp.json()) as { id?: string };
        if (data.id) {
          return { paymentIntentId: data.id, mode: 'live-api' };
        }
      }
    } catch {
      // Fall through to sandbox PaymentIntent ID if live Stripe call is unreachable
    }
  }

  return {
    paymentIntentId: `pi_${crypto.randomBytes(12).toString('hex')}`,
    mode: 'hmac-sandbox',
  };
}

export function buildSignedStripeWebhook(options: {
  eventId?: string;
  eventType:
    | 'payment_intent.succeeded'
    | 'payment_intent.payment_failed'
    | 'charge.refunded';
  order: Order;
  tamperSignature?: boolean;
}): { rawBody: string; signatureHeader: string; eventId: string } {
  const eventId =
    options.eventId || `evt_${crypto.randomBytes(10).toString('hex')}`;
  const created = Math.floor(Date.now() / 1000);

  const payload = {
    id: eventId,
    object: 'event',
    api_version: '2025-02-24.acacia',
    created,
    type: options.eventType,
    data: {
      object: {
        id: options.order.paymentIntentId,
        object: 'payment_intent',
        amount: Math.round(options.order.displayAmount * 100),
        currency: options.order.currency.toLowerCase(),
        status:
          options.eventType === 'payment_intent.succeeded'
            ? 'succeeded'
            : options.eventType === 'charge.refunded'
              ? 'refunded'
              : 'requires_payment_method',
        metadata: {
          orderId: options.order.id,
          customerEmail: options.order.customerEmail,
        },
      },
    },
  };

  const rawBody = JSON.stringify(payload);
  const signedPayload = `${created}.${rawBody}`;
  let signature = crypto
    .createHmac('sha256', getWebhookSecret())
    .update(signedPayload, 'utf8')
    .digest('hex');

  if (options.tamperSignature) {
    // Flip first hex digit to simulate an invalid / tampered signature
    const replacement = signature[0] === '0' ? '1' : '0';
    signature = `${replacement}${signature.slice(1)}`;
  }

  return {
    eventId,
    rawBody,
    signatureHeader: `t=${created},v1=${signature}`,
  };
}

export function verifyAndProcessStripeWebhook(body: Buffer, signature: string | undefined) {
  return appStore.atomicDelivery(() => processDelivery(body, signature));
}

function processDelivery(
  rawBodyBuffer: Buffer,
  signatureHeader: string | undefined,
): { httpStatus: number; body: Record<string, unknown>; log: WebhookEventLog } {
  const startedAt = Date.now();
  const rawBody = rawBodyBuffer.toString('utf8');
  const receivedAt = new Date().toISOString();

  let parsed: {
    id?: string;
    type?: string;
    data?: {
      object?: {
        id?: string;
        metadata?: { orderId?: string };
      };
    };
  } = {};

  try {
    parsed = JSON.parse(rawBody);
    if (!parsed || typeof parsed.id !== 'string' || !parsed.id.trim() ||
        typeof parsed.type !== 'string' || !parsed.type.trim()) {
      throw new Error('Missing webhook identity');
    }
  } catch {
    const badLog: WebhookEventLog = {
      id: `wh_${crypto.randomBytes(4).toString('hex')}`,
      eventId: 'invalid_json',
      type: 'unknown',
      signatureValid: false,
      idempotentDuplicate: false,
      httpStatus: 400,
      signatureHeader: signatureHeader || '(отсутствует)',
      payloadSummary: 'Некорректный JSON в теле webhook',
      rawPayload: rawBody.slice(0, 600),
      processingMs: Date.now() - startedAt,
      receivedAt,
    };
    appStore.getState().webhookEvents.unshift(badLog);
    appStore.getState().webhookEvents.splice(40);
    appStore.notify();
    return {
      httpStatus: 400,
      body: { error: 'Invalid JSON payload' },
      log: badLog,
    };
  }

  const eventId = String(parsed.id || `evt_unknown`);
  const eventType = String(parsed.type || 'unknown');
  const paymentIntentId = parsed.data?.object?.id;
  const orderId = parsed.data?.object?.metadata?.orderId;

  const sigValid = verifyStripeSignatureHeader(
    rawBody,
    signatureHeader,
    getWebhookSecret(),
  );

  if (!sigValid) {
    const failedLog: WebhookEventLog = {
      id: `wh_${crypto.randomBytes(4).toString('hex')}`,
      eventId,
      type: eventType,
      orderId,
      paymentIntentId,
      signatureValid: false,
      idempotentDuplicate: false,
      httpStatus: 400,
      signatureHeader: signatureHeader || '(отсутствует)',
      payloadSummary: 'Отклонено: подпись HMAC-SHA256 не прошла проверку',
      rawPayload: rawBody.slice(0, 800),
      processingMs: Date.now() - startedAt,
      receivedAt,
    };
    appStore.getState().webhookEvents.unshift(failedLog);
    if (appStore.getState().webhookEvents.length > 40) {
      appStore.getState().webhookEvents.length = 40;
    }
    appStore.notify();
    return {
      httpStatus: 400,
      body: { error: 'Invalid Stripe-Signature header' },
      log: failedLog,
    };
  }

  const state = appStore.getState();
  if (appStore.hasEvent(eventId)) {
    const dupLog: WebhookEventLog = {
      id: `wh_${crypto.randomBytes(4).toString('hex')}`,
      eventId,
      type: eventType,
      orderId,
      paymentIntentId,
      signatureValid: true,
      idempotentDuplicate: true,
      httpStatus: 200,
      signatureHeader: signatureHeader || '',
      payloadSummary: `Повторная доставка ${eventId} проигнорирована (идемпотентность)`,
      rawPayload: rawBody.slice(0, 800),
      processingMs: Date.now() - startedAt,
      receivedAt,
    };
    state.webhookEvents.unshift(dupLog);
    if (state.webhookEvents.length > 40) {
      state.webhookEvents.length = 40;
    }
    appStore.notify();
    return {
      httpStatus: 200,
      body: { received: true, duplicate: true, eventId },
      log: dupLog,
    };
  }

  // Bind both references when present. A rejected delivery must remain retryable.
  const order = state.orders.find(o =>
    Boolean(paymentIntentId) && o.paymentIntentId === paymentIntentId &&
    (!orderId || o.id === orderId)
  );
  const prematureRefund = eventType === 'charge.refunded' &&
    order?.status !== 'paid' && order?.status !== 'refunded';
  if (!order || prematureRefund) {
    const payloadSummary = !order ? 'Order reference mismatch' : 'Payment not yet confirmed';
    const log: WebhookEventLog = {
      id: 'wh_' + crypto.randomUUID(), eventId, type: eventType, orderId, paymentIntentId,
      signatureValid: true, idempotentDuplicate: false, httpStatus: 409,
      signatureHeader: signatureHeader || '', payloadSummary, rawPayload: rawBody.slice(0, 800),
      processingMs: Date.now() - startedAt, receivedAt,
    };
    state.webhookEvents.unshift(log);
    state.webhookEvents.splice(40);
    appStore.notify();
    return { httpStatus: 409, body: { error: payloadSummary }, log };
  }

  let payloadSummary = 'Состояние заказа не изменилось';
  const payable = order.status === 'requires_payment' || order.status === 'failed';
  if (eventType === 'payment_intent.succeeded' && payable) {
    order.status = 'paid';
    order.updatedAt = receivedAt;
    // Decrement stock on confirmed payment
    for (const item of order.items) {
      const prod = state.products.find((p) => p.id === item.productId);
      if (prod) {
        prod.stock = Math.max(0, prod.stock - item.quantity);
      }
    }
    cacheStore.del('catalog:products:v1');
    cacheStore.delByPrefix('analytics:');

    jobQueue.enqueue({
      type: 'email.order_confirmation',
      payload: {
        orderId: order.id,
        email: order.customerEmail,
        amount: order.displayAmount,
        currency: order.currency,
      },
    });
    jobQueue.enqueue({
      type: 'invoice.pdf_generate',
      payload: {
        orderId: order.id,
      },
    });
    jobQueue.enqueue({
      type: 'analytics.daily_rollup',
      payload: {
        trigger: eventId,
      },
    });
    payloadSummary = `Заказ ${order.id} переведён в статус «Оплачен», поставлены 3 фоновые задачи`;
  } else if (eventType === 'payment_intent.payment_failed' && payable) {
    order.status = 'failed';
    order.updatedAt = receivedAt;
    payloadSummary = `Оплата заказа ${order.id} отклонена шлюзом`;
  } else if (eventType === 'charge.refunded' && order.status === 'paid') {
    order.status = 'refunded';
    order.updatedAt = receivedAt;
    cacheStore.delByPrefix('analytics:');
    jobQueue.enqueue({
      type: 'webhook.merchant_notify',
      payload: { orderId: order.id, event: 'refunded' },
    });
    payloadSummary = `Возврат по заказу ${order.id} проведён, партнёр уведомлён`;
  }
  state.processedWebhookIds.push(eventId);
  if (state.processedWebhookIds.length > 200) state.processedWebhookIds.shift();

  const okLog: WebhookEventLog = {
    id: `wh_${crypto.randomBytes(4).toString('hex')}`,
    eventId,
    type: eventType,
    orderId: order?.id ?? orderId,
    paymentIntentId: order?.paymentIntentId ?? paymentIntentId,
    signatureValid: true,
    idempotentDuplicate: false,
    httpStatus: 200,
    signatureHeader: signatureHeader || '',
    payloadSummary,
    rawPayload: rawBody.slice(0, 800),
    processingMs: Date.now() - startedAt,
    receivedAt,
  };

  state.webhookEvents.unshift(okLog);
  if (state.webhookEvents.length > 40) {
    state.webhookEvents.length = 40;
  }
  appStore.notify();

  return {
    httpStatus: 200,
    body: { received: true, duplicate: false, eventId, status: order?.status },
    log: okLog,
  };
}

function verifyStripeSignatureHeader(
  rawBody: string,
  header: string | undefined,
  secret: string,
): boolean {
  if (!header) return false;
  const parts = header.split(',').reduce<Record<string, string>>((acc, part) => {
    const [k, v] = part.split('=');
    if (k && v) acc[k.trim()] = v.trim();
    return acc;
  }, {});

  const timestampStr = parts.t;
  const signatureHex = parts.v1;
  if (!timestampStr || !signatureHex) return false;

  const timestamp = Number(timestampStr);
  if (!Number.isFinite(timestamp)) return false;

  // Replay window: 5 minutes
  const nowSec = Math.floor(Date.now() / 1000);
  if (Math.abs(nowSec - timestamp) > 300) return false;

  const expectedHex = crypto
    .createHmac('sha256', secret)
    .update(`${timestampStr}.${rawBody}`, 'utf8')
    .digest('hex');

  const sigBuf = Buffer.from(signatureHex, 'hex');
  const expectedBuf = Buffer.from(expectedHex, 'hex');
  if (sigBuf.length === 0 || sigBuf.length !== expectedBuf.length) {
    return false;
  }

  return crypto.timingSafeEqual(sigBuf, expectedBuf);
}
