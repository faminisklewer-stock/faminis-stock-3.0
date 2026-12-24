import { useEffect, useId, useRef, useState } from 'react'
import type { KeyboardEvent } from 'react'
import { Search } from 'lucide-react'

export type ProductChoice = { id: string; sku: string; name: string; detail?: string }

type ProductPickerProps = {
  label?: string
  products: ProductChoice[]
  value: string
  onChange: (productId: string) => void
  emptyText: string
}

// Type to filter, then click or press Enter. Every typed word must appear in the SKU or the name.
export function ProductPicker({ label = 'Produk', products, value, onChange, emptyText }: ProductPickerProps) {
  const id = useId()
  const [query, setQuery] = useState('')
  const [highlighted, setHighlighted] = useState(0)
  const inputRef = useRef<HTMLInputElement>(null)
  const changeRef = useRef<HTMLButtonElement>(null)
  const listRef = useRef<HTMLUListElement>(null)
  const moveFocus = useRef(false)
  const selected = products.find((product) => product.id === value)
  const words = query.trim().toLowerCase().split(/\s+/).filter(Boolean)
  const matches = products.filter((product) => {
    const text = `${product.sku} ${product.name}`.toLowerCase()
    return words.every((word) => text.includes(word))
  })
  const current = Math.min(highlighted, matches.length - 1)

  // The search box and the chosen product replace each other, so keyboard focus has to follow.
  useEffect(() => {
    if (!moveFocus.current) return
    moveFocus.current = false
    if (value) changeRef.current?.focus()
    else inputRef.current?.focus()
  }, [value])

  useEffect(() => {
    listRef.current?.children[current]?.scrollIntoView({ block: 'nearest' })
  }, [current])

  function choose(productId: string) {
    moveFocus.current = true
    setQuery('')
    setHighlighted(0)
    onChange(productId)
  }

  function handleKeyDown(event: KeyboardEvent<HTMLInputElement>) {
    if (event.key === 'ArrowDown') { event.preventDefault(); setHighlighted(Math.min(current + 1, matches.length - 1)) }
    else if (event.key === 'ArrowUp') { event.preventDefault(); setHighlighted(Math.max(current - 1, 0)) }
    // Enter picks a product here; it must not submit the form around it.
    else if (event.key === 'Enter') { event.preventDefault(); if (matches[current]) choose(matches[current].id) }
    // First Escape clears the search, the next one closes the dialog.
    else if (event.key === 'Escape' && query) { event.stopPropagation(); setQuery(''); setHighlighted(0) }
  }

  if (selected) return <div className="product-picker-field" role="group" aria-labelledby={`${id}-label`}>
    <span id={`${id}-label`} className="product-picker-label">{label}</span>
    <div className="product-picker-chosen">
      <div><strong>{selected.name}</strong><small>{selected.sku}{selected.detail ? ` · ${selected.detail}` : ''}</small></div>
      <button ref={changeRef} type="button" className="text-button" onClick={() => choose('')}>Ganti produk</button>
    </div>
  </div>

  return <div className="product-picker-field">
    <label className="product-picker-label" htmlFor={`${id}-input`}>{label}</label>
    <div className="product-picker-search">
      <Search size={17} aria-hidden="true" />
      <input ref={inputRef} id={`${id}-input`} role="combobox" aria-expanded="true" aria-controls={`${id}-list`} aria-autocomplete="list" aria-activedescendant={matches.length ? `${id}-${matches[current].id}` : undefined} autoComplete="off" enterKeyHint="search" value={query} onChange={(event) => { setQuery(event.target.value); setHighlighted(0) }} onKeyDown={handleKeyDown} placeholder="Ketik nama atau SKU" />
    </div>
    <ul ref={listRef} id={`${id}-list`} className="product-picker-list" role="listbox" aria-label="Pilihan produk">{matches.map((product, index) => <li key={product.id} id={`${id}-${product.id}`} role="option" aria-selected={index === current} className={index === current ? 'is-highlighted' : ''} onMouseDown={(event) => event.preventDefault()} onClick={() => choose(product.id)}>
      <span><strong>{product.name}</strong><small>{product.sku}</small></span>{product.detail && <em>{product.detail}</em>}
    </li>)}</ul>
    {!matches.length && <p className="product-picker-empty" role="status">{products.length ? `Tidak ada produk yang cocok dengan "${query.trim()}".` : emptyText}</p>}
  </div>
}
