import { QueryClient, useMutation, useQuery, useQueryClient, type UseQueryOptions } from '@tanstack/react-query';
import { callTool, ToolError, type Args } from './bridge';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      // Tool results change only when the player or the agent acts; screens invalidate after those actions.
      staleTime: 30_000,
      refetchOnWindowFocus: false,
      retry: (count, err) => !(err instanceof ToolError) && count < 1,
    },
  },
});

/** Cache key of a tool call. Invalidate `['tool', name]` to refresh every call of that tool. */
export const toolKey = (name: string, args: Args = {}) => ['tool', name, args] as const;

/** Reads a tool through the bridge with caching. The pattern every screen follows (see features/build/BuildHome.tsx). */
export function useTool<T>(
  name: string,
  args: Args = {},
  options: Omit<UseQueryOptions<T, Error, T, ReturnType<typeof toolKey>>, 'queryKey' | 'queryFn'> = {},
) {
  return useQuery({ queryKey: toolKey(name, args), queryFn: () => callTool<T>(name, args), ...options });
}

/** Runs a tool that changes something, then refreshes the listed tools. */
export function useToolAction<T>(name: string, refresh: string[] = []) {
  const client = useQueryClient();
  return useMutation({
    mutationFn: (args: Args) => callTool<T>(name, args),
    onSuccess: () => Promise.all(refresh.map((tool) => client.invalidateQueries({ queryKey: ['tool', tool] }))),
  });
}
