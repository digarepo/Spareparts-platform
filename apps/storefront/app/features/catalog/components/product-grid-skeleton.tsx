/**
 * Shared catalog grid loading state.
 *
 * @param props - Skeleton configuration.
 * @param props.count - Number of placeholder cards to render.
 * @returns A responsive grid of product-card loading placeholders.
 */
export function ProductGridSkeleton(props: { count?: number }) {
  const count = props.count ?? 8;
  return (
    <div
      className="grid grid-cols-2 gap-4 md:grid-cols-3 lg:grid-cols-4 xl:grid-cols-5 xl:gap-5"
      role="status"
      aria-label="Loading products"
    >
      {Array.from({ length: count }).map((_, index) => (
        <div key={index} className="animate-pulse overflow-hidden rounded-xl border border-border">
          <div className="aspect-[4/3] bg-surface-recessed" />
          <div className="space-y-2 p-4">
            <div className="h-3 w-1/2 rounded bg-surface-recessed" />
            <div className="h-4 w-4/5 rounded bg-surface-recessed" />
            <div className="h-4 w-1/3 rounded bg-surface-recessed" />
          </div>
        </div>
      ))}
    </div>
  );
}
