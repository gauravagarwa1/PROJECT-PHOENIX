/**
 * REVIEW-ONLY SCRIPT: Causal Fault-Tolerant Transactional Outbox Worker
 * File: docs/phase2-review-sql/scripts/drain-outbox-worker.ts
 * Status: UNEXECUTED REVIEW ARTIFACT (Supports single-flight aggregate locking,
 *         atomic projection+checkpoint commit, exhaustive ops, retries, dead-letter replay & reconciliation)
 */

import crypto from 'node:crypto';
import { createClient, type SupabaseClient } from '@supabase/supabase-js';
import { assertStagingMigrationEnv, redactSensitiveForLog } from './staging-env-guard';

export type OutboxOperation = 'upsert' | 'delete' | 'withdraw_consent' | 'verify_dob' | 'snapshot_sync';

export interface OutboxEventRecord {
  id: string;
  sequence_no: number;
  idempotency_key: string;
  aggregate_type: string;
  aggregate_id: string;
  aggregate_version: number;
  operation: string;
  payload: Record<string, unknown>;
  status: 'pending' | 'processing' | 'retry_scheduled' | 'processed' | 'dead_letter';
  attempt_count: number;
  next_attempt_at: string;
  locked_at?: string | null;
  locked_by?: string | null;
  lease_token?: string | null;
  last_error?: string | null;
  created_at: string;
}

export function createUniqueWorkerId(pid = process.pid): string {
  return `worker_${pid}_${crypto.randomUUID()}`;
}

export interface DrainMetrics {
  reclaimedLocks: number;
  claimed: number;
  processed: number;
  staleSkipped: number;
  retried: number;
  deadLettered: number;
}

export interface OutboxHealthReport {
  pendingCount: number;
  retryScheduledCount: number;
  processingCount: number;
  staleProcessingCount: number;
  deadLetterCount: number;
  causalVersionGapCount: number;
}

export class UnsupportedOutboxOperationError extends Error {
  constructor(operation: string) {
    super(`Unsupported outbox operation: ${operation}`);
    this.name = 'UnsupportedOutboxOperationError';
  }
}

export class MissingPredecessorOutboxError extends Error {
  constructor(aggregateKey: string, expectedVersion: number, actualVersion: number) {
    super(`Missing predecessor version for ${aggregateKey}: expected ${expectedVersion}, got ${actualVersion}`);
    this.name = 'MissingPredecessorOutboxError';
  }
}

export class WorkerLeaseLostError extends Error {
  constructor(workerId: string) {
    super(`Outbox lease expired or owned by another worker (caller=${workerId})`);
    this.name = 'WorkerLeaseLostError';
  }
}

export function shouldApplyOutboxEvent(
  eventVersion: number,
  lastProjectedVersion: number
): 'apply_next' | 'skip_stale_or_duplicate' | 'missing_predecessor' {
  if (!Number.isFinite(eventVersion) || eventVersion <= 0) {
    throw new Error(`Invalid aggregate_version: ${eventVersion}`);
  }
  if (eventVersion <= lastProjectedVersion) return 'skip_stale_or_duplicate';
  if (eventVersion === lastProjectedVersion + 1) return 'apply_next';
  return 'missing_predecessor';
}

export interface OutboxWorkerAdapter {
  reclaimStaleLocks(staleAfterMs: number, expectedLeaseToken?: string): Promise<number>;
  claimBatch(workerId: string, limit: number): Promise<OutboxEventRecord[]>;
  applyEventAtomic(
    event: OutboxEventRecord,
    workerId: string,
    leaseToken: string
  ): Promise<'processed' | 'skipped_stale_or_duplicate'>;
  markEventFailed(
    eventId: string,
    workerId: string,
    leaseToken: string,
    errorMessage: string
  ): Promise<'retry_scheduled' | 'dead_letter'>;
  replayDeadLetter(eventId: string, actorAccountId: string, reason: string): Promise<void>;
  reconcileOutboxState(): Promise<OutboxHealthReport>;
}

/**
 * Exhaustive client-side operation dispatcher validating every supported operation BEFORE DB/standby mutation.
 * In production PostgreSQL, M4's `apply_outbox_event_atomic` executes the matching atomic SQL transaction.
 */
export function validateOutboxOperation(operation: string): OutboxOperation {
  switch (operation) {
    case 'upsert':
    case 'delete':
    case 'withdraw_consent':
    case 'verify_dob':
    case 'snapshot_sync':
      return operation;
    default:
      throw new UnsupportedOutboxOperationError(operation);
  }
}

