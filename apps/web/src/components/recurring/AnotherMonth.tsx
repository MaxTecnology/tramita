import { useState } from 'react'
import { addMonths } from '@/lib/recurring'
import { Button } from '@/components/ui/button'
import { MonthYearPicker } from '@/components/shared/MonthYearPicker'

// Adds a month to the ones offered as checkboxes
export function AnotherMonth({ from, onAdd }: { from: string; onAdd: (month: string) => void }) {
  const [month, setMonth] = useState(from)
  return (
    <div role="group" aria-label="Outro mês" className="flex flex-wrap items-center gap-2">
      <MonthYearPicker value={month} onChange={setMonth} />
      <Button type="button" size="sm" variant="outline" onClick={() => { onAdd(month); setMonth(addMonths(month, 1)) }}>Incluir mês</Button>
    </div>
  )
}
