// @vitest-environment jsdom
import { cleanup, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { MarkdownRenderer } from '../src/components/MarkdownRenderer';

vi.mock('../src/components/MermaidDiagram', () => ({
  MermaidDiagram: (props: { code: string }) => <div data-testid="mermaid-mock">{props.code}</div>,
}));

afterEach(() => {
  cleanup();
});

describe('MarkdownRenderer', () => {
  it('renders paragraphs with bold and lists', () => {
    render(<MarkdownRenderer content={'Intro with **bold** text.\n\n- one\n- two'} />);
    expect(screen.getByText('bold')).toBeTruthy();
    const items = document.querySelectorAll('li');
    expect(items).toHaveLength(2);
    expect(items[0]?.textContent).toContain('one');
  });

  it('renders GFM tables', () => {
    render(<MarkdownRenderer content={'| layer | p99 |\n| --- | --- |\n| edge | 8ms |'} />);
    expect(document.querySelectorAll('th')).toHaveLength(2);
    expect(screen.getByText('edge')).toBeTruthy();
    expect(screen.getByText('8ms')).toBeTruthy();
  });

  it('renders fenced code blocks with a language badge', () => {
    render(<MarkdownRenderer content={'```ts\nconst x = 1;\n```'} />);
    expect(screen.getByText('ts')).toBeTruthy();
    expect(screen.getByText(/const x = 1;/)).toBeTruthy();
  });

  it('routes mermaid fences to the local diagram renderer', () => {
    render(<MarkdownRenderer content={'```mermaid\ngraph TD; A-->B;\n```'} />);
    const diagram = screen.getByTestId('mermaid-mock');
    expect(diagram.textContent).toContain('graph TD; A-->B;');
    // Mermaid content must never be wrapped in a raw <pre>.
    expect(diagram.closest('pre')).toBeNull();
  });

  it('does not render raw HTML from assistant content', () => {
    render(<MarkdownRenderer content={'hello <img src=x onerror=alert(1)> world'} />);
    expect(document.querySelector('img')).toBeNull();
    expect(document.body.textContent).toContain('<img src=x onerror=alert(1)>');
  });
});
