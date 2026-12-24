import { useMemo, useState } from 'react'
import { SearchField } from '@/components/ui/search-field'
import type { Client } from '@/types'

const PAGE = 100
const normalize = (s: string) => s.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase()

// Many clients at once: search, state/city and "select all" of what is shown. Who cannot be chosen stays in
// the list with the reason.
export function ClientPicker({ clients, selected, onChange, blockedReason }: {
  clients: Client[]
  selected: Set<string>
  onChange: (next: Set<string>) => void
  blockedReason: (client: Client) => string | null
}) {
  const [search, setSearch] = useState('')
  const [uf, setUf] = useState('')
  const [city, setCity] = useState('')
  const [limit, setLimit] = useState(PAGE)

  const ufs = useMemo(() => [...new Set(clients.flatMap((c) => (c.estado ? [c.estado] : [])))].sort(), [clients])
  const cities = useMemo(() => [...new Set(clients.flatMap((c) => (c.cidade && c.estado === uf ? [c.cidade] : [])))].sort((a, b) => a.localeCompare(b)), [clients, uf])
  const shown = useMemo(() => {
    const q = normalize(search.trim())
    return clients.filter((c) => (!uf || c.estado === uf) && (!city || c.cidade === city) && (!q || normalize(`${c.codigo ?? ''} ${c.name}`).includes(q)))
  }, [clients, search, uf, city])
  const free = shown.filter((c) => !blockedReason(c))
  const allChosen = free.length > 0 && free.every((c) => selected.has(c.id))

  function toggle(id: string) {
    const next = new Set(selected)
    if (!next.delete(id)) next.add(id)
    onChange(next)
  }
  function toggleAll() {
    const next = new Set(selected)
    for (const c of free) { if (allChosen) next.delete(c.id); else next.add(c.id) }
    onChange(next)
  }

  const select = 'h-9 rounded-md border border-border bg-surface px-2 text-sm text-foreground disabled:opacity-60'
  return (
    <div className="space-y-2">
      <div className="flex flex-wrap gap-2">
        <SearchField className="w-full sm:w-64" label="Buscar cliente para vincular" placeholder="Nome ou código" value={search} onChange={setSearch} />
        <select aria-label="Estado" className={select} value={uf} onChange={(e) => { setUf(e.target.value); setCity('') }}>
          <option value="">Todos os estados</option>
          {ufs.map((u) => <option key={u} value={u}>{u}</option>)}
        </select>
        <select aria-label="Cidade" className={select} value={city} disabled={!uf} onChange={(e) => setCity(e.target.value)}>
          <option value="">Todas as cidades</option>
          {cities.map((c) => <option key={c} value={c}>{c}</option>)}
        </select>
      </div>
      <label className="flex w-fit cursor-pointer items-center gap-2 text-sm text-foreground">
        <input type="checkbox" checked={allChosen} disabled={free.length === 0} onChange={toggleAll} className="h-4 w-4 accent-[var(--color-accent)]" />
        Selecionar todos ({free.length})
      </label>
      <ul className="max-h-72 divide-y divide-border overflow-y-auto rounded-md border border-border">
        {shown.length === 0 && <li className="px-3 py-3 text-sm text-muted-foreground">Nenhum cliente para vincular com esse filtro.</li>}
        {shown.slice(0, limit).map((c) => {
          const reason = blockedReason(c)
          return (
            <li key={c.id}>
              <label className={`flex items-center gap-2 px-3 py-2 text-sm ${reason ? 'text-muted-foreground' : 'cursor-pointer text-foreground'}`}>
                <input type="checkbox" disabled={!!reason} checked={selected.has(c.id)} onChange={() => toggle(c.id)} className="h-4 w-4 flex-shrink-0 accent-[var(--color-accent)]" />
                <span className="min-w-0">
                  <span className="block truncate">{c.codigo ? `${c.codigo} - ${c.name}` : c.name}</span>
                  <span className="block text-xs text-muted-foreground">{reason ?? (c.cidade && c.estado ? `${c.cidade} (${c.estado})` : 'Sem estado/cidade')}</span>
                </span>
              </label>
            </li>
          )
        })}
      </ul>
      {shown.length > limit && (
        <button type="button" onClick={() => setLimit((l) => l + PAGE)} className="text-sm text-accent hover:underline">Mostrar mais {Math.min(PAGE, shown.length - limit)}</button>
      )}
    </div>
  )
}
