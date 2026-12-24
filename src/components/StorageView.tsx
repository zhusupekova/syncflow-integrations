import { useRef, useState } from 'react';
import {
  CheckCircle2,
  Download,
  Eye,
  FileText,
  Loader2,
  Trash2,
  UploadCloud,
  X,
} from 'lucide-react';
import type { StorageObject, SystemSnapshot } from '../../shared/types.ts';
import { formatBytes, formatTime } from '../lib/format.ts';

interface StorageViewProps {
  snapshot: SystemSnapshot;
}

interface PresignPreview {
  objectId: string;
  bucket: string;
  key: string;
  uploadUrl: string;
  expiresInSec: number;
}

export function StorageView({ snapshot }: StorageViewProps) {
  const fileInputRef = useRef<HTMLInputElement | null>(null);
  const [linkedType, setLinkedType] =
    useState<StorageObject['linkedType']>('product_media');
  const [uploading, setUploading] = useState(false);
  const [errorMsg, setErrorMsg] = useState<string | null>(null);
  const [lastTicket, setLastTicket] = useState<PresignPreview | null>(null);
  const [previewObj, setPreviewObj] = useState<{
    id: string;
    filename: string;
    contentType: string;
    isText: boolean;
    textPreview: string | null;
  } | null>(null);

  async function uploadViaPresignedFlow(
    filename: string,
    contentType: string,
    bodyBytes: Blob | Uint8Array | string,
    typeOverride?: StorageObject['linkedType'],
  ) {
    setUploading(true);
    setErrorMsg(null);
    try {
      // Step 1: Request Presigned PUT URL from backend
      const presignResp = await fetch('/api/storage/presign', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          filename,
          contentType,
          linkedType: typeOverride ?? linkedType,
        }),
      });
      const ticket = (await presignResp.json()) as PresignPreview & {
        error?: string;
      };
      if (!presignResp.ok || !ticket.uploadUrl) {
        throw new Error(ticket.error || 'Не удалось получить presigned URL');
      }
      setLastTicket(ticket);

      // Step 2: Upload raw bytes directly to presigned URL (S3 PUT)
      const putResp = await fetch(ticket.uploadUrl, {
        method: 'PUT',
        headers: {
          'Content-Type': contentType,
        },
        body: bodyBytes as BodyInit,
      });
      const putData = (await putResp.json()) as { error?: string };
      if (!putResp.ok) {
        throw new Error(putData.error || 'Ошибка загрузки файла в бакет');
      }
    } catch (err) {
      setErrorMsg(err instanceof Error ? err.message : 'Ошибка загрузки');
    } finally {
      setUploading(false);
    }
  }

  async function handleFileChange(e: React.ChangeEvent<HTMLInputElement>) {
    const file = e.target.files?.[0];
    if (!file) return;
    await uploadViaPresignedFlow(
      file.name,
      file.type || 'application/octet-stream',
      file,
    );
    e.target.value = '';
  }

  async function handleSampleCsvUpload() {
    const rows = snapshot.products.map(
      (p) => `${p.sku},${p.name},${p.category},${p.priceUsd},${p.stock + 5}`,
    );
    const csvContent = ['sku,name,category,price_usd,stock', ...rows].join('\n');
    await uploadViaPresignedFlow(
      `catalog-sync-${Date.now()}.csv`,
      'text/csv',
      csvContent,
      'catalog_import',
    );
  }

  async function handleSampleInvoiceUpload() {
    const jsonContent = JSON.stringify(
      {
        documentType: 'supplier_invoice',
        vendor: 'Nordic Ceramics GmbH',
        currency: 'EUR',
        total: 1840.5,
        issuedAt: new Date().toISOString(),
      },
      null,
      2,
    );
    await uploadViaPresignedFlow(
      `supplier-invoice-${Date.now()}.json`,
      'application/json',
      jsonContent,
      'invoice_doc',
    );
  }

  async function handleDeleteObject(id: string) {
    if (previewObj?.id === id) {
      setPreviewObj(null);
    }
    await fetch(`/api/storage/objects/${id}`, { method: 'DELETE' });
  }

  async function handlePreviewObject(id: string) {
    const resp = await fetch(`/api/storage/objects/${id}/preview`);
    if (resp.ok) {
      const data = (await resp.json()) as {
        id: string;
        filename: string;
        contentType: string;
        isText: boolean;
        textPreview: string | null;
      };
      setPreviewObj(data);
    }
  }

  return (
    <div className="space-y-8">
      <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
        <div>
          <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
            Облачное хранилище S3 (Presigned URLs)
          </h1>
          <p className="text-sm text-slate-500 mt-1">
            Адаптер: {snapshot.capabilities.s3Mode === 'remote-s3' ? 'Внешний S3 бакет' : 'Локальный S3-совместимый бакет'} · Прямая загрузка по временной подписи и фоновая проверка контрольной суммы
          </p>
        </div>
      </div>

      {/* Upload Box */}
      <section className="grid grid-cols-1 lg:grid-cols-12 gap-6">
        <div className="lg:col-span-7 bg-white border border-slate-200 rounded-xl p-6 space-y-5">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div>
              <h2 className="text-base font-semibold text-slate-900">
                Загрузка объекта через Presigned PUT
              </h2>
              <p className="text-xs text-slate-500 mt-0.5">
                Разрешены PNG, JPEG, WEBP, PDF, CSV, JSON, TXT (до 5 МБ)
              </p>
            </div>
            <select
              value={linkedType}
              onChange={(e) =>
                setLinkedType(e.target.value as StorageObject['linkedType'])
              }
              className="px-3 py-1.5 text-xs rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
            >
              <option value="product_media">Медиа каталога (media/)</option>
              <option value="invoice_doc">Документы (invoices/)</option>
              <option value="catalog_import">Импорт CSV (imports/)</option>
            </select>
          </div>

          <div className="border border-dashed border-slate-300 rounded-xl p-8 text-center space-y-3 bg-slate-50/50">
            <UploadCloud className="w-8 h-8 text-slate-400 mx-auto" />
            <div className="space-y-1">
              <p className="text-sm font-medium text-slate-800">
                Выберите файл с диска для двухшаговой загрузки в S3
              </p>
              <p className="text-xs text-slate-500">
                Сначала POST /api/storage/presign, затем бинарный PUT в бакет
              </p>
            </div>

            <input
              ref={fileInputRef}
              type="file"
              accept=".png,.jpg,.jpeg,.webp,.pdf,.csv,.json,.txt"
              onChange={handleFileChange}
              className="hidden"
            />
            <div className="flex flex-wrap justify-center gap-2 pt-2">
              <button
                type="button"
                disabled={uploading}
                onClick={() => fileInputRef.current?.click()}
                className="px-4 py-2 rounded-lg bg-slate-900 text-white text-xs font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors"
              >
                {uploading ? 'Загрузка...' : 'Выбрать файл'}
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={handleSampleCsvUpload}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                Тест: загрузить CSV каталога
              </button>
              <button
                type="button"
                disabled={uploading}
                onClick={handleSampleInvoiceUpload}
                className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 disabled:opacity-50 transition-colors"
              >
                Тест: загрузить JSON накладной
              </button>
            </div>
          </div>

          {errorMsg && (
            <p className="text-xs text-red-700 bg-red-50 border border-red-200 rounded-lg px-3 py-2">
              {errorMsg}
            </p>
          )}
        </div>

        <div className="lg:col-span-5 bg-white border border-slate-200 rounded-xl p-6 space-y-4">
          <h2 className="text-base font-semibold text-slate-900">
            Последний Presigned URL тикет
          </h2>
          {lastTicket ? (
            <div className="space-y-2.5 text-xs">
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Бакет</span>
                <span className="font-mono text-slate-900">
                  {lastTicket.bucket}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Ключ объекта</span>
                <span className="font-mono text-slate-900 truncate max-w-[240px]">
                  {lastTicket.key}
                </span>
              </div>
              <div className="flex justify-between gap-2 py-1.5 border-b border-slate-100">
                <span className="text-slate-500">Срок действия</span>
                <span className="font-mono text-slate-900 tabular-nums">
                  {lastTicket.expiresInSec} сек (одноразовый)
                </span>
              </div>
              <div className="pt-1">
                <span className="text-slate-500 block mb-1">Endpoint загрузки</span>
                <code className="block bg-slate-950 text-slate-100 p-2.5 rounded-lg text-[11px] break-all">
                  PUT {lastTicket.uploadUrl}
                </code>
              </div>
            </div>
          ) : (
            <p className="text-xs text-slate-500 leading-relaxed">
              После выбора или генерации тестового файла здесь отобразится сгенерированный сервером одноразовый URL загрузки и ключ бакета.
            </p>
          )}
        </div>
      </section>

      {/* Stored Objects Registry */}
      <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
        <div className="px-6 py-4 border-b border-slate-200 flex items-center justify-between">
          <h2 className="text-base font-semibold text-slate-900">
            Реестр объектов в S3 ({snapshot.storageObjects.length})
          </h2>
          <span className="text-xs text-slate-500">
            После загрузки автоматически ставится задача storage.asset_process
          </span>
        </div>

        {snapshot.storageObjects.length === 0 ? (
          <div className="px-6 py-10 text-center text-xs text-slate-500">
            Бакет пока пуст. Загрузите файл или оплатите заказ для автогенерации квитанции.
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left border-collapse">
              <thead>
                <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                  <th className="py-3 px-4">Ключ / Файл</th>
                  <th className="py-3 px-4">MIME</th>
                  <th className="py-3 px-4 text-right">Размер</th>
                  <th className="py-3 px-4">SHA-256 ETag</th>
                  <th className="py-3 px-4">Фоновая проверка</th>
                  <th className="py-3 px-4 text-right">Действия</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-100 text-xs">
                {snapshot.storageObjects.map((obj) => (
                  <tr key={obj.id} className="hover:bg-slate-50/70">
                    <td className="py-3 px-4">
                      <div className="flex items-center gap-2 font-medium text-slate-900">
                        <FileText className="w-3.5 h-3.5 text-slate-400 shrink-0" />
                        <span className="truncate max-w-[220px]">
                          {obj.filename}
                        </span>
                      </div>
                      <div className="font-mono text-slate-400 truncate max-w-[260px] mt-0.5">
                        {obj.key}
                      </div>
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      {obj.contentType}
                    </td>
                    <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                      {formatBytes(obj.sizeBytes)}
                    </td>
                    <td className="py-3 px-4 font-mono text-slate-600">
                      "{obj.etag}"
                    </td>
                    <td className="py-3 px-4">
                      {obj.processingStatus === 'processed' ? (
                        <span className="inline-flex items-center gap-1.5 text-emerald-700 font-medium">
                          <CheckCircle2 className="w-3.5 h-3.5" />
                          Проверен
                        </span>
                      ) : (
                        <span className="inline-flex items-center gap-1.5 text-blue-700 font-medium">
                          <Loader2 className="w-3.5 h-3.5 animate-spin" />
                          Обработка
                        </span>
                      )}
                      <div className="text-slate-400 mt-0.5">
                        {obj.processingNotes ?? formatTime(obj.uploadedAt)}
                      </div>
                    </td>
                    <td className="py-3 px-4 text-right">
                      <div className="inline-flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={() => handlePreviewObject(obj.id)}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                        >
                          <Eye className="w-3 h-3" />
                          Открыть
                        </button>
                        <a
                          href={`/api/storage/objects/${obj.id}/download`}
                          className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 text-slate-700 hover:bg-slate-100 font-medium"
                        >
                          <Download className="w-3 h-3" />
                          Скачать
                        </a>
                        <button
                          type="button"
                          onClick={() => handleDeleteObject(obj.id)}
                          className="p-1.5 rounded border border-slate-200 text-slate-500 hover:text-red-700 hover:border-red-200"
                          aria-label="Удалить объект"
                        >
                          <Trash2 className="w-3.5 h-3.5" />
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

      {previewObj && (
        <section className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          <div className="px-6 py-3.5 border-b border-slate-200 flex items-center justify-between">
            <div className="text-xs">
              <span className="font-semibold text-slate-900">
                Содержимое объекта: {previewObj.filename}
              </span>
              <span className="text-slate-400 mx-2">·</span>
              <span className="font-mono text-slate-500">
                {previewObj.contentType}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setPreviewObj(null)}
              className="p-1 rounded text-slate-500 hover:text-slate-900 hover:bg-slate-100"
              aria-label="Закрыть предпросмотр"
            >
              <X className="w-4 h-4" />
            </button>
          </div>
          <div className="p-5 bg-slate-950 text-slate-100 text-xs font-mono overflow-x-auto">
            {previewObj.isText ? (
              <pre className="whitespace-pre-wrap break-words leading-relaxed">
                {previewObj.textPreview}
              </pre>
            ) : (
              <p className="text-slate-400">
                Бинарный файл ({previewObj.contentType}). Используйте кнопку «Скачать» для получения файла из бакета.
              </p>
            )}
          </div>
        </section>
      )}
    </div>
  );
}
