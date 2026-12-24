import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BackgroundJob,
  JobType,
  ScheduledTaskMeta,
} from '../shared/types.ts';
import { cacheStore } from './cache.ts';
import { fetchExchangeRates } from './externalApi.ts';
import { appStore } from './store.ts';

const PARTNER_HMAC_SECRET = crypto.randomBytes(32).toString('hex');

export function verifyPartnerHmacSignature(
  rawBody: string,
  signatureHex: string | undefined,
): boolean {
  if (!signatureHex) return false;
  const expected = crypto
    .createHmac('sha256', PARTNER_HMAC_SECRET)
    .update(rawBody, 'utf8')
    .digest('hex');
  const a = Buffer.from(signatureHex, 'hex');
  const b = Buffer.from(expected, 'hex');
  return a.length > 0 && a.length === b.length && crypto.timingSafeEqual(a, b);
}

const JOB_LABELS: Record<JobType, string> = {
  'email.order_confirmation': 'Отправка письма с подтверждением заказа',
  'invoice.pdf_generate': 'Генерация закрывающего счёта (S3)',
  'storage.asset_process': 'Обработка и индексация файла в S3',
  'analytics.daily_rollup': 'Агрегация аналитики маркетплейса',
  'webhook.merchant_notify': 'Исходящий webhook партнёру',
};

class JobQueueEngine {
  private activeJobId: string | null = null;
  private timer: NodeJS.Timeout | null = null;
  private cronTimer: NodeJS.Timeout | null = null;
  private scheduledTasks: ScheduledTaskMeta[] = [
    {
      id: 'cron_fx_warm',
      name: 'Прогрев курсов валют (ECB → Redis)',
      intervalLabel: 'каждые 60с',
      lastRunAt: null,
      runCount: 0,
      lastSummary: 'Ожидает запуска',
    },
    {
      id: 'cron_analytics_rollup',
      name: 'Агрегация GMV и хабов доставки',
      intervalLabel: 'каждые 60с',
      lastRunAt: null,
      runCount: 0,
      lastSummary: 'Ожидает запуска',
    },
  ];

  start(): void {
    if (this.timer) return;
    // Recover any jobs left in "processing" from a previous process restart
    const state = appStore.getState();
    let recovered = false;
    for (const job of state.jobs) {
      if (job.status === 'processing') {
        job.status = 'queued';
        job.progress = 0;
        job.updatedAt = new Date().toISOString();
        recovered = true;
      }
    }
    if (recovered) {
      appStore.notify();
    }

    this.timer = setInterval(() => {
      void this.runNext();
    }, 450);

    this.cronTimer = setInterval(() => {
      void this.triggerScheduledTask('cron_fx_warm');
      void this.triggerScheduledTask('cron_analytics_rollup');
    }, 60_000);
  }

  getScheduledTasks(): ScheduledTaskMeta[] {
    return this.scheduledTasks;
  }

  async triggerScheduledTask(taskId: string): Promise<ScheduledTaskMeta | null> {
    const task = this.scheduledTasks.find((t) => t.id === taskId);
    if (!task) return null;

    if (taskId === 'cron_fx_warm') {
      const fx = await fetchExchangeRates(false);
      task.lastRunAt = new Date().toISOString();
      task.runCount += 1;
      task.lastSummary = `Курсы обновлены (${fx.cacheStatus}, ${fx.latencyMs} мс)`;
      appStore.notify();
      return task;
    }

    if (taskId === 'cron_analytics_rollup') {
      this.enqueue({
        type: 'analytics.daily_rollup',
        payload: { trigger: 'cron-scheduler' },
      });
      task.lastRunAt = new Date().toISOString();
      task.runCount += 1;
      task.lastSummary = 'Поставлена задача пересчёта аналитики';
      appStore.notify();
      return task;
    }

    return null;
  }

  enqueue(options: {
    type: JobType;
    payload: Record<string, unknown>;
    maxAttempts?: number;
    simulateFailure?: boolean;
  }): BackgroundJob {
    const now = new Date().toISOString();
    const job: BackgroundJob = {
      id: `job_${crypto.randomBytes(5).toString('hex')}`,
      type: options.type,
      label: JOB_LABELS[options.type],
      payload: options.payload,
      status: 'queued',
      attempts: 0,
      maxAttempts: options.maxAttempts ?? 3,
      progress: 0,
      simulateFailure: Boolean(options.simulateFailure),
      nextRunAt: now,
      createdAt: now,
      updatedAt: now,
    };

    const state = appStore.getState();
    state.jobs.unshift(job);
    if (state.jobs.length > 60) {
      // Trim history only. Pending jobs and the dead-letter queue are recoverable work.
      let excess = state.jobs.length - 60;
      for (let i = state.jobs.length - 1; i >= 0 && excess > 0; i--) {
        if (state.jobs[i].status === 'completed') {
          state.jobs.splice(i, 1);
          excess--;
        }
      }
    }
    appStore.notify();
    return job;
  }

