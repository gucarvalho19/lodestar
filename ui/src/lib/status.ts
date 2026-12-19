import { useQuery } from '@tanstack/react-query';
import { copilot } from './bridge';

/** `copilot.status()`: provider, model, effort, PoB2 folder. Invalidate ['copilot', 'status'] after saving settings. */
export function useCopilotStatus() {
  return useQuery({ queryKey: ['copilot', 'status'], queryFn: () => copilot().status() });
}
