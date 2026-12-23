import { useInfiniteQuery } from "@tanstack/react-query"

import { api, query, type Page } from "./api"

type Params = Record<string, string | number | boolean | null | undefined>

export function useCursorList<T>(key: readonly unknown[], path: string, params: Params = {}, options: { limit?: number; refetchInterval?: number | false; enabled?: boolean } = {}) {
  const result = useInfiniteQuery({
    queryKey: [...key, params],
    queryFn: ({ pageParam }) => api.get<Page<T>>(path + query({ ...params, limit: options.limit ?? 50, cursor: pageParam })),
    initialPageParam: null as string | null,
    getNextPageParam: (last) => last.next_cursor ?? undefined,
    refetchInterval: options.refetchInterval ?? false,
    enabled: options.enabled ?? true,
  })
  const items = result.data?.pages.flatMap((p) => p.items) ?? []
  return { ...result, items }
}
