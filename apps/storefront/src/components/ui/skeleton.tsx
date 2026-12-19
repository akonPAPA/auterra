// Shared shadcn primitive: preserve semantic variants and accessible Radix composition.
import { cn } from "@/lib/utils"

/** Render the accessible Skeleton primitive and forward its supported props. */
function Skeleton({ className, ...props }: React.ComponentProps<"div">) {
  return (
    <div
      data-slot="skeleton"
      className={cn("animate-pulse rounded-md bg-accent", className)}
      {...props}
    />
  )
}

export { Skeleton }
