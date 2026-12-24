export type CurrencyCode = 'USD' | 'EUR' | 'GBP' | 'CHF' | 'JPY' | 'CAD';

export interface Product {
  id: string;
  sku: string;
  name: string;
  category: string;
  description: string;
  priceUsd: number;
  stock: number;
  weightKg: number;
  imageUrl: string;
  originHub: string;
}

export interface OrderItem {
  productId: string;
  sku: string;
  name: string;
  quantity: number;
  unitPriceUsd: number;
}

export type OrderStatus =
  | 'requires_payment'
  | 'paid'
  | 'failed'
  | 'refunded';

export interface Order {
  id: string;
  paymentIntentId: string;
  status: OrderStatus;
  customerName: string;
  customerEmail: string;
  shippingHub: string;
  currency: CurrencyCode;
  fxRateApplied: number;
  amountUsd: number;
  displayAmount: number;
  items: OrderItem[];
  invoiceObjectId?: string;
  createdAt: string;
  updatedAt: string;
}

export interface WebhookEventLog {
  id: string;
  eventId: string;
  type: string;
  orderId?: string;
  paymentIntentId?: string;
  signatureValid: boolean;
  idempotentDuplicate: boolean;
  httpStatus: number;
  signatureHeader: string;
  payloadSummary: string;
  rawPayload: string;
  processingMs: number;
  receivedAt: string;
}

export type JobType =
  | 'email.order_confirmation'
  | 'invoice.pdf_generate'
  | 'storage.asset_process'
  | 'analytics.daily_rollup'
  | 'webhook.merchant_notify';

export type JobStatus =
  | 'queued'
  | 'processing'
  | 'retry_wait'
  | 'completed'
  | 'dead_letter';

export interface BackgroundJob {
  id: string;
  type: JobType;
  label: string;
  payload: Record<string, unknown>;
  status: JobStatus;
  attempts: number;
  maxAttempts: number;
  progress: number;
  simulateFailure: boolean;
  nextRunAt: string;
  lastError?: string;
  resultSummary?: string;
  durationMs?: number;
  createdAt: string;
  updatedAt: string;
}

export interface StorageObject {
  id: string;
  bucket: string;
  key: string;
  filename: string;
  contentType: string;
  sizeBytes: number;
  etag: string;
  linkedType: 'product_media' | 'invoice_doc' | 'catalog_import';
  processingStatus: 'pending' | 'processed';
  processingNotes?: string;
  uploadedAt: string;
}

export interface CacheKeyMeta {
  key: string;
  namespace: string;
  ttlRemainingSec: number;
  ttlTotalSec: number;
  sizeBytes: number;
  hits: number;
  updatedAt: string;
}

export interface CacheStats {
  engine: 'redis-compatible' | 'redis-remote';
  hits: number;
  misses: number;
  hitRatePct: number;
  keyCount: number;
  memoryBytes: number;
}

export interface ExternalApiLog {
  id: string;
  provider: string;
  endpoint: string;
  cacheStatus: 'HIT' | 'MISS' | 'FALLBACK';
  statusCode: number;
  latencyMs: number;
  summary: string;
  timestamp: string;
}

export interface FxRatesResponse {
  base: 'USD';
  rates: Record<CurrencyCode, number>;
  source: 'frankfurter-ecb' | 'fallback-snapshot';
  fetchedAt: string;
  cacheStatus: 'HIT' | 'MISS';
  ttlRemainingSec: number | null;
  latencyMs: number;
}

export interface HubWeatherResponse {
  city: string;
  temperatureC: number;
  windKmh: number;
  conditionLabel: string;
  logisticsAdvisory: 'Оптимально' | 'Умеренный ветер' | 'Задержка возможна';
  source: 'open-meteo' | 'fallback-snapshot';
  fetchedAt: string;
  cacheStatus: 'HIT' | 'MISS';
  ttlRemainingSec: number | null;
  latencyMs: number;
}

export interface AnalyticsSummary {
  paidCount: number;
  gmvUsd: number;
  avgOrderUsd: number;
  topHub: string;
  calculatedAt: string;
}

export interface PartnerDeliveryLog {
  id: string;
  jobId: string;
  event: string;
  httpStatus: number;
  signatureValid: boolean;
  latencyMs: number;
  payloadSummary: string;
  deliveredAt: string;
}

export interface ScheduledTaskMeta {
  id: string;
  name: string;
  intervalLabel: string;
  lastRunAt: string | null;
  runCount: number;
  lastSummary: string;
}

export interface SystemSnapshot {
  products: Product[];
  orders: Order[];
  webhookEvents: WebhookEventLog[];
  jobs: BackgroundJob[];
  storageObjects: StorageObject[];
  cache: {
    stats: CacheStats;
    keys: CacheKeyMeta[];
  };
  externalApiLogs: ExternalApiLog[];
  analyticsSummary: AnalyticsSummary | null;
  partnerHealthy: boolean;
  partnerDeliveries: PartnerDeliveryLog[];
  scheduledTasks: ScheduledTaskMeta[];
  capabilities: {
    stripeMode: 'live-api' | 'hmac-sandbox';
    s3Mode: 'remote-s3' | 'local-s3-adapter';
    redisMode: 'remote-redis' | 'in-memory-redis';
  };
}
