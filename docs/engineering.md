# SyncFlow Hub · One fulfillment per payment

A retry can carry the original event ID. A delayed failure can arrive with a new ID after a successful payment. Tracking event IDs alone only handles the first case.

## Two decisions

[The payment handler](../server/payments.ts) checks a signed sandbox payload and looks for a previously accepted ID. For a new delivery, it matches the payment intent and any supplied order reference. Conflicting references return 409 without consuming the ID.

| Incoming event | Current state | Effect |
| --- | --- | --- |
| Success | Awaiting payment or failed | Mark paid, adjust stock, enqueue confirmation, invoice and analytics |
| Failure | Paid or refunded | Preserve state |
| Refund | Awaiting payment or failed | Return 409 so delivery can be retried |
| Refund | Paid | Mark refunded and enqueue one notification |
| Success or repeated refund | Refunded | Preserve state and stock |

## Recovery under load

[The queue](../server/queue.ts) retries a failed job after two seconds, then four seconds at the default three-attempt limit. Exhausted work is retained for manual recovery. The 60-entry history target only removes completed jobs. A burst of 65 waiting jobs therefore keeps all 65, at the cost of higher memory use.

## Reproduce it

```sh
npm ci
node --test tests/payments.test.mjs
```

[The suite](../tests/payments.test.mjs) signs local fixtures, replays them, changes delivery order and exercises a worker through failure, backoff, manual retry and completion. It uses temporary storage and makes no payment requests.

## Boundary

The SQLite ledger keeps event IDs after the 200-entry in-memory history rolls over. A fresh-process test verifies that IDs and jobs survive restart. The worker and server share one process. An external delivery could still be repeated after a crash, so a real recipient would need idempotent delivery keys. The static preview does not run the worker.
