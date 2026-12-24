import { test } from 'node:test';
import assert from 'node:assert/strict';
import { mkdtempSync, rmSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import 'tsx/esm';

test('sandbox delivery and recovery', async t => {
  const cwd = process.cwd();
  const dir = mkdtempSync(join(tmpdir(), 'syncflow-'));
  process.chdir(dir);
  t.after(async () => {
    process.chdir(cwd);
    await new Promise(resolve => setTimeout(resolve, 100));
    rmSync(dir, { recursive: true, force: true });
  });
  const { buildSignedStripeWebhook: sign, verifyAndProcessStripeWebhook: receive } =
    await import('../server/payments.ts');
  const { appStore } = await import('../server/store.ts');
  const { jobQueue } = await import('../server/queue.ts');
  const state = appStore.getState();
  const product = state.products[0];
  const stock = product.stock;
  const order = {
    id: 'order-1', paymentIntentId: 'pi_test', status: 'requires_payment',
    currency: 'USD', displayAmount: 10, customerEmail: 'test@example.org',
    items: [{ productId: product.id, quantity: 2 }],
  };
  state.orders.push(order);
  const send = (eventType, eventId, options = {}) => {
    const signed = sign({ eventType, eventId, order, ...options });
    return receive(Buffer.from(signed.rawBody), signed.signatureHeader);
  };
  const success = 'payment_intent.succeeded';
  const refund = 'charge.refunded';

  await t.test('invalid requests leave stock and event IDs untouched', () => {
    assert.equal(receive(Buffer.from('null'), '').httpStatus, 400);
    assert.equal(send(success, 'a', { tamperSignature: true }).httpStatus, 400);
    assert.equal(send(success, 'a', { order: { ...order, id: 'wrong' } }).httpStatus, 409);
    assert.equal(send(refund, 'r').httpStatus, 409);
    assert.deepEqual(state.processedWebhookIds, []);
    assert.equal(product.stock, stock);
  });
  await t.test('replay and delayed failure do not repeat fulfillment', () => {
    assert.equal(send(success, 'a').httpStatus, 200);
    assert.equal(send(success, 'a').body.duplicate, true);
    send('payment_intent.payment_failed', 'late');
    send(success, 'b');
    assert.equal(order.status, 'paid');
    assert.equal(state.jobs.length, 3);
    assert.equal(product.stock, stock - 2);
  });
  await t.test('durable ID survives eviction and a fresh process', async () => {
    const { execFileSync } = await import('node:child_process');
    const { createRequire } = await import('node:module');
    const loader = createRequire(import.meta.url).resolve('tsx/esm');
    state.processedWebhookIds.length = 0;
    appStore.notify();
    const store = new URL('../server/store.ts', import.meta.url).href;
    const output = execFileSync(process.execPath, ['--import', loader, '--input-type=module', '-e',
      `import { appStore } from '${store}';
       console.log(JSON.stringify([appStore.hasEvent('a'), appStore.getState().jobs.length]))`],
      {encoding:'utf8'});
    assert.deepEqual(JSON.parse(output), [true, 3]);
    assert.equal(send(success, 'a').body.duplicate, true);
  });
  await t.test('refund can be retried but is terminal', () => {
    assert.equal(send(refund, 'r').httpStatus, 200);
    send(refund, 'r2');
    send(success, 'c');
    assert.equal(order.status, 'refunded');
    assert.equal(state.jobs.length, 4);
    assert.equal(product.stock, stock - 2);
  });
  await t.test('failed worker backs off, stops, then recovers on manual retry', async () => {
    state.jobs.length = 0;
    const job = jobQueue.enqueue({ type: 'analytics.daily_rollup', payload: {}, simulateFailure: true, maxAttempts: 2 });
    await jobQueue.runNext();
    assert.equal(job.status, 'retry_wait');
    await jobQueue.runNext();
    assert.equal(job.attempts, 1);
    job.nextRunAt = new Date(0).toISOString();
    await jobQueue.runNext();
    assert.equal(job.status, 'dead_letter');
    assert.equal(jobQueue.retryDeadLetter(job.id), job);
    assert.equal(jobQueue.retryDeadLetter(job.id), null);
    await jobQueue.runNext();
    assert.equal(job.status, 'completed');
  });
  await t.test('history cap never drops pending work', () => {
    for (let i = 0; i < 65; i++) jobQueue.enqueue({ type: 'analytics.daily_rollup', payload: { i } });
    assert.equal(state.jobs.length, 65);
    assert.equal(state.jobs.at(-1).payload.i, 0);
  });
});
