/** Skeleton con la misma rejilla y alto que la fila de gráficas (sin saltos). */
export function DashboardChartsSkeleton() {
  return (
    <div
      className="grid gap-4 @2xl:grid-cols-[minmax(0,1.6fr)_minmax(0,1fr)] sm:gap-5"
      aria-hidden="true"
    >
      {[0, 1].map((i) => (
        <div key={i} className="h-[22rem] rounded-2xl border bg-card p-5 shadow-xs">
          <div className="skeleton-surface h-4 w-40 rounded" />
          <div className="skeleton-surface mt-2 h-3 w-56 max-w-full rounded" />
          <div className="skeleton-surface mt-6 h-60 rounded-xl opacity-60" />
        </div>
      ))}
    </div>
  )
}
