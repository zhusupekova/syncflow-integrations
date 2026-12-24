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
  private saveTimer: NodeJS.Timeout | null = null;

  constructor() {
    if (!fs.existsSync(DATA_DIR)) {
      fs.mkdirSync(DATA_DIR, { recursive: true });
    }
    this.state = this.load();
  }

  private load(): PersistedState {
    try {
      if (fs.existsSync(STATE_FILE)) {
        const raw = fs.readFileSync(STATE_FILE, 'utf8');
        const parsed = JSON.parse(raw) as Partial<PersistedState>;
        return {
          products:
            Array.isArray(parsed.products) && parsed.products.length > 0
              ? parsed.products
              : SEED_PRODUCTS,
          orders: Array.isArray(parsed.orders) ? parsed.orders : [],
          webhookEvents: Array.isArray(parsed.webhookEvents)
            ? parsed.webhookEvents
            : [],
          processedWebhookIds: Array.isArray(parsed.processedWebhookIds)
            ? parsed.processedWebhookIds
            : [],
          jobs: Array.isArray(parsed.jobs) ? parsed.jobs : [],
          storageObjects: Array.isArray(parsed.storageObjects)
            ? parsed.storageObjects
            : [],
          externalApiLogs: Array.isArray(parsed.externalApiLogs)
            ? parsed.externalApiLogs
            : [],
          partnerHealthy:
            typeof parsed.partnerHealthy === 'boolean'
              ? parsed.partnerHealthy
              : true,
          partnerDeliveries: Array.isArray(parsed.partnerDeliveries)
            ? parsed.partnerDeliveries
            : [],
        };
      }
    } catch {
      // Fallback to clean initial state if persisted JSON is unreadable
    }
    return createInitialState();
  }

  private schedulePersist(): void {
    if (this.saveTimer) {
      clearTimeout(this.saveTimer);
    }
    this.saveTimer = setTimeout(() => {
      try {
        const tmpFile = `${STATE_FILE}.tmp`;
        fs.writeFileSync(tmpFile, JSON.stringify(this.state, null, 2), 'utf8');
        fs.renameSync(tmpFile, STATE_FILE);
      } catch {
        // Ignore transient write errors
      }
    }, 60);
  }

  public notify(): void {
    this.schedulePersist();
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
