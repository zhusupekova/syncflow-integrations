import { DatabaseSync } from 'node:sqlite';
import { EventEmitter } from 'node:events';
import fs from 'node:fs';
import path from 'node:path';
import type {
  BackgroundJob,
  ExternalApiLog,
  Order,
  PartnerDeliveryLog,
  Product,
  StorageObject,
  WebhookEventLog,
} from '../shared/types.ts';

interface PersistedState {
  products: Product[];
  orders: Order[];
  webhookEvents: WebhookEventLog[];
  processedWebhookIds: string[];
  jobs: BackgroundJob[];
  storageObjects: StorageObject[];
  externalApiLogs: ExternalApiLog[];
  partnerHealthy: boolean;
  partnerDeliveries: PartnerDeliveryLog[];
}

const DATA_DIR = path.resolve(process.cwd(), '.data');
const STATE_FILE = path.resolve(DATA_DIR, 'state.json');

const SEED_PRODUCTS: Product[] = [
  {
    id: 'prod_lamp_01',
    sku: 'NC-LMP-401',
    name: 'Керамическая лампа Solis',
    category: 'Освещение',
    description:
      'Матовый шамот ручной формовки, латунный шток с матовой шлифовкой и мягкий рассеянный свет 2700K.',
    priceUsd: 240,
    stock: 14,
    weightKg: 2.4,
    imageUrl: '/src/assets/images/product_ceramic_lamp_1797350995507.jpg',
    originHub: 'Berlin',
  },
  {
    id: 'prod_spk_02',
    sku: 'NC-AUD-208',
    name: 'Студийный монитор Klang W1',
    category: 'Аудио',
    description:
      'Корпус из анодированного алюминия и шпона ореха, балансный ЦАП и нейтральная частотная характеристика.',
    priceUsd: 490,
    stock: 8,
    weightKg: 4.1,
    imageUrl: '/src/assets/images/product_acoustic_speaker_1797350995283.jpg',
    originHub: 'Zurich',
  },
  {
    id: 'prod_kbd_03',
    sku: 'NC-INP-650',
    name: 'Механическая клавиатура Tactile 65',
    category: 'Периферия',
    description:
      'Фрезерованный алюминиевый корпус CNC, горячая замена переключателей и кабель в тканевой оплётке.',
    priceUsd: 310,
    stock: 19,
    weightKg: 1.8,
    imageUrl:
      '/src/assets/images/product_mechanical_keyboard_1797350995420.jpg',
    originHub: 'Tokyo',
  },
  {
    id: 'prod_fol_04',
    sku: 'NC-ACC-112',
    name: 'Кожаное портфолио Atelier 14"',
    category: 'Аксессуары',
    description:
      'Кожа растительного дубления, стальная фурнитура и отделения для ноутбука 14 дюймов и скетчбука.',
    priceUsd: 175,
    stock: 23,
    weightKg: 0.9,
    imageUrl: '/src/assets/images/product_leather_folio_1797350996831.jpg',
    originHub: 'London',
  },
];

function createInitialState(): PersistedState {
  return {
    products: SEED_PRODUCTS,
    orders: [],
    webhookEvents: [],
    processedWebhookIds: [],
    jobs: [],
    storageObjects: [],
    externalApiLogs: [],
    partnerHealthy: true,
    partnerDeliveries: [],
  };
}

class AppStore {
  public readonly bus = new EventEmitter();
  private state: PersistedState;
  private readonly database: DatabaseSync;
  private batching = false;

  constructor() {
    fs.mkdirSync(DATA_DIR, { recursive: true });
    this.database = new DatabaseSync(path.join(DATA_DIR, 'syncflow.sqlite'));
    this.database.exec(`
      PRAGMA journal_mode = WAL;
      PRAGMA synchronous = FULL;
      CREATE TABLE IF NOT EXISTS workspace (
        id INTEGER PRIMARY KEY CHECK (id = 1), snapshot TEXT NOT NULL
      );
      CREATE TABLE IF NOT EXISTS accepted_events (
        id TEXT PRIMARY KEY, received_at TEXT NOT NULL DEFAULT CURRENT_TIMESTAMP
      );
    `);
    const row = this.database.prepare('SELECT snapshot FROM workspace WHERE id=1').get();
    // Import an existing demo once. Never silently reset a corrupt database.
    const snapshot = row?.snapshot ?? (fs.existsSync(STATE_FILE) ? fs.readFileSync(STATE_FILE, 'utf8') : null);
    this.state = snapshot ? { ...createInitialState(), ...JSON.parse(String(snapshot)) } : createInitialState();
    if (!row) this.persist(this.state.processedWebhookIds);
  }

  hasEvent(id: string) {
    return Boolean(this.database.prepare('SELECT 1 FROM accepted_events WHERE id=?').get(id));
  }

  private persist(ids: string[] = []) {
    this.database.exec('BEGIN IMMEDIATE');
    try {
      const record = this.database.prepare('INSERT OR IGNORE INTO accepted_events (id) VALUES (?)');
      for (const id of ids) record.run(id);
      this.database.prepare('INSERT OR REPLACE INTO workspace VALUES (1, ?)').run(JSON.stringify(this.state));
      this.database.exec('COMMIT');
    } catch (error) {
      this.database.exec('ROLLBACK');
      throw error;
    }
  }

  // The handler is synchronous. Defer worker notifications until the whole
  // payment, stock change and resulting jobs are committed together.
  atomicDelivery<T>(processEvent: () => T): T {
    const before = structuredClone(this.state);
    const previous = new Set(before.processedWebhookIds);
    this.batching = true;
    let result: T;
    try {
      result = processEvent();
      this.persist(this.state.processedWebhookIds.filter(id => !previous.has(id)));
    } catch (error) {
      this.state = before;
      throw error;
    } finally {
      this.batching = false;
    }
    this.bus.emit('change');
    return result;
  }

  public notify(): void {
    if (this.batching) return;
    this.persist();
    this.bus.emit('change');
  }

  public getState(): PersistedState {
    return this.state;
  }

  public addExternalApiLog(entry: ExternalApiLog): void {
    this.state.externalApiLogs.unshift(entry);
    if (this.state.externalApiLogs.length > 40) {
      this.state.externalApiLogs.length = 40;
    }
    this.notify();
  }
}

export const appStore = new AppStore();
