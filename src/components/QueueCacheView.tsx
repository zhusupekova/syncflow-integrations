import { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Clock,
  Loader2,
  Play,
  RotateCcw,
  Trash2,
} from 'lucide-react';
import type { BackgroundJob, JobType, SystemSnapshot } from '../../shared/types.ts';
import { formatBytes, formatTime } from '../lib/format.ts';

interface QueueCacheViewProps {
  snapshot: SystemSnapshot;
}

export function QueueCacheView({ snapshot }: QueueCacheViewProps) {
  const [selectedJobType, setSelectedJobType] = useState<JobType>(
    'analytics.daily_rollup',
  );
  const [simulateFailure, setSimulateFailure] = useState(false);
  const [submittingJob, setSubmittingJob] = useState(false);
  const [cacheNotice, setCacheNotice] = useState<string | null>(null);

  async function handleEnqueueJob(e: React.FormEvent) {
    e.preventDefault();
    setSubmittingJob(true);
    try {
      await fetch('/api/jobs', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          type: selectedJobType,
          simulateFailure,
          payload: {
            source: 'operator-console',
            requestedAt: new Date().toISOString(),
          },
        }),
      });
    } finally {
      setSubmittingJob(false);
    }
  }

  async function handleEnqueueBatch() {
    setSubmittingJob(true);
    try {
      await fetch('/api/jobs/batch', { method: 'POST' });
    } finally {
      setSubmittingJob(false);
    }
  }

  async function handleRetryDeadLetter(jobId: string) {
    await fetch(`/api/jobs/${jobId}/retry`, { method: 'POST' });
  }

  async function handleClearCompleted() {
    await fetch('/api/jobs/completed', { method: 'DELETE' });
  }

  async function handleDeleteCacheKey(key: string) {
    setCacheNotice(null);
    const resp = await fetch(
      `/api/cache/key?key=${encodeURIComponent(key)}`,
      { method: 'DELETE' },
    );
    if (resp.ok) {
      setCacheNotice(`Ключ ${key} удалён (DEL). Следующий запрос вызовет Cache MISS.`);
    }
  }

  async function handleFlushCache() {
    setCacheNotice(null);
    const resp = await fetch('/api/cache/flush', { method: 'POST' });
    const data = (await resp.json()) as { cleared?: number };
    setCacheNotice(`Выполнен FLUSHALL: очищено ключей — ${data.cleared ?? 0}.`);
  }

  function renderJobStatus(job: BackgroundJob) {
    if (job.status === 'completed') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-emerald-700">
          <CheckCircle2 className="w-3.5 h-3.5" />
          Выполнена
        </span>
      );
    }
    if (job.status === 'processing') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
          <Loader2 className="w-3.5 h-3.5 animate-spin" />
          В работе ({job.progress}%)
        </span>
      );
    }
    if (job.status === 'retry_wait') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-amber-700">
          <Clock className="w-3.5 h-3.5" />
          Ожидание повтора
        </span>
      );
    }
    if (job.status === 'dead_letter') {
      return (
        <span className="inline-flex items-center gap-1.5 text-xs font-medium text-red-700">
          <AlertTriangle className="w-3.5 h-3.5" />
          Dead-Letter Queue
        </span>
      );
    }
    return <span className="text-xs font-medium text-slate-600">В очереди</span>;
  }

  return (
    <div className="space-y-10">
      {/* Section 1: Background Job Queue */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h1 className="text-2xl font-semibold tracking-tight text-slate-900">
              Очередь фоновых задач и Redis-кэш
            </h1>
            <p className="text-sm text-slate-500 mt-1">
              Асинхронный воркер с повторами по экспоненциальному backoff (2с → 4с) и Dead-Letter Queue
            </p>
          </div>

          <button
            type="button"
            onClick={handleClearCompleted}
            className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-700 hover:bg-slate-50 transition-colors whitespace-nowrap"
          >
            Очистить завершённые
          </button>
        </div>

        {snapshot.analyticsSummary && (
          <div className="bg-white border border-slate-200 rounded-xl p-5 grid grid-cols-2 sm:grid-cols-4 gap-4">
            <div>
              <p className="text-xs text-slate-500">Аналитика из Redis · Оплачено</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                {snapshot.analyticsSummary.paidCount} заказов
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Оборот GMV (USD)</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                ${snapshot.analyticsSummary.gmvUsd.toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Средний чек</p>
              <p className="text-lg font-semibold font-mono tabular-nums text-slate-900 mt-0.5">
                ${snapshot.analyticsSummary.avgOrderUsd.toFixed(2)}
              </p>
            </div>
            <div>
              <p className="text-xs text-slate-500">Ведущий хаб</p>
              <p className="text-lg font-semibold text-slate-900 mt-0.5">
                {snapshot.analyticsSummary.topHub}
              </p>
            </div>
          </div>
        )}

        <form
          onSubmit={handleEnqueueJob}
          className="bg-white border border-slate-200 rounded-xl p-5 flex flex-wrap items-center justify-between gap-4"
        >
          <div className="flex flex-wrap items-center gap-4">
            <div>
              <label
                htmlFor="job-type-select"
                className="block text-xs font-medium text-slate-500 mb-1"
              >
                Тип фоновой задачи
              </label>
              <select
                id="job-type-select"
                value={selectedJobType}
                onChange={(e) => setSelectedJobType(e.target.value as JobType)}
                className="px-3 py-2 text-sm rounded-lg border border-slate-200 bg-white focus:outline-none focus:ring-2 focus:ring-blue-600"
              >
                <option value="analytics.daily_rollup">
                  analytics.daily_rollup — Агрегация аналитики в Redis
                </option>
                <option value="email.order_confirmation">
                  email.order_confirmation — Отправка e-mail квитанции
                </option>
                <option value="webhook.merchant_notify">
                  webhook.merchant_notify — Исходящий webhook партнёру
                </option>
              </select>
            </div>

            <label className="inline-flex items-center gap-2 text-sm text-slate-700 pt-4 cursor-pointer">
              <input
                type="checkbox"
                checked={simulateFailure}
                onChange={(e) => setSimulateFailure(e.target.checked)}
                className="rounded border-slate-300 text-blue-700 focus:ring-blue-600"
              />
              Смоделировать сбой шлюза (проверка Retry + DLQ)
            </label>
          </div>

          <div className="flex flex-wrap items-center gap-2">
            <button
              type="button"
              disabled={submittingJob}
              onClick={handleEnqueueBatch}
              className="px-3.5 py-2 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              Пакет из 5 задач (4 OK + 1 Retry)
            </button>
            <button
              type="submit"
              disabled={submittingJob}
              className="inline-flex items-center gap-2 px-4 py-2 rounded-lg bg-slate-900 text-white text-sm font-medium hover:bg-slate-800 disabled:opacity-50 transition-colors whitespace-nowrap"
            >
              <Play className="w-4 h-4" />
              Поставить в очередь
            </button>
          </div>
        </form>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {snapshot.jobs.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              Очередь пуста. Запустите задачу выше, оплатите заказ на витрине или загрузите файл в S3.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">ID / Тип</th>
                    <th className="py-3 px-4">Статус</th>
                    <th className="py-3 px-4 text-right">Попытки</th>
                    <th className="py-3 px-4">Результат или ошибка</th>
                    <th className="py-3 px-4 text-right">Время</th>
                    <th className="py-3 px-4 text-right">Действие</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {snapshot.jobs.map((job) => (
                    <tr key={job.id} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4">
                        <div className="font-mono font-medium text-slate-900">
                          {job.type}
                        </div>
                        <div className="font-mono text-slate-400">{job.id}</div>
                      </td>
                      <td className="py-3 px-4">
                        <div className="space-y-1.5">
                          {renderJobStatus(job)}
                          {job.status === 'processing' && (
                            <div className="w-28 h-1.5 bg-slate-100 rounded-full overflow-hidden">
                              <div
                                className="h-full bg-blue-600 transition-all duration-200"
                                style={{ width: `${job.progress}%` }}
                              />
                            </div>
                          )}
                        </div>
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {job.attempts} / {job.maxAttempts}
                      </td>
                      <td className="py-3 px-4 max-w-sm">
                        {job.lastError ? (
                          <span className="text-red-700">{job.lastError}</span>
                        ) : (
                          <span className="text-slate-600">
                            {job.resultSummary ?? job.label}
                          </span>
                        )}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                        {job.durationMs ? `${job.durationMs} мс` : formatTime(job.createdAt)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        {job.status === 'dead_letter' && (
                          <button
                            type="button"
                            onClick={() => handleRetryDeadLetter(job.id)}
                            className="inline-flex items-center gap-1 px-2.5 py-1 rounded border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-100 whitespace-nowrap"
                          >
                            <RotateCcw className="w-3 h-3" />
                            Повторить из DLQ
                          </button>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Section 2: Redis Cache Inspector */}
      <section className="space-y-5">
        <div className="flex flex-wrap items-end justify-between gap-4 border-b border-slate-200 pb-4">
          <div>
            <h2 className="text-xl font-semibold tracking-tight text-slate-900">
              Инспектор Redis-кэша
            </h2>
            <p className="text-sm text-slate-500 mt-1">
              Хранение каталога, курсов валют, погоды хабов и аналитики с автоматическим TTL и сбросом при мутациях
            </p>
          </div>
          <button
            type="button"
            onClick={handleFlushCache}
            className="inline-flex items-center gap-1.5 px-3.5 py-2 rounded-lg border border-red-200 bg-white text-xs font-medium text-red-700 hover:bg-red-50 transition-colors whitespace-nowrap"
          >
            <Trash2 className="w-3.5 h-3.5" />
            Очистить весь кэш (FLUSHALL)
          </button>
        </div>

        {cacheNotice && (
          <div className="p-3.5 rounded-lg border border-slate-200 bg-white text-xs text-slate-700">
            {cacheNotice}
          </div>
        )}

        <div className="grid grid-cols-2 sm:grid-cols-4 gap-4">
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Cache Hits</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-emerald-700 mt-1">
              {snapshot.cache.stats.hits}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Cache Misses</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-amber-700 mt-1">
              {snapshot.cache.stats.misses}
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Эффективность (Hit Rate)</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {snapshot.cache.stats.hitRatePct.toFixed(1)}%
            </p>
          </div>
          <div className="bg-white border border-slate-200 rounded-xl p-4">
            <p className="text-xs text-slate-500">Память ключей</p>
            <p className="text-xl font-semibold font-mono tabular-nums text-slate-900 mt-1">
              {formatBytes(snapshot.cache.stats.memoryBytes)}
            </p>
          </div>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl overflow-hidden">
          {snapshot.cache.keys.length === 0 ? (
            <div className="px-6 py-10 text-center text-xs text-slate-500">
              В кэше нет активных ключей. Выполните запрос к каталогу или внешним API.
            </div>
          ) : (
            <div className="overflow-x-auto">
              <table className="w-full text-left border-collapse">
                <thead>
                  <tr className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                    <th className="py-3 px-4">Ключ Redis</th>
                    <th className="py-3 px-4">Пространство</th>
                    <th className="py-3 px-4 text-right">TTL (остаток)</th>
                    <th className="py-3 px-4 text-right">Чтений (Hits)</th>
                    <th className="py-3 px-4 text-right">Размер</th>
                    <th className="py-3 px-4 text-right">Инвалидация</th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-slate-100 text-xs">
                  {snapshot.cache.keys.map((item) => (
                    <tr key={item.key} className="hover:bg-slate-50/70">
                      <td className="py-3 px-4 font-mono font-medium text-slate-900">
                        {item.key}
                      </td>
                      <td className="py-3 px-4 text-slate-600">
                        {item.namespace}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-800">
                        {item.ttlRemainingSec}с / {item.ttlTotalSec}с
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-700">
                        {item.hits}
                      </td>
                      <td className="py-3 px-4 text-right font-mono tabular-nums text-slate-500">
                        {formatBytes(item.sizeBytes)}
                      </td>
                      <td className="py-3 px-4 text-right">
                        <button
                          type="button"
                          onClick={() => handleDeleteCacheKey(item.key)}
                          className="px-2.5 py-1 rounded border border-slate-200 text-xs font-medium text-slate-700 hover:bg-slate-100"
                        >
                          DEL
                        </button>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </div>
      </section>

      {/* Section 3: Scheduled Cron Tasks */}
      <section className="space-y-4">
        <div className="border-b border-slate-200 pb-3">
          <h2 className="text-xl font-semibold tracking-tight text-slate-900">
            Периодический планировщик (Cron)
          </h2>
          <p className="text-sm text-slate-500 mt-1">
            Автоматические регламентные задания прогрева Redis-кэша и пересчёта аналитики
          </p>
        </div>

        <div className="bg-white border border-slate-200 rounded-xl divide-y divide-slate-100">
          {snapshot.scheduledTasks.map((task) => (
            <div
              key={task.id}
              className="px-6 py-4 flex flex-wrap items-center justify-between gap-4 text-xs"
            >
              <div className="space-y-0.5">
                <div className="font-medium text-sm text-slate-900">
                  {task.name}
                </div>
                <div className="text-slate-500">
                  <span className="font-mono">{task.intervalLabel}</span>
                  <span className="mx-2">·</span>
                  <span>Запусков: {task.runCount}</span>
                  <span className="mx-2">·</span>
                  <span>
                    {task.lastRunAt
                      ? `Последний: ${formatTime(task.lastRunAt)} (${task.lastSummary})`
                      : task.lastSummary}
                  </span>
                </div>
              </div>

              <button
                type="button"
                onClick={() =>
                  void fetch(`/api/scheduler/${task.id}/run`, { method: 'POST' })
                }
                className="inline-flex items-center gap-1.5 px-3 py-1.5 rounded-lg border border-slate-200 bg-white text-xs font-medium text-slate-800 hover:bg-slate-50 whitespace-nowrap"
              >
                <Play className="w-3.5 h-3.5" />
                Запустить сейчас
              </button>
            </div>
          ))}
        </div>
      </section>
    </div>
  );
}