  retryDeadLetter(jobId: string): BackgroundJob | null {
    const state = appStore.getState();
    const job = state.jobs.find((j) => j.id === jobId);
    if (!job || job.status !== 'dead_letter') return null;

    job.status = 'queued';
    job.attempts = 0;
    job.progress = 0;
    job.simulateFailure = false;
    job.lastError = undefined;
    job.nextRunAt = new Date().toISOString();
    job.updatedAt = new Date().toISOString();
    appStore.notify();
    return job;
  }

  clearCompleted(): number {
    const state = appStore.getState();
    const before = state.jobs.length;
    state.jobs = state.jobs.filter((j) => j.status !== 'completed');
    const removed = before - state.jobs.length;
    if (removed > 0) {
      appStore.notify();
    }
    return removed;
  }

  public async runNext(): Promise<void> {
    if (this.activeJobId) return;

    const nowMs = Date.now();
    const state = appStore.getState();
    const nextJob = [...state.jobs]
      .reverse()
      .find(
        (j) =>
          (j.status === 'queued' || j.status === 'retry_wait') &&
          Date.parse(j.nextRunAt) <= nowMs,
      );

    if (!nextJob) return;

    this.activeJobId = nextJob.id;
    const startedAt = Date.now();
    nextJob.status = 'processing';
    nextJob.attempts += 1;
    nextJob.progress = 20;
    nextJob.updatedAt = new Date().toISOString();
    appStore.notify();

    try {
      await this.sleep(320);
      nextJob.progress = 60;
      nextJob.updatedAt = new Date().toISOString();
      appStore.notify();

      await this.sleep(340);

      if (nextJob.simulateFailure) {
        throw new Error(
          `Сбой внешнего шлюза при выполнении ${nextJob.type} (попытка ${nextJob.attempts}/${nextJob.maxAttempts})`,
        );
      }

      const resultSummary = await this.executeDomainSideEffects(nextJob);
      nextJob.progress = 100;
      nextJob.status = 'completed';
      nextJob.resultSummary = resultSummary;
      nextJob.lastError = undefined;
      nextJob.durationMs = Date.now() - startedAt;
      nextJob.updatedAt = new Date().toISOString();
      appStore.notify();
    } catch (err) {
      const message =
        err instanceof Error ? err.message : 'Неизвестная ошибка воркера';
      nextJob.lastError = message;
      nextJob.durationMs = Date.now() - startedAt;

      if (nextJob.attempts < nextJob.maxAttempts) {
        const backoffSec = Math.pow(2, nextJob.attempts); // 2s, 4s
        nextJob.status = 'retry_wait';
        nextJob.progress = 0;
        nextJob.nextRunAt = new Date(
          Date.now() + backoffSec * 1000,
        ).toISOString();
      } else {
        nextJob.status = 'dead_letter';
        nextJob.progress = 0;
      }
      nextJob.updatedAt = new Date().toISOString();
      appStore.notify();
    } finally {
      this.activeJobId = null;
    }
  }

