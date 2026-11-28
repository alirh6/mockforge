import { describe, expect, it } from 'vitest';
import { SseAbortedError, SseStallError, parseSseStream } from '../src/index';

function streamFrom(parts: string[]): ReadableStream<Uint8Array> {
  const encoder = new TextEncoder();
  return new ReadableStream<Uint8Array>({
    start(controller) {
      for (const part of parts) {
        controller.enqueue(encoder.encode(part));
      }
      controller.close();
    },
  });
}

async function collect(stream: ReadableStream<Uint8Array>, options?: Parameters<typeof parseSseStream>[1]): Promise<string[]> {
  const out: string[] = [];
  for await (const data of parseSseStream(stream, options)) {
    out.push(data);
  }
  return out;
}

describe('parseSseStream', () => {
  it('yields data payloads and ignores comments', async () => {
    const events = await collect(
      streamFrom([': keep-alive\n\n', 'data: {"a":1}\n\n', ': ping\n\ndata: [DONE]\n\n']),
    );
    expect(events).toEqual(['{"a":1}', '[DONE]']);
  });

  it('reassembles events split across chunk boundaries', async () => {
    const events = await collect(
      streamFrom(['data: {"a"', ':1}\n\ndata', ': {"b":2}\n', '\ndata: {"c":3}\n\n']),
    );
    expect(events).toEqual(['{"a":1}', '{"b":2}', '{"c":3}']);
  });

  it('supports CRLF boundaries and multi-line data joined with newlines', async () => {
    const events = await collect(
      streamFrom(['data: line1\r\ndata: line2\r\n\r\ndata: end\r\n\r\n']),
    );
    expect(events).toEqual(['line1\nline2', 'end']);
  });

  it('flushes a final unterminated event', async () => {
    const events = await collect(streamFrom(['data: tail']));
    expect(events).toEqual(['tail']);
  });

  it('skips non-data-only blocks (event/id fields without data)', async () => {
    const events = await collect(streamFrom(['event: ping\nid: 1\n\ndata: real\n\n']));
    expect(events).toEqual(['real']);
  });

  it('raises SseStallError when no bytes arrive within the idle window', async () => {
    const never = new ReadableStream<Uint8Array>({
      start() {
        /* never enqueues */
      },
    });
    await expect(collect(never, { idleTimeoutMs: 40 })).rejects.toThrowError(SseStallError);
  });

  it('raises SseAbortedError when the caller signal fires', async () => {
    const controller = new AbortController();
    const slow = new ReadableStream<Uint8Array>({
      start() {
        /* never enqueues */
      },
    });
    const collected = collect(slow, { signal: controller.signal });
    setTimeout(() => controller.abort(), 10);
    await expect(collected).rejects.toThrowError(SseAbortedError);
  });
});
