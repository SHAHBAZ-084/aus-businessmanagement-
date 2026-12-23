import React from 'react';

export class ErrorBoundary extends React.Component<
  {
    children: React.ReactNode;
    resetKey: string;
    onBack: () => void;
  },
  { error: Error | null }
> {
  state = { error: null as Error | null };

  static getDerivedStateFromError(error: Error) {
    return { error };
  }

  componentDidUpdate(prevProps: { resetKey: string }) {
    if (prevProps.resetKey !== this.props.resetKey && this.state.error) {
      this.setState({ error: null });
    }
  }

  render() {
    if (this.state.error) {
      return (
        <div className="em">
          {this.state.error.message || 'Something went wrong.'}
          <div style={{ marginTop: 12 }}>
            <button
              type="button"
              className="b ol"
              onClick={() => this.setState({ error: null })}
            >
              Retry
            </button>
            <button
              type="button"
              className="b bl"
              onClick={() => {
                this.setState({ error: null });
                this.props.onBack();
              }}
            >
              Back to dashboard
            </button>
          </div>
        </div>
      );
    }
    return this.props.children;
  }
}
