-- AlterTable
ALTER TABLE "turns" ADD COLUMN "phase" TEXT;

-- RedefineTables
PRAGMA defer_foreign_keys=ON;
PRAGMA foreign_keys=OFF;
CREATE TABLE "new_evaluations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "status" TEXT NOT NULL DEFAULT 'PENDING',
    "error" TEXT,
    "depthScore" REAL,
    "edgeCaseScore" REAL,
    "scalabilityScore" REAL,
    "articulationScore" REAL,
    "overallScore" REAL,
    "summary" TEXT NOT NULL DEFAULT '',
    "strengthsJson" TEXT,
    "gapsJson" TEXT,
    "weaknessesJson" TEXT,
    "takeawaysJson" TEXT,
    "mermaidCode" TEXT,
    "modelUsed" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "evaluations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);
INSERT INTO "new_evaluations" ("articulationScore", "completionTokens", "createdAt", "depthScore", "edgeCaseScore", "gapsJson", "id", "mermaidCode", "modelUsed", "overallScore", "promptTokens", "scalabilityScore", "sessionId", "strengthsJson", "summary") SELECT "articulationScore", "completionTokens", "createdAt", "depthScore", "edgeCaseScore", "gapsJson", "id", "mermaidCode", "modelUsed", "overallScore", "promptTokens", "scalabilityScore", "sessionId", "strengthsJson", "summary" FROM "evaluations";
DROP TABLE "evaluations";
ALTER TABLE "new_evaluations" RENAME TO "evaluations";
CREATE UNIQUE INDEX "evaluations_sessionId_key" ON "evaluations"("sessionId");
CREATE TABLE "new_interview_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "preferencesId" TEXT NOT NULL,
    "llmConfigId" TEXT,
    "topicId" TEXT,
    "track" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'VOICE',
    "status" TEXT NOT NULL DEFAULT 'CREATED',
    "phase" TEXT NOT NULL DEFAULT 'CLARIFICATION',
    "phaseHistoryJson" TEXT,
    "scenarioPrompt" TEXT NOT NULL,
    "plannedTurns" INTEGER NOT NULL DEFAULT 8,
    "startedAt" DATETIME,
    "completedAt" DATETIME,
    "durationMs" INTEGER,
    "totalScore" REAL,
    "sessionMetaJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "interview_sessions_preferencesId_fkey" FOREIGN KEY ("preferencesId") REFERENCES "user_preferences" ("id") ON DELETE CASCADE ON UPDATE CASCADE,
    CONSTRAINT "interview_sessions_llmConfigId_fkey" FOREIGN KEY ("llmConfigId") REFERENCES "llm_configs" ("id") ON DELETE SET NULL ON UPDATE CASCADE,
    CONSTRAINT "interview_sessions_topicId_fkey" FOREIGN KEY ("topicId") REFERENCES "topic_bank" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);
INSERT INTO "new_interview_sessions" ("completedAt", "createdAt", "difficulty", "durationMs", "id", "llmConfigId", "mode", "plannedTurns", "preferencesId", "scenarioPrompt", "sessionMetaJson", "startedAt", "status", "topicId", "totalScore", "track", "updatedAt") SELECT "completedAt", "createdAt", "difficulty", "durationMs", "id", "llmConfigId", "mode", "plannedTurns", "preferencesId", "scenarioPrompt", "sessionMetaJson", "startedAt", "status", "topicId", "totalScore", "track", "updatedAt" FROM "interview_sessions";
DROP TABLE "interview_sessions";
ALTER TABLE "new_interview_sessions" RENAME TO "interview_sessions";
CREATE INDEX "interview_sessions_preferencesId_startedAt_idx" ON "interview_sessions"("preferencesId", "startedAt");
CREATE INDEX "interview_sessions_track_status_idx" ON "interview_sessions"("track", "status");
PRAGMA foreign_keys=ON;
PRAGMA defer_foreign_keys=OFF;
