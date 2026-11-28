-- CreateTable
CREATE TABLE "user_preferences" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "defaultLlmConfigId" TEXT,
    "theme" TEXT NOT NULL DEFAULT 'terminal-dark',
    "speechRecognitionLocale" TEXT NOT NULL DEFAULT 'en-US',
    "textToSpeechEnabled" BOOLEAN NOT NULL DEFAULT true,
    "sessionDefaultMode" TEXT NOT NULL DEFAULT 'VOICE',
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "user_preferences_defaultLlmConfigId_fkey" FOREIGN KEY ("defaultLlmConfigId") REFERENCES "llm_configs" ("id") ON DELETE SET NULL ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "llm_configs" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "preferencesId" TEXT NOT NULL,
    "label" TEXT NOT NULL,
    "provider" TEXT NOT NULL,
    "baseUrl" TEXT NOT NULL,
    "apiKeyCipher" TEXT,
    "apiKeyHint" TEXT,
    "model" TEXT NOT NULL,
    "temperature" REAL NOT NULL DEFAULT 0.7,
    "topP" REAL NOT NULL DEFAULT 1.0,
    "maxOutputTokens" INTEGER NOT NULL DEFAULT 2048,
    "requestTimeoutMs" INTEGER NOT NULL DEFAULT 60000,
    "maxRetries" INTEGER NOT NULL DEFAULT 3,
    "isDefault" BOOLEAN NOT NULL DEFAULT false,
    "lastValidatedAt" DATETIME,
    "lastValidationStatus" TEXT,
    "lastValidationDetail" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL,
    CONSTRAINT "llm_configs_preferencesId_fkey" FOREIGN KEY ("preferencesId") REFERENCES "user_preferences" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "interview_sessions" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "preferencesId" TEXT NOT NULL,
    "llmConfigId" TEXT,
    "topicId" TEXT,
    "track" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "mode" TEXT NOT NULL DEFAULT 'VOICE',
    "status" TEXT NOT NULL DEFAULT 'CREATED',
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

-- CreateTable
CREATE TABLE "turns" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "turnIndex" INTEGER NOT NULL,
    "role" TEXT NOT NULL,
    "transcript" TEXT NOT NULL DEFAULT '',
    "durationMs" INTEGER,
    "startedAt" DATETIME,
    "payloadJson" TEXT,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "turns_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "evaluations" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "sessionId" TEXT NOT NULL,
    "depthScore" REAL NOT NULL,
    "edgeCaseScore" REAL NOT NULL,
    "scalabilityScore" REAL NOT NULL,
    "articulationScore" REAL NOT NULL,
    "overallScore" REAL NOT NULL,
    "summary" TEXT NOT NULL,
    "strengthsJson" TEXT NOT NULL,
    "gapsJson" TEXT NOT NULL,
    "mermaidCode" TEXT,
    "modelUsed" TEXT,
    "promptTokens" INTEGER,
    "completionTokens" INTEGER,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    CONSTRAINT "evaluations_sessionId_fkey" FOREIGN KEY ("sessionId") REFERENCES "interview_sessions" ("id") ON DELETE CASCADE ON UPDATE CASCADE
);

-- CreateTable
CREATE TABLE "topic_bank" (
    "id" TEXT NOT NULL PRIMARY KEY,
    "slug" TEXT NOT NULL,
    "track" TEXT NOT NULL,
    "category" TEXT NOT NULL,
    "title" TEXT NOT NULL,
    "difficulty" TEXT NOT NULL,
    "estimatedMinutes" INTEGER NOT NULL,
    "description" TEXT NOT NULL,
    "prompt" TEXT NOT NULL,
    "systemPromptSeed" TEXT NOT NULL,
    "probingQuestionsJson" TEXT NOT NULL,
    "evaluationFocusJson" TEXT NOT NULL,
    "tagsJson" TEXT NOT NULL,
    "sortOrder" INTEGER NOT NULL DEFAULT 0,
    "isArchived" BOOLEAN NOT NULL DEFAULT false,
    "createdAt" DATETIME NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" DATETIME NOT NULL
);

-- CreateIndex
CREATE UNIQUE INDEX "user_preferences_defaultLlmConfigId_key" ON "user_preferences"("defaultLlmConfigId");

-- CreateIndex
CREATE UNIQUE INDEX "llm_configs_preferencesId_label_key" ON "llm_configs"("preferencesId", "label");

-- CreateIndex
CREATE INDEX "interview_sessions_preferencesId_startedAt_idx" ON "interview_sessions"("preferencesId", "startedAt");

-- CreateIndex
CREATE INDEX "interview_sessions_track_status_idx" ON "interview_sessions"("track", "status");

-- CreateIndex
CREATE UNIQUE INDEX "turns_sessionId_turnIndex_key" ON "turns"("sessionId", "turnIndex");

-- CreateIndex
CREATE UNIQUE INDEX "evaluations_sessionId_key" ON "evaluations"("sessionId");

-- CreateIndex
CREATE UNIQUE INDEX "topic_bank_slug_key" ON "topic_bank"("slug");

-- CreateIndex
CREATE INDEX "topic_bank_track_difficulty_sortOrder_idx" ON "topic_bank"("track", "difficulty", "sortOrder");
