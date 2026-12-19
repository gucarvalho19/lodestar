import { useRouteError } from 'react-router';
import { ErrorState } from '@/components/page';

/** A screen that crashed while rendering: say so, keep the app usable, show the error for the bug report. */
export function RouteError() {
  const error = useRouteError();
  return (
    <div className="flex h-full items-start justify-center bg-canvas p-8">
      <ErrorState className="w-full max-w-xl" error={error} onRetry={() => location.reload()} />
    </div>
  );
}
