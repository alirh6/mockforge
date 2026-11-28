// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { DashboardView } from '../src/components/DashboardView';

const fixtures = vi.hoisted(() => ({
  topics: [
    {
      id: 't1',
      slug: 'high-throughput-url-shortener',
      track: 'SYSTEM_DESIGN',
      category: 'Scalable Web Platforms',
      title: 'Design a URL shortener at 20,000+ req/s',
      difficulty: 'SENIOR',
      estimatedMinutes: 35,
      description: 'Redirect service at scale.',
      tags: ['caching', 'id-generation'],
    },
    {
      id: 't2',
      slug: 'db-isolation-anomalies',
      track: 'DATABASES',
      category: 'Transactional Integrity',
      title: 'Double-spend in a ledger',
      difficulty: 'STAFF',
      estimatedMinutes: 40,
      description: 'Isolation anomalies forensics.',
      tags: ['mvcc'],
    },
  ],
  sessions: [],
  createdSession: {
    id: 'sess-new',
    status: 'CREATED',
    track: 'SYSTEM_DESIGN',
    difficulty: 'SENIOR',
    mode: 'VOICE',
    topic: { id: 't1', slug: 'high-throughput-url-shortener', title: 'Design a URL shortener at 20,000+ req/s' },
    scenarioPrompt: 'Design TinyLink…',
    plannedTurns: 8,
    startedAt: null,
    completedAt: null,
    durationMs: null,
    totalScore: null,
    meta: {},
    turns: [],
    createdAt: '2026-11-02T10:00:00.000Z',
  },
}));

function mockApiFetch(): ReturnType<typeof vi.fn> {
  return vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
    const url = String(input);
    const method = init?.method ?? 'GET';
    if (url === '/api/topics') {
      return new Response(JSON.stringify(fixtures.topics), { status: 200 });
    }
    if (url === '/api/sessions' && method === 'GET') {
      return new Response(JSON.stringify(fixtures.sessions), { status: 200 });
    }
    if (url === '/api/sessions' && method === 'POST') {
      return new Response(JSON.stringify(fixtures.createdSession), { status: 201 });
    }
    return new Response(JSON.stringify({ code: 'NOT_FOUND', message: `unmocked ${method} ${url}` }), { status: 404 });
  });
}

afterEach(() => {
  cleanup();
  vi.unstubAllGlobals();
});

describe('DashboardView', () => {
  it('renders the drill library and session history sections', async () => {
    vi.stubGlobal('fetch', mockApiFetch());
    render(<DashboardView onOpenSession={() => undefined} />);

    expect(await screen.findByText('Design a URL shortener at 20,000+ req/s')).toBeTruthy();
    expect(screen.getByText('Double-spend in a ledger')).toBeTruthy();
    expect(screen.getByText(/Drill library/)).toBeTruthy();
    expect(screen.getByText(/No active interviews/)).toBeTruthy();
  });

  it('creates a session from a selected topic and opens it', async () => {
    const user = userEvent.setup();
    const fetchMock = mockApiFetch();
    vi.stubGlobal('fetch', fetchMock);
    const onOpenSession = vi.fn();
    render(<DashboardView onOpenSession={onOpenSession} />);

    const card = await screen.findByText('Design a URL shortener at 20,000+ req/s');
    await user.click(card);

    const startButton = await screen.findByRole('button', { name: /Start drill/ });
    await user.click(startButton);

    await waitFor(() => expect(onOpenSession).toHaveBeenCalledWith('sess-new'));
    const postCall = fetchMock.mock.calls.find((call) => String(call[0]) === '/api/sessions' && call[1]?.method === 'POST');
    expect(postCall).toBeDefined();
    expect(String(postCall?.[1]?.body)).toBe('{"topicSlug":"high-throughput-url-shortener","difficulty":"SENIOR"}');
  });

  it('surfaces API failures as an error banner', async () => {
    vi.stubGlobal(
      'fetch',
      vi.fn(async () => new Response(JSON.stringify({ code: 'NETWORK', message: 'API down' }), { status: 500 })),
    );
    render(<DashboardView onOpenSession={() => undefined} />);
    await waitFor(() => expect(screen.getByRole('alert')).toBeTruthy());
    expect(screen.getByText(/Dashboard unavailable/)).toBeTruthy();
  });

  it('renders safely when a topic arrives with missing or malformed tags', async () => {
    // Defensive contract layer: even if the API ever delivered a malformed
    // payload, the dashboard must not throw or unmount.
    const malformedTopics = [
      { ...fixtures.topics[0]!, tags: undefined }, // missing field
      { ...fixtures.topics[1]!, tags: 'not-an-array' }, // wrong shape
    ];
    vi.stubGlobal(
      'fetch',
      vi.fn(async (input: string | URL | Request, init?: RequestInit) => {
        const url = String(input);
        if (url === '/api/topics') {
          return new Response(JSON.stringify(malformedTopics), { status: 200 });
        }
        if (url === '/api/sessions') {
          return new Response('[]', { status: 200 });
        }
        return new Response(JSON.stringify({ code: 'NOT_FOUND', message: `unmocked ${url}` }), { status: 404 });
      }),
    );
    render(<DashboardView onOpenSession={() => undefined} />);

    expect(await screen.findByText('Design a URL shortener at 20,000+ req/s')).toBeTruthy();
    expect(screen.getByText('Double-spend in a ledger')).toBeTruthy();
    // The tree is intact: both cards plus the library heading all present.
    expect(screen.getByText(/Drill library/)).toBeTruthy();
  });
});
