// Product photo, or the product's initials while there is no photo yet.
export function ProductThumb({ name, url, className = 'stock-thumb' }: { name: string; url?: string; className?: string }) {
  const initials = name.split(/\s+/).filter(Boolean).slice(0, 2).map((word) => word.charAt(0)).join('').toUpperCase()
  if (url) return <img className={`${className} has-photo`} src={url} alt="" loading="lazy" decoding="async" />
  return <span className={className} aria-hidden="true">{initials}</span>
}
