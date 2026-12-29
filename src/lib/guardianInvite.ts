import crypto from "crypto";
import { hashPasswordResetToken } from "./auth";
import {
  GuardianInviteRecord,
  PhoenixDatabase,
  StudentProfile,
  UserRole,
} from "@/types/phoenix";

export const GUARDIAN_INVITE_TTL_MS = 48 * 60 * 60 * 1000;

export function normalizeGuardianCode(rawCode: string): string {
  return rawCode.trim().toUpperCase();
}

export function hashGuardianInviteCode(rawCode: string): string {
  return hashPasswordResetToken(normalizeGuardianCode(rawCode));
}

export function generateGuardianInviteCode(): {
  rawCode: string;
  codeHash: string;
} {
  const segmentA = crypto.randomBytes(3).toString("hex").toUpperCase();
  const segmentB = crypto.randomBytes(3).toString("hex").toUpperCase();
  const rawCode = `PHX-GDN-${segmentA}-${segmentB}`;
  return {
    rawCode,
    codeHash: hashGuardianInviteCode(rawCode),
  };
}

export function issueGuardianInviteForStudent(
  db: PhoenixDatabase,
  student: StudentProfile,
  actor: { accountId: string; role: UserRole }
): {
  nextDb: PhoenixDatabase;
  record: GuardianInviteRecord;
  rawCode: string;
} {
  const nowMs = Date.now();
  const nowIso = new Date(nowMs).toISOString();
  const expiresAt = new Date(nowMs + GUARDIAN_INVITE_TTL_MS).toISOString();
  const { rawCode, codeHash } = generateGuardianInviteCode();

  // Supersede previous unused invites for the same student
  const existing = (db.guardianInvites ?? []).map((inv) =>
    inv.studentId === student.id && !inv.usedAt
      ? { ...inv, usedAt: nowIso }
      : inv
  );

  const record: GuardianInviteRecord = {
    id: `gdn-${nowMs}-${Math.random().toString(36).slice(2, 6)}`,
    studentId: student.id,
    studentEmail: student.email.toLowerCase(),
    studentName: student.name,
    institution: student.institution,
    institutionId: student.institutionId,
    codeHash,
    expiresAt,
    createdByUserId: actor.accountId,
    createdByRole: actor.role,
    createdAt: nowIso,
  };

  return {
    nextDb: {
      ...db,
      guardianInvites: [record, ...existing].slice(0, 200),
    },
    record,
    rawCode,
  };
}
