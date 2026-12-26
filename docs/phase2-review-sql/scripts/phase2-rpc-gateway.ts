/**
 * REVIEW-ONLY SERVER GATEWAY: Verified Session & Ownership Checks Before service_role RPC Calls
 * File: docs/phase2-review-sql/scripts/phase2-rpc-gateway.ts
 * Status: UNEXECUTED REVIEW ARTIFACT (Never trusts caller-supplied account IDs)
 */

import { verifySessionToken } from '../../../src/lib/auth';

export class RpcAuthorizationError extends Error {
  readonly code: number;
  constructor(message: string, code = 403) {
    super(message);
    this.name = 'RpcAuthorizationError';
    this.code = code;
  }
}

export interface ServerSessionContext {
  accountId: string;
  role: 'student' | 'teacher' | 'parent' | 'counsellor' | 'admin' | 'recruiter';
  institutionId: string | null;
  companyId?: string | null;
  isActive: boolean;
  isPlatformAdmin: boolean;
  canReplayOutbox: boolean;
  canCommitGlobalRollback: boolean;
  sessionGeneration: number;
}

export interface RedactedRecruiterApplicationViewRow {
  visible_application_id: string | null;
  company_id: string;
  job_id: string;
  visible_candidate_id: string | null;
  status: string;
  visible_created_at: string | null;
  submitted_month: string | null;
  visible_updated_at: string | null;
  is_profile_visible: boolean;
  candidate_display_label: string;
  visible_skills: unknown[];
  visible_portfolio_slug: string | null;
  visible_match_score: number | null;
  visible_cover_note: string;
}

export interface Phase2RpcGatewayBackend {
  isSessionRevoked(jti: string): Promise<boolean>;
  loadActiveAccountById(accountId: string): Promise<ServerSessionContext | null>;
  loadStudentOwnership(studentId: string): Promise<{
    studentId: string;
    studentAccountId: string | null;
    institutionId: string;
  } | null>;
  isActiveVerifiedGuardian(parentAccountId: string, studentId: string, institutionId: string): Promise<boolean>;
  callRedeemExistingParentRpc(params: {
    parentAccountId: string;
    studentEmail: string;
    inviteCodeHash: string;
  }): Promise<Record<string, unknown>>;
  callWithdrawConsentRpc(params: {
    studentId: string;
    verifiedActorAccountId: string;
    ipHash: string | null;
    reason: string;
  }): Promise<Record<string, unknown>>;
  callGrantConsentRpc(params: {
    studentId: string;
    verifiedActorAccountId: string;
    ipHash: string | null;
  }): Promise<Record<string, unknown>>;
  callReplayDeadLetterRpc(params: {
    eventId: string;
    verifiedOperatorAccountId: string;
    reason: string;
  }): Promise<Record<string, unknown>>;
  callCommitReverseProjectionRpc(params: {
    expectedRevision: number;
    targetRevision: number;
    phoenixPayload: Record<string, unknown>;
    guardianArchive: unknown[];
    studentArchive: unknown[];
    verifiedOperatorAccountId: string;
    reason: string;
  }): Promise<Record<string, unknown>>;
  queryRedactedRecruiterApplications(companyId: string): Promise<RedactedRecruiterApplicationViewRow[]>;
  queryRedactedRecruiterInterviews?(companyId: string): Promise<RedactedRecruiterInterviewViewRow[]>;
}

export interface RedactedRecruiterInterviewViewRow {
  visible_interview_id: string | null;
  company_id: string;
  visible_application_id: string | null;
  job_id: string;
  visible_candidate_id: string | null;
  visible_scheduled_at: string | null;
  mode: string | null;
  visible_interviewer: string | null;
  status: string;
  visible_meeting_url: string | null;
  visible_notes: string;
  is_profile_visible: boolean;
  candidate_display_label: string;
}

/**
 * Resolves the caller strictly from a verified HMAC session token + live database account record,
 * ignoring any untrusted account ID passed in request bodies.
 */
export async function authenticateServerSessionForRpc(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend
): Promise<ServerSessionContext> {
  const payload = verifySessionToken(sessionToken);
  if (!payload) {
    throw new RpcAuthorizationError('Valid authenticated server session required', 401);
  }
  if (await backend.isSessionRevoked(payload.jti)) {
    throw new RpcAuthorizationError('Session has been revoked', 401);
  }
  const dbAccount = await backend.loadActiveAccountById(payload.accountId);
  if (!dbAccount || !dbAccount.isActive) {
    throw new RpcAuthorizationError('Account is inactive or missing', 403);
  }
  if ((payload.gen ?? 0) !== dbAccount.sessionGeneration) {
    throw new RpcAuthorizationError('Session generation invalidated after password reset', 401);
  }
  return dbAccount;
}

export async function redeemGuardianInviteAuthenticated(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend,
  input: { studentEmail: string; inviteCodeHash: string; untrustedClaimedParentId?: string }
) {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  if (actor.role !== 'parent') {
    throw new RpcAuthorizationError('Only verified parent accounts may redeem additional guardian invites', 403);
  }
  // Strictly uses authenticated session actor.accountId, ignoring any untrustedClaimedParentId
  return backend.callRedeemExistingParentRpc({
    parentAccountId: actor.accountId,
    studentEmail: input.studentEmail,
    inviteCodeHash: input.inviteCodeHash,
  });
}