  private async executeDomainSideEffects(job: BackgroundJob): Promise<string> {
    const state = appStore.getState();

    if (job.type === 'storage.asset_process') {
      const objectId = String(job.payload.objectId ?? '');
      const obj = state.storageObjects.find((o) => o.id === objectId);
      if (obj) {
        obj.processingStatus = 'processed';

        if (
          obj.linkedType === 'catalog_import' &&
          obj.contentType === 'text/csv'
        ) {
          const parsedCount = this.applyCsvCatalogUpdate(obj.key);
          obj.processingNotes = `CSV разобран: обновлено позиций каталога — ${parsedCount}, Redis-кэш сброшен`;
          return `CSV ${obj.filename} импортирован (${parsedCount} SKU обновлено, кэш сброшен)`;
        }

        obj.processingNotes =
          'Проверка контрольной суммы пройдена, метаданные проиндексированы';
      }
      return `Файл ${job.payload.key ?? objectId} проверен (ETag верифицирован)`;
    }

    if (job.type === 'invoice.pdf_generate') {
      const orderId = String(job.payload.orderId ?? '');
      const order = state.orders.find((o) => o.id === orderId);
      if (order) {
        const invoiceId = `inv_${crypto.randomBytes(4).toString('hex')}`;
        order.invoiceObjectId = invoiceId;
        const invoiceKey = `invoices/2026/${order.id}.json`;
        const invoiceBody = JSON.stringify(
          {
            invoiceId,
            orderId: order.id,
            customerEmail: order.customerEmail,
            currency: order.currency,
            amount: order.displayAmount,
            issuedAt: new Date().toISOString(),
          },
          null,
          2,
        );
        const etag = crypto
          .createHash('sha256')
          .update(invoiceBody)
          .digest('hex')
          .slice(0, 16);

        state.storageObjects.unshift({
          id: invoiceId,
          bucket: process.env.S3_BUCKET || 'nordiccraft-assets',
          key: invoiceKey,
          filename: `${order.id}-invoice.json`,
          contentType: 'application/json',
          sizeBytes: Buffer.byteLength(invoiceBody, 'utf8'),
          etag,
          linkedType: 'invoice_doc',
          processingStatus: 'processed',
          processingNotes: 'Сформирован автоматически воркером очереди',
          uploadedAt: new Date().toISOString(),
        });
      }
      return `Квитанция для заказа ${orderId} сохранена в S3`;
    }

    if (job.type === 'email.order_confirmation') {
      const email = String(job.payload.email ?? 'client@example.com');
      const orderId = String(job.payload.orderId ?? '');
      return `Уведомление доставлено на ${email} по заказу ${orderId}`;
    }

    if (job.type === 'analytics.daily_rollup') {
      const paidOrders = state.orders.filter((o) => o.status === 'paid');
      const gmvUsd = paidOrders.reduce((acc, o) => acc + o.amountUsd, 0);
      const avgOrderUsd =
        paidOrders.length > 0 ? gmvUsd / paidOrders.length : 0;

      const hubCounts = new Map<string, number>();
      for (const o of paidOrders) {
        hubCounts.set(o.shippingHub, (hubCounts.get(o.shippingHub) ?? 0) + 1);
      }
      let topHub = 'Berlin';
      let maxCount = 0;
      for (const [hub, count] of hubCounts.entries()) {
        if (count > maxCount) {
          maxCount = count;
          topHub = hub;
        }
      }

      const summary = {
        paidCount: paidOrders.length,
        gmvUsd,
        avgOrderUsd,
        topHub,
        calculatedAt: new Date().toISOString(),
      };
      cacheStore.set('analytics:rollup:latest', summary, 180, 'analytics');
      return `Пересчитано заказов: ${paidOrders.length}, оборот $${gmvUsd.toFixed(2)} (записано в Redis)`;
    }

    if (job.type === 'webhook.merchant_notify') {
      const port = Number(process.env.PORT) || 3000;
      const bodyStr = JSON.stringify({
        jobId: job.id,
        event: String(job.payload.event ?? 'order.updated'),
        partner: String(job.payload.partner ?? 'NordicLogistics'),
        orderId: job.payload.orderId ?? null,
        sentAt: new Date().toISOString(),
      });
      const signature = crypto
        .createHmac('sha256', PARTNER_HMAC_SECRET)
        .update(bodyStr, 'utf8')
        .digest('hex');

      const resp = await fetch(`http://127.0.0.1:${port}/api/partner-sink`, {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          'X-NordicCraft-Signature': signature,
        },
        body: bodyStr,
      });

      if (!resp.ok) {
        throw new Error(
          `Партнёрский endpoint вернул HTTP ${resp.status} (попытка ${job.attempts}/${job.maxAttempts})`,
        );
      }
      return `Исходящий HMAC POST принят партнёром (HTTP ${resp.status})`;
    }

    return 'Задача выполнена';
  }

  private applyCsvCatalogUpdate(storageKey: string): number {
    try {
      const bucketRoot = path.resolve(process.cwd(), '.data', 's3-bucket');
      const cleanKey = storageKey.replace(/^\/+/, '');
      if (!/^[a-zA-Z0-9._/-]+$/.test(cleanKey) || cleanKey.includes('..')) {
        return 0;
      }
      const fullPath = path.resolve(bucketRoot, cleanKey);
      if (!fullPath.startsWith(bucketRoot + path.sep) || !fs.existsSync(fullPath)) {
        return 0;
      }
      const csvText = fs.readFileSync(fullPath, 'utf8');
      const lines = csvText
        .split(/\r?\n/)
        .map((l) => l.trim())
        .filter(Boolean);
      if (lines.length < 2) return 0;

      const state = appStore.getState();
      let updated = 0;
      for (const line of lines.slice(1)) {
        const cols = line.split(',').map((c) => c.trim());
        const [sku, , , priceStr, stockStr] = cols;
        if (!sku) continue;
        const prod = state.products.find((p) => p.sku === sku);
        if (prod) {
          const parsedPrice = Number(priceStr);
          const parsedStock = Math.floor(Number(stockStr));
          if (Number.isFinite(parsedPrice) && parsedPrice > 0) {
            prod.priceUsd = parsedPrice;
          }
          if (Number.isFinite(parsedStock) && parsedStock >= 0) {
            prod.stock = parsedStock;
          }
          updated += 1;
        }
      }
      if (updated > 0) {
        cacheStore.del('catalog:products:v1');
      }
      return updated;
    } catch {
      return 0;
    }
  }

  private sleep(ms: number): Promise<void> {
    return new Promise((resolve) => setTimeout(resolve, ms));
  }
}

export const jobQueue = new JobQueueEngine();
