import {
  Component,
  Suspense,
  createElement,
  lazy,
  type ComponentType,
  type ErrorInfo,
  type ReactNode,
} from 'react';
import { RefreshCw } from 'lucide-react';
import { useI18n } from '../../i18n';

function LazyRetryFallback({ onRetry }: { onRetry: () => void }) {
  const { dict } = useI18n();
  return (
    <div
      role="alert"
      data-lazy-retry-card="true"
      className="ios-card my-2 flex items-center justify-between gap-3 px-4 py-3 text-[13px] text-[#3A3A3C]"
    >
      <span className="truncate">{dict.sync.syncFailedStatus}</span>
      <button
        type="button"
        onClick={onRetry}
        className="inline-flex shrink-0 items-center gap-1.5 rounded-full bg-[#007AFF] px-3 py-1 text-[12px] font-semibold text-white shadow-sm transition hover:bg-[#0066D6]"
      >
        <RefreshCw className="h-3.5 w-3.5" aria-hidden="true" />
        <span>{dict.app.retry}</span>
      </button>
    </div>
  );
}

interface LazyErrorBoundaryProps {
  onReset: () => void;
  children: ReactNode;
}

interface LazyErrorBoundaryState {
  hasError: boolean;
}

class LazyErrorBoundary extends Component<LazyErrorBoundaryProps, LazyErrorBoundaryState> {
  state: LazyErrorBoundaryState = { hasError: false };

  static getDerivedStateFromError(): LazyErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(_error: Error, _info: ErrorInfo): void {
    // Isolate dynamic chunk load errors locally so the Frame-0 AppShell never white-screens.
  }

  private handleRetry = (): void => {
    this.props.onReset();
    this.setState({ hasError: false });
  };

  render(): ReactNode {
    if (this.state.hasError) {
      return <LazyRetryFallback onRetry={this.handleRetry} />;
    }
    return this.props.children;
  }
}

interface LazyComponentOptions {
  fallback?: ReactNode;
  /** Pre-warms dynamic imports in Vitest (`MODE === 'test'`) so SSR `renderToStaticMarkup` suites stay synchronous. */
  eagerInTest?: boolean;
}

/**
 * Wraps a dynamic `import()` component in `<Suspense>` + a resettable error boundary,
 * caching the resolved component so repeat opens render synchronously in 0 frames.
 */
export function lazyComponent<P extends object = Record<string, never>>(
  loader: () => Promise<ComponentType<P>>,
  options: LazyComponentOptions = {},
): ComponentType<P> & { preload: () => Promise<void> } {
  let resolved: ComponentType<P> | null = null;
  let pending: Promise<{ default: ComponentType<P> }> | null = null;

  const startLoad = (): Promise<{ default: ComponentType<P> }> => {
    if (!pending) {
      pending = loader()
        .then((comp) => {
          resolved = comp;
          return { default: comp };
        })
        .catch((err) => {
          pending = null;
          LazyInner = createLazyInner();
          throw err;
        });
    }
    return pending;
  };

  const createLazyInner = (): ComponentType<P> =>
    lazy(startLoad) as unknown as ComponentType<P>;
  let LazyInner = createLazyInner();

  const preload = async (): Promise<void> => {
    if (resolved) return;
    await startLoad();
  };

  if ((options.eagerInTest ?? true) && import.meta.env.MODE === 'test') {
    void preload().catch(() => {
      // Deferred to render-time LazyErrorBoundary when testing simulated chunk load failures
    });
  }

  function LazyBoundComponent(props: P) {
    if (resolved) {
      return createElement(resolved, props);
    }
    return (
      <LazyErrorBoundary
        onReset={() => {
          pending = null;
          LazyInner = createLazyInner();
        }}
      >
        <Suspense fallback={options.fallback ?? null}>
          {createElement(LazyInner, props)}
        </Suspense>
      </LazyErrorBoundary>
    );
  }

  LazyBoundComponent.preload = preload;
  return LazyBoundComponent;
}