export async function withdrawConsentAuthenticated(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend,
  input: { studentId: string; ipHash?: string; reason?: string; untrustedActorAccountId?: string }
) {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  const target = await backend.loadStudentOwnership(input.studentId);
  if (!target) {
    throw new RpcAuthorizationError('Student not found', 404);
  }

  const isSelf = Boolean(target.studentAccountId) && target.studentAccountId === actor.accountId;
  const isLinkedGuardian =
    actor.role === 'parent' &&
    (await backend.isActiveVerifiedGuardian(actor.accountId, target.studentId, target.institutionId));
  const isSameInstAdmin =
    actor.role === 'admin' && actor.institutionId !== null && actor.institutionId === target.institutionId;

  if (!isSelf && !isLinkedGuardian && !isSameInstAdmin && !actor.isPlatformAdmin) {
    throw new RpcAuthorizationError('Forbidden: caller lacks ownership or institutional authority for consent withdrawal', 403);
  }

  return backend.callWithdrawConsentRpc({
    studentId: target.studentId,
    verifiedActorAccountId: actor.accountId,
    ipHash: input.ipHash ?? null,
    reason: input.reason?.trim() || 'User consent withdrawal',
  });
}

export async function grantConsentAuthenticated(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend,
  input: { studentId: string; ipHash?: string }
) {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  const target = await backend.loadStudentOwnership(input.studentId);
  if (!target) {
    throw new RpcAuthorizationError('Student not found', 404);
  }
  if (!target.studentAccountId || target.studentAccountId !== actor.accountId || actor.role !== 'student') {
    throw new RpcAuthorizationError('Forbidden: only the owning student account may grant recruiter discovery consent', 403);
  }

  return backend.callGrantConsentRpc({
    studentId: target.studentId,
    verifiedActorAccountId: actor.accountId,
    ipHash: input.ipHash ?? null,
  });
}

export async function replayDeadLetterAuthenticated(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend,
  input: { eventId: string; reason: string; untrustedOperatorId?: string }
) {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  // Ordinary institution admins DENIED: requires active platform_admins with canReplayOutbox
  if (!actor.isPlatformAdmin || !actor.canReplayOutbox) {
    throw new RpcAuthorizationError(
      'Forbidden: platform_admins with can_replay_outbox privilege required for global dead-letter replay',
      403
    );
  }
  if (!input.reason || input.reason.trim().length < 5) {
    throw new RpcAuthorizationError('Audit reason (>= 5 chars) required for dead-letter replay', 400);
  }
  return backend.callReplayDeadLetterRpc({
    eventId: input.eventId,
    verifiedOperatorAccountId: actor.accountId,
    reason: input.reason.trim(),
  });
}

export async function commitReverseProjectionAuthenticated(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend,
  input: {
    expectedRevision: number;
    targetRevision: number;
    phoenixPayload: Record<string, unknown>;
    guardianArchive: unknown[];
    studentArchive: unknown[];
    reason: string;
    untrustedOperatorId?: string;
  }
) {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  // Ordinary institution admins DENIED: requires active platform_admins with canCommitGlobalRollback
  if (!actor.isPlatformAdmin || !actor.canCommitGlobalRollback) {
    throw new RpcAuthorizationError(
      'Forbidden: platform_admins with can_commit_global_rollback privilege required for global reverse projection',
      403
    );
  }
  if (!input.reason || input.reason.trim().length < 5) {
    throw new RpcAuthorizationError('Audit reason (>= 5 chars) required for global reverse projection', 400);
  }
  return backend.callCommitReverseProjectionRpc({
    expectedRevision: input.expectedRevision,
    targetRevision: input.targetRevision,
    phoenixPayload: input.phoenixPayload,
    guardianArchive: input.guardianArchive,
    studentArchive: input.studentArchive,
    verifiedOperatorAccountId: actor.accountId,
    reason: input.reason.trim(),
  });
}

export async function listRecruiterApplicationsApiDto(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend
): Promise<RedactedRecruiterApplicationViewRow[]> {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  if (actor.role !== 'recruiter' || !actor.companyId) {
    throw new RpcAuthorizationError('Forbidden: active company recruiter session required', 403);
  }
  // Reads strictly from redacted company-scoped view, guaranteeing withdrawn rows return masked status/IDs
  const rows = await backend.queryRedactedRecruiterApplications(actor.companyId);
  return rows.map((r) =>
    r.is_profile_visible
      ? r
      : {
          visible_application_id: null,
          company_id: r.company_id,
          job_id: r.job_id,
          visible_candidate_id: null,
          status: 'Consent Withdrawn',
          visible_created_at: null,
          submitted_month: null,
          visible_updated_at: null,
          is_profile_visible: false,
          candidate_display_label: 'Consent Withdrawn',
          visible_skills: [],
          visible_portfolio_slug: null,
          visible_match_score: null,
          visible_cover_note: '[Redacted — Consent Withdrawn]',
        }
  );
}

export async function listRecruiterInterviewsApiDto(
  sessionToken: string | undefined,
  backend: Phase2RpcGatewayBackend
): Promise<RedactedRecruiterInterviewViewRow[]> {
  const actor = await authenticateServerSessionForRpc(sessionToken, backend);
  if (actor.role !== 'recruiter' || !actor.companyId || !backend.queryRedactedRecruiterInterviews) {
    throw new RpcAuthorizationError('Forbidden: active company recruiter session required', 403);
  }
  const rows = await backend.queryRedactedRecruiterInterviews(actor.companyId);
  return rows.map((r) =>
    r.is_profile_visible
      ? r
      : {
          visible_interview_id: null,
          company_id: r.company_id,
          visible_application_id: null,
          job_id: r.job_id,
          visible_candidate_id: null,
          visible_scheduled_at: null,
          mode: null,
          visible_interviewer: null,
          status: 'Consent Withdrawn',
          visible_meeting_url: null,
          visible_notes: '[Redacted — Consent Withdrawn]',
          is_profile_visible: false,
          candidate_display_label: 'Consent Withdrawn',
        }
  );
}
