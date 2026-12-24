import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import type { StorageObject } from '../shared/types.ts';
import { cacheStore } from './cache.ts';
import { jobQueue } from './queue.ts';
import { appStore } from './store.ts';

const BUCKET_ROOT = path.resolve(process.cwd(), '.data', 's3-bucket');
const MAX_UPLOAD_BYTES = 5 * 1024 * 1024; // 5 MB

const ALLOWED_MIME_TYPES = new Set([
  'image/png',
  'image/jpeg',
  'image/webp',
  'application/pdf',
  'text/csv',
  'application/json',
  'text/plain',
]);

interface PendingUploadTicket {
  id: string;
  bucket: string;
  key: string;
  filename: string;
  contentType: string;
  linkedType: StorageObject['linkedType'];
  expiresAtMs: number;
}

class ObjectStorageService {
  private readonly tickets = new Map<string, PendingUploadTicket>();

  constructor() {
    if (!fs.existsSync(BUCKET_ROOT)) {
      fs.mkdirSync(BUCKET_ROOT, { recursive: true });
    }
  }

  getMode(): 'remote-s3' | 'local-s3-adapter' {
    return process.env.S3_BUCKET && process.env.S3_ACCESS_KEY_ID
      ? 'remote-s3'
      : 'local-s3-adapter';
  }

  private sanitizeFilename(name: string): string {
    const base = path.basename(name).replace(/[^a-zA-Z0-9._-]/g, '_');
    return base.slice(0, 80) || 'upload.bin';
  }

  private resolveSafeBucketPath(key: string): string {
    const cleanKey = key.replace(/^\/+/, '');
    if (!/^[a-zA-Z0-9._/-]+$/.test(cleanKey) || cleanKey.includes('..')) {
      throw new Error('Некорректный ключ объекта S3');
    }
    const resolved = path.resolve(BUCKET_ROOT, cleanKey);
    if (!resolved.startsWith(BUCKET_ROOT + path.sep)) {
      throw new Error('Нарушение границ директории хранилища');
    }
    return resolved;
  }

  createPresignedUpload(input: {
    filename: string;
    contentType: string;
    linkedType?: StorageObject['linkedType'];
  }): {
    uploadToken: string;
    objectId: string;
    bucket: string;
    key: string;
    uploadUrl: string;
    expiresInSec: number;
    method: 'PUT';
    headers: Record<string, string>;
  } {
    const contentType = input.contentType || 'application/octet-stream';
    if (!ALLOWED_MIME_TYPES.has(contentType)) {
      throw new Error(
        `Неподдерживаемый MIME-тип: ${contentType}. Разрешены PNG, JPEG, WEBP, PDF, CSV, JSON, TXT.`,
      );
    }

    const safeName = this.sanitizeFilename(input.filename);
    const id = `obj_${crypto.randomBytes(5).toString('hex')}`;
    const token = crypto.randomBytes(16).toString('hex');
    const bucket = process.env.S3_BUCKET || 'nordiccraft-assets';
    const linkedType = input.linkedType || 'product_media';
    const folder =
      linkedType === 'invoice_doc'
        ? 'invoices'
        : linkedType === 'catalog_import'
          ? 'imports'
          : 'media';
    const key = `${folder}/2026/${id}-${safeName}`;
    const expiresInSec = 120;

    this.tickets.set(token, {
      id,
      bucket,
      key,
      filename: safeName,
      contentType,
      linkedType,
      expiresAtMs: Date.now() + expiresInSec * 1000,
    });

    return {
      uploadToken: token,
      objectId: id,
      bucket,
      key,
      uploadUrl: `/api/storage/upload/${token}`,
      expiresInSec,
      method: 'PUT',
      headers: {
        'Content-Type': contentType,
        'x-amz-acl': 'private',
      },
    };
  }

  completeUpload(token: string, rawBytes: Buffer): StorageObject {
    const ticket = this.tickets.get(token);
    if (!ticket) {
      throw new Error('Presigned URL не найден или уже использован');
    }
    this.tickets.delete(token);

    if (Date.now() > ticket.expiresAtMs) {
      throw new Error('Срок действия Presigned URL истёк');
    }
    if (rawBytes.length === 0) {
      throw new Error('Пустой файл не может быть загружен');
    }
    if (rawBytes.length > MAX_UPLOAD_BYTES) {
      throw new Error('Превышен максимальный размер файла (5 МБ)');
    }

    const destPath = this.resolveSafeBucketPath(ticket.key);
    fs.mkdirSync(path.dirname(destPath), { recursive: true });
    fs.writeFileSync(destPath, rawBytes);

    const etag = crypto
      .createHash('sha256')
      .update(rawBytes)
      .digest('hex')
      .slice(0, 16);

    const obj: StorageObject = {
      id: ticket.id,
      bucket: ticket.bucket,
      key: ticket.key,
      filename: ticket.filename,
      contentType: ticket.contentType,
      sizeBytes: rawBytes.length,
      etag,
      linkedType: ticket.linkedType,
      processingStatus: 'pending',
      uploadedAt: new Date().toISOString(),
    };

    const state = appStore.getState();
    state.storageObjects.unshift(obj);
    if (state.storageObjects.length > 40) {
      state.storageObjects.length = 40;
    }

    cacheStore.delByPrefix('storage:');
    appStore.notify();

    jobQueue.enqueue({
      type: 'storage.asset_process',
      payload: {
        objectId: obj.id,
        key: obj.key,
        contentType: obj.contentType,
        sizeBytes: obj.sizeBytes,
      },
    });

    return obj;
  }

  readObjectBytes(
    objectId: string,
  ): { meta: StorageObject; bytes: Buffer } | null {
    const state = appStore.getState();
    const meta = state.storageObjects.find((o) => o.id === objectId);
    if (!meta) return null;

    const filePath = this.resolveSafeBucketPath(meta.key);
    if (fs.existsSync(filePath)) {
      return { meta, bytes: fs.readFileSync(filePath) };
    }

    // For auto-generated invoice objects without a physical file on disk yet
    const synthetic = Buffer.from(
      JSON.stringify(
        {
          id: meta.id,
          key: meta.key,
          etag: meta.etag,
          uploadedAt: meta.uploadedAt,
          notes: meta.processingNotes,
        },
        null,
        2,
      ),
      'utf8',
    );
    return { meta, bytes: synthetic };
  }

  deleteObject(objectId: string): boolean {
    const state = appStore.getState();
    const idx = state.storageObjects.findIndex((o) => o.id === objectId);
    if (idx === -1) return false;

    const [removed] = state.storageObjects.splice(idx, 1);
    try {
      const filePath = this.resolveSafeBucketPath(removed.key);
      if (fs.existsSync(filePath)) {
        fs.unlinkSync(filePath);
      }
    } catch {
      // Ignore cleanup errors
    }

    cacheStore.delByPrefix('storage:');
    appStore.notify();
    return true;
  }
}

export const objectStorage = new ObjectStorageService();
