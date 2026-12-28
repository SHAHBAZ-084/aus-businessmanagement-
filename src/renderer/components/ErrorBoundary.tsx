import React from 'react';

type BoundaryProps = {
  children: React.ReactNode;
  resetKey?: string;
  onBack?: () => void;
  title?: string;
};

export class ErrorBoundary extends React.Component<
  BoundaryProps,
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo) {
    void window.api?.auth?.logClientError?.({
      source: 'react-boundary',
      message: error.message,
      detail: info.componentStack || error.stack,
    });
  }

  componentDidUpdate(prevProps: BoundaryProps) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  reload = () => {
    window.location.reload();
  };

  render() {
    if (this.state.error) {
      return (
        <div className="em" style={{ padding: 24 }}>
          <p>{this.state.error.message || 'Something went wrong.'}</p>
          <div style={{ marginTop: 12, display: 'flex', gap: 8, flexWrap: 'wrap' }}>
            <button type="button" className="b bl" onClick={this.reload}>
              Reload
            </button>
            {this.props.onBack ? (
              <button
                type="button"
                className="b ol"
                onClick={() => {
                  this.setState({ error: null });
                  this.props.onBack?.();
                }}
              >
                Back to dashboard
              </button>
            ) : null}
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}