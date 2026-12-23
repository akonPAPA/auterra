import { useVirtualizer } from "@tanstack/react-virtual"
import { useEffect, useRef, type ReactNode } from "react"

import { cn } from "@/lib/utils"
import { Spinner } from "./feedback"

type Props<T> = {
  items: T[]
  estimateSize: number
  renderItem: (item: T, index: number) => ReactNode
  getKey: (item: T) => string
  hasNextPage?: boolean
  isFetchingNextPage?: boolean
  fetchNextPage?: () => unknown
  className?: string
  empty?: ReactNode
}

/** Windowed list that requests the next cursor page as the viewport approaches the end. */
export function VirtualList<T>({ items, estimateSize, renderItem, getKey, hasNextPage, isFetchingNextPage, fetchNextPage, className, empty }: Props<T>) {
  const parentRef = useRef<HTMLDivElement>(null)
  const count = items.length + (hasNextPage ? 1 : 0)
  const virtualizer = useVirtualizer({ count, getScrollElement: () => parentRef.current, estimateSize: () => estimateSize, overscan: 8, getItemKey: (i) => (i < items.length ? getKey(items[i]) : "__loader") })
  const virtualItems = virtualizer.getVirtualItems()
  const last = virtualItems.at(-1)

  useEffect(() => {
    if (last && last.index >= items.length - 5 && hasNextPage && !isFetchingNextPage) void fetchNextPage?.()
  }, [last, items.length, hasNextPage, isFetchingNextPage, fetchNextPage])

  if (!items.length && !hasNextPage && empty) return <>{empty}</>
  return (
    <div ref={parentRef} className={cn("scrollbar-thin overflow-y-auto", className)}>
      <div style={{ height: virtualizer.getTotalSize(), position: "relative" }}>
        {virtualItems.map((row) => (
          <div key={row.key} data-index={row.index} ref={virtualizer.measureElement} style={{ position: "absolute", top: 0, left: 0, width: "100%", transform: `translateY(${row.start}px)` }}>
            {row.index < items.length ? renderItem(items[row.index], row.index) : <div className="flex justify-center py-3"><Spinner /></div>}
          </div>
        ))}
      </div>
    </div>
  )
}
