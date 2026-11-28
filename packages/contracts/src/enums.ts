import { z } from 'zod';

/**
 * Domain enumerations for MockForge.
 *
 * SQLite (via Prisma) has no native enum support, so these are persisted as
 * TEXT columns and enforced at every write boundary by the schemas in this
 * package. See docs/DATA-MODEL.md ("Enum enforcement strategy").
 */

export const TRACKS = ['SYSTEM_DESIGN', 'LANGUAGE_RUNTIME', 'OPERATING_SYSTEMS', 'DATABASES'] as const;
export type Track = (typeof TRACKS)[number];
export const trackSchema = z.enum(TRACKS);

export const DIFFICULTIES = ['JUNIOR', 'MID', 'SENIOR', 'STAFF'] as const;
export type Difficulty = (typeof DIFFICULTIES)[number];
export const difficultySchema = z.enum(DIFFICULTIES);

export const SESSION_STATUSES = ['CREATED', 'IN_PROGRESS', 'PAUSED', 'COMPLETED', 'ABORTED', 'FAILED'] as const;
export type SessionStatus = (typeof SESSION_STATUSES)[number];
export const sessionStatusSchema = z.enum(SESSION_STATUSES);

export const SESSION_MODES = ['VOICE', 'TEXT'] as const;
export type SessionMode = (typeof SESSION_MODES)[number];
export const sessionModeSchema = z.enum(SESSION_MODES);

export const TURN_ROLES = ['USER', 'ASSISTANT', 'SYSTEM'] as const;
export type TurnRole = (typeof TURN_ROLES)[number];
export const turnRoleSchema = z.enum(TURN_ROLES);

export const GAP_SEVERITIES = ['LOW', 'MEDIUM', 'HIGH', 'CRITICAL'] as const;
export type GapSeverity = (typeof GAP_SEVERITIES)[number];
export const gapSeveritySchema = z.enum(GAP_SEVERITIES);

/** The four grading pillars of the MockForge rubric. */
export const PILLARS = ['depth', 'edgeCases', 'scalability', 'articulation'] as const;
export type Pillar = (typeof PILLARS)[number];

/**
 * Weights used to collapse the four pillar scores (0-100 each) into the
 * single session `totalScore`. Fixed here so Phase 3's gap-analysis engine
 * and the UI read from one source of truth.
 */
export const PILLAR_WEIGHTS: Record<Pillar, number> = {
  depth: 0.3,
  edgeCases: 0.2,
  scalability: 0.3,
  articulation: 0.2,
};
