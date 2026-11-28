import { beforeEach, describe, expect, it } from 'vitest';
import { JsonFieldError } from '@mockforge/db';
import type { TopicBank } from '@prisma/client';
import { toTopicView } from '../src/services/topic-service';

/**
 * Focused tests for the topic view mapping — the API boundary that converts
 * JSON-in-TEXT columns (probingQuestionsJson / evaluationFocusJson /
 * tagsJson) into the documented client contract (parsed arrays).
 */

function makeRow(overrides: Partial<TopicBank> = {}): TopicBank {
  const base: TopicBank = {
    id: 't1',
    slug: 'test-topic',
    track: 'SYSTEM_DESIGN',
    category: 'Scalable Web Platforms',
    title: 'A test drill',
    difficulty: 'SENIOR',
    estimatedMinutes: 30,
    description: 'A drill used only by unit tests.',
    prompt: 'Unit-test prompt.',
    systemPromptSeed: 'Unit-test system prompt seed.',
    probingQuestionsJson: JSON.stringify(['q1', 'q2']),
    evaluationFocusJson: JSON.stringify({
      depth: ['depth-anchor-1', 'depth-anchor-2'],
      edgeCases: ['edge-anchor-1', 'edge-anchor-2'],
      scalability: ['scale-anchor-1', 'scale-anchor-2'],
      articulation: ['artic-anchor-1', 'artic-anchor-2'],
    }),
    tagsJson: JSON.stringify(['caching', 'hot-keys']),
    sortOrder: 1,
    isArchived: false,
    createdAt: new Date(0),
    updatedAt: new Date(0),
  };
  return { ...base, ...overrides };
}

describe('toTopicView (API boundary: JSON-in-TEXT → parsed contract)', () => {
  let row: TopicBank;

  beforeEach(() => {
    row = makeRow();
  });

  it('parses tagsJson stored as a JSON string into a validated string[]', () => {
    const view = toTopicView(row);
    expect(view.tags).toEqual(['caching', 'hot-keys']);
    expect(Array.isArray(view.tags)).toBe(true);
    expect(view.probingQuestions).toEqual(['q1', 'q2']);
    expect(view.evaluationFocus.depth).toEqual(['depth-anchor-1', 'depth-anchor-2']);
  });

  it('parses an empty JSON array string into an empty tags array', () => {
    row.tagsJson = '[]';
    expect(toTopicView(row).tags).toEqual([]);
  });

  it('throws a controlled JsonFieldError for malformed tagsJson', () => {
    row.tagsJson = '{not valid json';
    expect(() => toTopicView(row)).toThrowError(JsonFieldError);
    try {
      toTopicView(row);
    } catch (cause) {
      expect((cause as JsonFieldError).field).toBe('tagsJson');
    }
  });

  it('throws a controlled JsonFieldError when tagsJson is valid JSON of the wrong shape', () => {
    // A bare string is valid JSON but violates the documented string[] shape.
    row.tagsJson = '"not-an-array"';
    expect(() => toTopicView(row)).toThrowError(JsonFieldError);
  });

  it('throws a controlled JsonFieldError for malformed evaluationFocusJson', () => {
    row.evaluationFocusJson = '["wrong","shape"]';
    expect(() => toTopicView(row)).toThrowError(JsonFieldError);
  });

  it('keeps every documented field on the detail path (prompt + seed are server-only extras)', () => {
    // The service exposes systemPromptSeed only via the internal detail view;
    // the client-facing view deliberately omits it.
    const view = toTopicView(row);
    expect(view.prompt).toBe('Unit-test prompt.');
    expect(Object.hasOwn(view, 'systemPromptSeed')).toBe(false);
  });
});
