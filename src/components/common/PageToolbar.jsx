export default function PageToolbar({ left, right, children, className = '' }) {
  if (children) {
    return (
      <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-white px-4 py-3 shadow-card ${className}`}>
        {children}
      </div>
    )
  }

  return (
    <div className={`flex flex-wrap items-center justify-between gap-3 rounded-xl border border-ink-200 bg-white px-4 py-3 shadow-card ${className}`}>
      <div className="flex min-w-0 flex-1 flex-wrap items-center gap-2.5">{left}</div>
      {right && <div className="flex flex-wrap items-center gap-2">{right}</div>}
    </div>
  )
}
