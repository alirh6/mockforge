// @vitest-environment jsdom
import { cleanup, render, screen, waitFor } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { MermaidDiagram } from '../src/components/MermaidDiagram';

const mermaidState = vi.hoisted(() => ({
  renderImpl: async (_id: string, _code: string): Promise<{ svg: string }> => ({ svg: '<svg data-ok="1" />' }),
}));

vi.mock('mermaid', () => ({
  default: {
    initialize: vi.fn(),
    render: vi.fn((id: string, code: string) => mermaidState.renderImpl(id, code)),
  },
}));

beforeEach(() => {
  mermaidState.renderImpl = async () => ({ svg: '<svg data-ok="1" />' });
});

afterEach(() => {
  cleanup();
});

describe('MermaidDiagram', () => {
  it('injects the locally rendered svg on success', async () => {
    render(<MermaidDiagram code={'graph TD; A-->B;'} />);
    await waitFor(() => expect(screen.getByTestId('mermaid-diagram')).toBeTruthy());
    expect(document.querySelector('svg[data-ok="1"]')).not.toBeNull();
  });

  it('falls back to a labeled code view when the diagram fails to parse', async () => {
    mermaidState.renderImpl = async () => {
      throw new Error('Parse error');
    };
    render(<MermaidDiagram code={'graph TD; A->;-bogus'} />);
    await waitFor(() => expect(screen.getByTestId('mermaid-fallback')).toBeTruthy());
    expect(screen.getByText(/diagram source \(render failed/)).toBeTruthy();
    expect(screen.getByText('graph TD; A->;-bogus')).toBeTruthy();
  });
});