export async function drainOutboxBatch(
  adapter: OutboxWorkerAdapter,
  workerId = createUniqueWorkerId(),
  batchSize = 50
): Promise<DrainMetrics> {
  const metrics: DrainMetrics = {
    reclaimedLocks: 0,
    claimed: 0,
    processed: 0,
    staleSkipped: 0,
    retried: 0,
    deadLettered: 0,
  };

  metrics.reclaimedLocks = await adapter.reclaimStaleLocks(5 * 60 * 1000);
  const batch = await adapter.claimBatch(workerId, batchSize);
  metrics.claimed = batch.length;

  for (const event of batch) {
    const leaseToken = event.lease_token;
    if (!leaseToken) {
      throw new WorkerLeaseLostError(workerId);
    }
    try {
      validateOutboxOperation(event.operation);
      // Enforces CSPRNG lease_token fencing, causal version = cp+1, and atomic target/standby commit
      const outcome = await adapter.applyEventAtomic(event, workerId, leaseToken);
      if (outcome === 'skipped_stale_or_duplicate') {
        metrics.staleSkipped += 1;
      } else {
        metrics.processed += 1;
      }
    } catch (err) {
      if (err instanceof WorkerLeaseLostError) {
        // Stale worker MUST NOT release or corrupt another worker's active lease
        continue;
      }
      const msg = err instanceof Error ? err.message : String(err);
      try {
        const nextStatus = await adapter.markEventFailed(event.id, workerId, leaseToken, msg);
        if (nextStatus === 'dead_letter') metrics.deadLettered += 1;
        else metrics.retried += 1;
      } catch {
        // Ignore lease-token mismatch if another worker reclaimed the expired lease
      }
    }
  }

  return metrics;
}

export function createSupabaseOutboxAdapter(supabase: SupabaseClient): OutboxWorkerAdapter {
  return {
    async reclaimStaleLocks(staleAfterMs, expectedLeaseToken) {
      const secs = Math.max(1, Math.round(staleAfterMs / 1000));
      const { data, error } = await supabase.rpc('reclaim_stale_outbox_locks', {
        p_stale_after: `${secs} seconds`,
        p_expected_lease_token: expectedLeaseToken ?? null,
      });
      if (error) throw new Error(error.message);
      return Number(data ?? 0);
    },
    async claimBatch(workerId, limit) {
      const { data, error } = await supabase.rpc('claim_outbox_batch', {
        p_worker_id: workerId,
        p_limit: limit,
      });
      if (error) throw new Error(error.message);
      return (Array.isArray(data) ? data : []) as OutboxEventRecord[];
    },
    async applyEventAtomic(event, workerId, leaseToken) {
      const { data, error } = await supabase.rpc('apply_outbox_event_atomic', {
        p_event_id: event.id,
        p_worker_id: workerId,
        p_lease_token: leaseToken,
      });
      if (error) {
        if (error.message?.includes('lease token lost')) throw new WorkerLeaseLostError(workerId);
        throw new Error(error.message);
      }
      if (data === 'skipped_stale_or_duplicate') return 'skipped_stale_or_duplicate';
      if (data === 'processed') return 'processed';
      throw new Error(`Unexpected apply_outbox_event_atomic result: ${String(data)}`);
    },
    async markEventFailed(eventId, workerId, leaseToken, errorMessage) {
      const { data, error } = await supabase.rpc('mark_outbox_event_result', {
        p_event_id: eventId,
        p_worker_id: workerId,
        p_lease_token: leaseToken,
        p_success: false,
        p_error_message: errorMessage,
      });
      if (error) {
        if (error.message?.includes('lease token mismatch')) throw new WorkerLeaseLostError(workerId);
        throw new Error(error.message);
      }
      return data === 'dead_letter' ? 'dead_letter' : 'retry_scheduled';
    },
    async replayDeadLetter(eventId, actorAccountId, reason) {
      const { error } = await supabase.rpc('replay_dead_letter_outbox_event', {
        p_event_id: eventId,
        p_actor_account_id: actorAccountId,
        p_reason: reason,
      });
      if (error) throw new Error(error.message);
    },
    async reconcileOutboxState() {
      const { data, error } = await supabase.rpc('reconcile_outbox_state');
      if (error) throw new Error(error.message);
      const raw = (data ?? {}) as Record<string, number>;
      return {
        pendingCount: Number(raw.pending_count ?? 0),
        retryScheduledCount: Number(raw.retry_scheduled_count ?? 0),
        processingCount: Number(raw.processing_count ?? 0),
        staleProcessingCount: Number(raw.stale_processing_count ?? 0),
        deadLetterCount: Number(raw.dead_letter_count ?? 0),
        causalVersionGapCount: Number(raw.causal_version_gap_count ?? 0),
      };
    },
  };
}

const isCli =
  typeof process !== 'undefined' &&
  Array.isArray(process.argv) &&
  process.argv[1]?.replace(/\\/g, '/').endsWith('drain-outbox-worker.ts');

if (isCli) {
  const explicitConfirm = process.argv.includes('--confirm-staging');
  try {
    const envCheck = assertStagingMigrationEnv(process.env, {
      operation: 'drain-outbox-worker',
      requiresWriteConfirmation: true,
      explicitConfirmFlag: explicitConfirm,
    });
    const client = createClient(envCheck.supabaseUrl, envCheck.serviceRoleKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    const adapter = createSupabaseOutboxAdapter(client);
    drainOutboxBatch(adapter)
      .then(async (metrics) => {
        const health = await adapter.reconcileOutboxState();
        console.log(JSON.stringify(redactSensitiveForLog({ metrics, health }), null, 2));
      })
      .catch((err) => {
        console.error('Outbox drain failed:', err instanceof Error ? err.message : String(err));
        process.exit(1);
      });
  } catch (err) {
    console.error(err instanceof Error ? err.message : String(err));
    process.exit(1);
  }
}
