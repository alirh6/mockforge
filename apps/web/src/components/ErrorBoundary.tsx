import { Component, type ErrorInfo, type ReactNode } from 'react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  error: Error | null;
}

/**
 * Production-safe fallback for unexpected render failures. Diagnostic only —
 * it never replaces fixing the underlying defect. Errors are reported to the
 * local console (no telemetry).
 */
export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  override state: ErrorBoundaryState = { error: null };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return { error };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    // Local diagnostic output only — MockForge ships zero telemetry.
    console.error('MockForge UI render failure:', error, info.componentStack);
  }

  private readonly reset = (): void => {
    this.setState({ error: null });
  };

  override render(): ReactNode {
    if (this.state.error !== null) {
      return (
        <div className="mx-auto mt-10 max-w-xl rounded border border-term-danger/50 bg-term-danger/10 p-5" role="alert">
          <h1 className="text-sm font-semibold text-term-danger">The interface hit an unexpected error</h1>
          <p className="mt-2 text-xs text-term-muted">
            The error details were written to the browser console (kept local — nothing is sent anywhere).
          </p>
          <pre className="mt-3 max-h-40 overflow-auto rounded border border-term-border bg-term-bg p-3 text-[11px] text-term-muted">
            {this.state.error.message}
          </pre>
          <div className="mt-4 flex gap-2">
            <button
              type="button"
              onClick={this.reset}
              className="rounded border border-term-accent/50 bg-term-accent/15 px-3 py-1.5 text-xs text-term-accent"
            >
              Try again
            </button>
            <button
              type="button"
              onClick={() => {
                window.location.reload();
              }}
              className="rounded border border-term-border bg-term-panel px-3 py-1.5 text-xs text-zinc-300"
            >
              Reload page
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
