export default function MainContentLayout({ children, className = '' }) {
  return (
    <div className={`w-full min-w-0 max-w-none space-y-5 ${className}`}>
      {children}
    </div>
  )
}
