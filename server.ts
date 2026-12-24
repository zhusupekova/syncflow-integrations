import 'dotenv/config';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import express from 'express';
import type {
  AnalyticsSummary,
  CurrencyCode,
  Order,
  SystemSnapshot,
} from './shared/types.ts';
import { cacheStore } from './server/cache.ts';
import { fetchExchangeRates, fetchHubWeather } from './server/externalApi.ts';
import {
  buildSignedStripeWebhook,
  createStripePaymentIntent,
  getStripeMode,
  verifyAndProcessStripeWebhook,
} from './server/payments.ts';
import { jobQueue, verifyPartnerHmacSignature } from './server/queue.ts';
import { createRateLimiter } from './server/rateLimit.ts';
import { objectStorage } from './server/storage.ts';
import { appStore } from './server/store.ts';

const PORT = Number(process.env.PORT) || 3000;
const VALID_CURRENCIES = new Set<CurrencyCode>([
  'USD',
  'EUR',
  'GBP',
  'CHF',
  'JPY',
  'CAD',
]);

async function startServer() {
  const app = express();
  app.disable('x-powered-by');

  // 1. Raw body routes MUST be registered before express.json()
  app.post(
    '/api/webhooks/stripe',
    express.raw({ type: 'application/json', limit: '1mb' }),
    (req, res) => {
      const sigHeader = req.header('stripe-signature');
      const rawBuffer = Buffer.isBuffer(req.body)
        ? req.body
        : Buffer.from(
            typeof req.body === 'string' ? req.body : JSON.stringify(req.body ?? {}),
            'utf8',
          );
      const result = verifyAndProcessStripeWebhook(rawBuffer, sigHeader);
      res.status(result.httpStatus).json(result.body);
    },
  );

  app.put(
    '/api/storage/upload/:token',
    express.raw({ type: '*/*', limit: '6mb' }),
    (req, res) => {
      try {
        const token = req.params.token;
        const rawBytes = Buffer.isBuffer(req.body)
          ? req.body
          : Buffer.from(req.body ?? '');
        const stored = objectStorage.completeUpload(token, rawBytes);
        res.status(200).json({ object: stored });
      } catch (err) {
        const message =
          err instanceof Error ? err.message : 'Ошибка загрузки файла';
        res.status(400).json({ error: message });
      }
    },
  );

  // Outbound partner webhook receiver sink (raw body HMAC verification)
  app.post(
    '/api/partner-sink',
    express.raw({ type: 'application/json', limit: '256kb' }),
    (req, res) => {
      const started = Date.now();
      const rawStr = Buffer.isBuffer(req.body)
        ? req.body.toString('utf8')
        : JSON.stringify(req.body ?? {});
      const sig = req.header('x-nordiccraft-signature');
      const sigValid = verifyPartnerHmacSignature(rawStr, sig);
      const state = appStore.getState();

      let parsed: { jobId?: string; event?: string; partner?: string } = {};
      try {
        parsed = JSON.parse(rawStr);
      } catch {
        // ignore
      }

      const httpStatus = !sigValid ? 401 : state.partnerHealthy ? 200 : 503;
      state.partnerDeliveries.unshift({
        id: `pd_${crypto.randomBytes(4).toString('hex')}`,
        jobId: String(parsed.jobId || 'unknown'),
        event: String(parsed.event || 'order.updated'),
        httpStatus,
        signatureValid: sigValid,
        latencyMs: Math.max(1, Date.now() - started),
        payloadSummary: `Партнёр: ${parsed.partner || 'NordicLogistics'}`,
        deliveredAt: new Date().toISOString(),
      });
      if (state.partnerDeliveries.length > 30) {
        state.partnerDeliveries.length = 30;
      }
      appStore.notify();

      res.status(httpStatus).json({
        accepted: httpStatus === 200,
        signatureValid: sigValid,
      });
    },
  );

  // Standard JSON parser for all remaining API endpoints
  app.use('/api', express.json({ limit: '1mb' }));

  app.get('/api/metrics', (_req, res) => {
    const { jobs, webhookEvents } = appStore.getState();
    const count = (status: string) => jobs.filter(job => job.status === status).length;
    res.json({
      queued: count('queued'), running: count('processing'), retrying: count('retry_wait'),
      deadLetters: count('dead_letter'), recentWebhookErrors: webhookEvents.filter(e => e.httpStatus >= 400).length,
      windowSize: webhookEvents.length,
    });
  });

  app.get('/api/health', (_req, res) => {
    res.json({ ok: true, uptimeSec: Math.round(process.uptime()) });
  });

  app.get('/api/products', (_req, res) => {
    const cacheKey = 'catalog:products:v1';
    const cached = cacheStore.get<typeof state.products>(cacheKey);
    const state = appStore.getState();

    if (cached.hit && cached.value) {
      res.setHeader('X-Cache', 'HIT');
      res.setHeader('X-Cache-TTL', String(cached.ttlRemainingSec ?? 0));
      res.json({
        products: cached.value,
        cacheStatus: 'HIT',
        ttlRemainingSec: cached.ttlRemainingSec,
      });
      return;
    }

    cacheStore.set(cacheKey, state.products, 45, 'catalog');
    res.setHeader('X-Cache', 'MISS');
    res.setHeader('X-Cache-TTL', '45');
    res.json({
      products: state.products,
      cacheStatus: 'MISS',
      ttlRemainingSec: 45,
    });
  });

  app.post('/api/products/:id/restock', (req, res) => {
    const state = appStore.getState();
    const product = state.products.find((p) => p.id === req.params.id);
    if (!product) {
      res.status(404).json({ error: 'Товар не найден' });
      return;
    }
    product.stock += 10;
    cacheStore.del('catalog:products:v1');
    appStore.notify();
    res.json({ product, cacheInvalidated: 'catalog:products:v1' });
  });

  app.get('/api/snapshot', (_req, res) => {
    const state = appStore.getState();
    // Ensure catalog cache is warm when snapshot loads
    const cachedCatalog = cacheStore.get('catalog:products:v1');
    if (!cachedCatalog.hit) {
      cacheStore.set('catalog:products:v1', state.products, 45, 'catalog');
    }

    const cachedAnalytics = cacheStore.get<AnalyticsSummary>(
      'analytics:rollup:latest',
    );

    const snapshot: SystemSnapshot = {
      products: state.products,
      orders: state.orders,
      webhookEvents: state.webhookEvents,
      jobs: state.jobs,
      storageObjects: state.storageObjects,
      cache: cacheStore.inspect(),
      externalApiLogs: state.externalApiLogs,
      analyticsSummary: cachedAnalytics.hit ? cachedAnalytics.value : null,
      partnerHealthy: state.partnerHealthy,
      partnerDeliveries: state.partnerDeliveries,
      scheduledTasks: jobQueue.getScheduledTasks(),
      capabilities: {
        stripeMode: getStripeMode(),
        s3Mode: objectStorage.getMode(),
        redisMode: process.env.REDIS_URL ? 'remote-redis' : 'in-memory-redis',
      },
    };
    res.json(snapshot);
  });

  // Server-Sent Events stream for real-time job, webhook, cache, and order updates
  app.get('/api/events/stream', (req, res) => {
    res.setHeader('Content-Type', 'text/event-stream');
    res.setHeader('Cache-Control', 'no-cache');
    res.setHeader('Connection', 'keep-alive');
    res.flushHeaders?.();

    const sendPing = () => {
      res.write(`event: update\ndata: ${JSON.stringify({ ts: Date.now() })}\n\n`);
    };

    const onChange = () => sendPing();
    appStore.bus.on('change', onChange);

    const heartbeat = setInterval(() => {
      res.write(': keepalive\n\n');
    }, 15000);

    req.on('close', () => {
      clearInterval(heartbeat);
      appStore.bus.off('change', onChange);
    });
  });

  // Orders + Stripe PaymentIntent creation
  app.post('/api/orders', async (req, res) => {
    try {
      const body = req.body as {
        items?: Array<{ productId?: string; quantity?: number }>;
        currency?: string;
        customerName?: string;
        customerEmail?: string;
        shippingHub?: string;
      };

      if (!Array.isArray(body.items) || body.items.length === 0) {
        res.status(400).json({ error: 'Корзина не может быть пустой' });
        return;
      }

      const currency: CurrencyCode = VALID_CURRENCIES.has(
        body.currency as CurrencyCode,
      )
        ? (body.currency as CurrencyCode)
        : 'USD';

      const customerName = String(body.customerName || '').trim().slice(0, 80);
      const customerEmail = String(body.customerEmail || '').trim().slice(0, 120);
      if (!customerName || !customerEmail.includes('@')) {
        res.status(400).json({
          error: 'Укажите имя покупателя и корректный e-mail',
        });
        return;
      }

      const state = appStore.getState();
      const resolvedItems: Order['items'] = [];
      let amountUsd = 0;

      for (const reqItem of body.items) {
        const qty = Math.floor(Number(reqItem.quantity));
        if (!Number.isFinite(qty) || qty < 1 || qty > 50) {
          res.status(400).json({ error: 'Некорректное количество товара' });
          return;
        }
        const prod = state.products.find((p) => p.id === reqItem.productId);
        if (!prod) {
          res.status(404).json({ error: 'Товар не найден в каталоге' });
          return;
        }
        if (prod.stock < qty) {
          res.status(409).json({
            error: `Недостаточно товара «${prod.name}» на складе (доступно: ${prod.stock})`,
          });
          return;
        }
        resolvedItems.push({
          productId: prod.id,
          sku: prod.sku,
          name: prod.name,
          quantity: qty,
          unitPriceUsd: prod.priceUsd,
        });
        amountUsd += prod.priceUsd * qty;
      }

      const fx = await fetchExchangeRates(false);
      const fxRate = fx.rates[currency] ?? 1;
      const displayAmount = Math.round(amountUsd * fxRate * 100) / 100;

      const now = new Date().toISOString();
      const orderId = `ORD-${crypto.randomInt(10000, 99999)}`;
      const draftOrder: Order = {
        id: orderId,
        paymentIntentId: '',
        status: 'requires_payment',
        customerName,
        customerEmail,
        shippingHub: String(body.shippingHub || 'Berlin'),
        currency,
        fxRateApplied: fxRate,
        amountUsd,
        displayAmount,
        items: resolvedItems,
        createdAt: now,
        updatedAt: now,
      };

      const intent = await createStripePaymentIntent(draftOrder);
      draftOrder.paymentIntentId = intent.paymentIntentId;

      state.orders.unshift(draftOrder);
      if (state.orders.length > 40) {
        state.orders.length = 40;
      }
      appStore.notify();

      res.status(201).json({ order: draftOrder, stripeMode: intent.mode });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Ошибка создания заказа';
      res.status(500).json({ error: message });
    }
  });

  // Dispatches a genuine signed Stripe webhook over HTTP to /api/webhooks/stripe
  app.post('/api/payments/dispatch-webhook', async (req, res) => {
    try {
      const body = req.body as {
        orderId?: string;
        eventType?:
          | 'payment_intent.succeeded'
          | 'payment_intent.payment_failed'
          | 'charge.refunded';
        tamperSignature?: boolean;
        replayEventId?: string;
      };

      const state = appStore.getState();
      const order = state.orders.find((o) => o.id === body.orderId);
      if (!order) {
        res.status(404).json({ error: 'Заказ не найден' });
        return;
      }

      const eventType = body.eventType ?? 'payment_intent.succeeded';
      const signed = buildSignedStripeWebhook({
        eventId: body.replayEventId,
        eventType,
        order,
        tamperSignature: Boolean(body.tamperSignature),
      });

      const webhookResp = await fetch(
        `http://127.0.0.1:${PORT}/api/webhooks/stripe`,
        {
          method: 'POST',
          headers: {
            'Content-Type': 'application/json',
            'Stripe-Signature': signed.signatureHeader,
          },
          body: signed.rawBody,
        },
      );

      const responseJson = await webhookResp.json();
      res.status(200).json({
        dispatchedEventId: signed.eventId,
        webhookHttpStatus: webhookResp.status,
        webhookResponse: responseJson,
      });
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Ошибка отправки webhook';
      res.status(500).json({ error: message });
    }
  });

  // S3-compatible Presigned URL generation
  app.post('/api/storage/presign', (req, res) => {
    try {
      const body = req.body as {
        filename?: string;
        contentType?: string;
        linkedType?: 'product_media' | 'invoice_doc' | 'catalog_import';
      };

      if (!body.filename || !body.contentType) {
        res
          .status(400)
          .json({ error: 'Укажите filename и contentType для presigned URL' });
        return;
      }

      const ticket = objectStorage.createPresignedUpload({
        filename: body.filename,
        contentType: body.contentType,
        linkedType: body.linkedType,
      });

      res.json(ticket);
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Ошибка генерации presigned URL';
      res.status(400).json({ error: message });
    }
  });

  app.get('/api/storage/objects/:id/download', (req, res) => {
    const found = objectStorage.readObjectBytes(req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Объект не найден' });
      return;
    }
    res.setHeader('X-Content-Type-Options', 'nosniff');
    res.setHeader('Content-Type', found.meta.contentType);
    res.setHeader(
      'Content-Disposition',
      `attachment; filename="${found.meta.filename}"`,
    );
    res.send(found.bytes);
  });

  app.get('/api/storage/objects/:id/preview', (req, res) => {
    const found = objectStorage.readObjectBytes(req.params.id);
    if (!found) {
      res.status(404).json({ error: 'Объект не найден' });
      return;
    }
    const isText =
      found.meta.contentType.startsWith('text/') ||
      found.meta.contentType === 'application/json';
    res.json({
      id: found.meta.id,
      filename: found.meta.filename,
      contentType: found.meta.contentType,
      isText,
      textPreview: isText
        ? found.bytes.subarray(0, 4096).toString('utf8')
        : null,
    });
  });

  app.delete('/api/storage/objects/:id', (req, res) => {
    const ok = objectStorage.deleteObject(req.params.id);
    if (!ok) {
      res.status(404).json({ error: 'Объект не найден' });
      return;
    }
    res.json({ deleted: true });
  });

  // Background Task Queue controls
  app.post('/api/jobs', (req, res) => {
    const body = req.body as {
      type?:
        | 'email.order_confirmation'
        | 'invoice.pdf_generate'
        | 'storage.asset_process'
        | 'analytics.daily_rollup'
        | 'webhook.merchant_notify';
      simulateFailure?: boolean;
      payload?: Record<string, unknown>;
    };

    const allowedTypes = new Set([
      'email.order_confirmation',
      'invoice.pdf_generate',
      'storage.asset_process',
      'analytics.daily_rollup',
      'webhook.merchant_notify',
    ]);
    if (!body.type || !allowedTypes.has(body.type)) {
      res.status(400).json({ error: 'Неизвестный тип фоновой задачи' });
      return;
    }

    const job = jobQueue.enqueue({
      type: body.type,
      payload: body.payload ?? { initiatedBy: 'operator-console' },
      simulateFailure: Boolean(body.simulateFailure),
    });

    res.status(201).json({ job });
  });

  app.post('/api/jobs/batch', (_req, res) => {
    const created = [
      jobQueue.enqueue({
        type: 'analytics.daily_rollup',
        payload: { batch: true },
      }),
      jobQueue.enqueue({
        type: 'email.order_confirmation',
        payload: { orderId: 'BATCH-01', email: 'ops@example.com' },
      }),
      jobQueue.enqueue({
        type: 'webhook.merchant_notify',
        payload: { batch: true, partner: 'NordicLogistics' },
        simulateFailure: true,
      }),
      jobQueue.enqueue({
        type: 'webhook.merchant_notify',
        payload: { batch: true, partner: 'EuroPost' },
      }),
      jobQueue.enqueue({
        type: 'analytics.daily_rollup',
        payload: { batch: true, final: true },
      }),
    ];
    res.status(201).json({ count: created.length, jobs: created });
  });

  app.post('/api/jobs/:id/retry', (req, res) => {
    const retried = jobQueue.retryDeadLetter(req.params.id);
    if (!retried) {
      res.status(404).json({ error: 'Задача в Dead-Letter очереди не найдена' });
      return;
    }
    res.json({ job: retried });
  });

  app.delete('/api/jobs/completed', (_req, res) => {
    const removed = jobQueue.clearCompleted();
    res.json({ removed });
  });

  app.post('/api/partner-sink/toggle', (_req, res) => {
    const state = appStore.getState();
    state.partnerHealthy = !state.partnerHealthy;
    appStore.notify();
    res.json({ partnerHealthy: state.partnerHealthy });
  });

  app.post('/api/scheduler/:id/run', async (req, res) => {
    const updated = await jobQueue.triggerScheduledTask(req.params.id);
    if (!updated) {
      res.status(404).json({ error: 'Задача планировщика не найдена' });
      return;
    }
    res.json({ task: updated });
  });

  const externalRateLimiter = createRateLimiter({
    windowMs: 30_000,
    maxRequests: 25,
    name: 'external-api',
  });

  // External REST APIs with Rate Limiting & Redis caching
  app.get('/api/external/fx-rates', externalRateLimiter, async (req, res) => {
    const bypass = req.query.bypass === '1' || req.query.bypass === 'true';
    const data = await fetchExchangeRates(bypass);
    res.setHeader('X-Cache', data.cacheStatus);
    res.json(data);
  });

  app.get('/api/external/weather', externalRateLimiter, async (req, res) => {
    const city = String(req.query.city || 'Berlin');
    const bypass = req.query.bypass === '1' || req.query.bypass === 'true';
    const data = await fetchHubWeather(city, bypass);
    res.setHeader('X-Cache', data.cacheStatus);
    res.json(data);
  });

  // Redis Cache inspection & invalidation
  app.delete('/api/cache/key', (req, res) => {
    const key = String(req.query.key || '');
    if (!key) {
      res.status(400).json({ error: 'Укажите ключ кэша' });
      return;
    }
    const deleted = cacheStore.del(key);
    appStore.notify();
    res.json({ deleted, key });
  });

  app.post('/api/cache/flush', (_req, res) => {
    const cleared = cacheStore.flush();
    appStore.notify();
    res.json({ cleared });
  });

  // Mount Vite middleware in dev, or serve static dist in production
  const isProd = process.env.NODE_ENV === 'production';
  if (!isProd) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: {
        middlewareMode: true,
        hmr: process.env.DISABLE_HMR !== 'true',
      },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.resolve(process.cwd(), 'dist');
    if (fs.existsSync(distDir)) {
      app.use(express.static(distDir));
      app.get('*', (_req, res) => {
        res.sendFile(path.resolve(distDir, 'index.html'));
      });
    }
  }

  jobQueue.start();

  app.listen(PORT, process.env.BIND_HOST || '127.0.0.1', () => {
    console.log(`NordicCraft full-stack server running on http://127.0.0.1:${PORT}`);
  });
}

void startServer();
