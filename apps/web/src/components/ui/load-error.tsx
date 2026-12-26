import { cn } from '@/lib/utils'
import { Button } from './button'

// The part of a query these need. `isLoadingError` = failed with nothing to show; when a refresh fails
// the data already on screen stays, and nothing is said.
export interface LoadableQuery {
  isPending: boolean
  isLoadingError: boolean
  error: unknown
  refetch: () => unknown
}

function statusOf(error: unknown): number | undefined {
  return (error as { response?: { status?: number } } | null)?.response?.status
}

export function isNotFound(error: unknown): boolean {
  return statusOf(error) === 404
}

// Takes the place of a list, a form or a page whose request failed. `what` carries its article: "as guias".
export function LoadError({ what, query, className }: { what: string; query: LoadableQuery; className?: string }) {
  const missing = isNotFound(query.error)
  const forbidden = statusOf(query.error) === 403
  return (
    <div role="alert" className={cn('flex flex-col items-center gap-3 px-4 py-12 text-center', className)}>
      <div>
        <p className="text-sm font-medium text-foreground">
          {missing ? `Não encontramos ${what}.` : forbidden ? `Seu perfil não pode ver ${what}.` : `Não foi possível carregar ${what}.`}
        </p>
        <p className="mt-1 text-xs text-muted-foreground">
          {missing ? 'Pode ter sido removido.' : forbidden ? 'Fale com o administrador, se precisar.' : 'Verifique sua conexão e tente de novo.'}
        </p>
      </div>
      {!missing && !forbidden && <Button type="button" variant="outline" size="sm" onClick={() => void query.refetch()}>Tentar de novo</Button>}
    </div>
  )
}

function joined(names: string[]): string {
  return names.length < 2 ? names.join('') : `${names.slice(0, -1).join(', ')} e ${names[names.length - 1]}`
}

// For what supports the screen (filters, selects, counters): one line naming what is missing. A 403 is
// not a failure: the person's role does not have that list, and the screen already works without it.
export function LoadNotice({ queries, className }: { queries: [what: string, query: LoadableQuery][]; className?: string }) {
  const failed = queries.filter(([, q]) => q.isLoadingError && statusOf(q.error) !== 403)
  if (failed.length === 0) return null
  return (
    <div role="alert" className={cn('flex flex-wrap items-center justify-between gap-2 rounded-md bg-warning-bg px-3 py-2 text-sm text-warning-text', className)}>
      <span>Não foi possível carregar {joined(failed.map(([what]) => what))}.</span>
      <button type="button" onClick={() => failed.forEach(([, q]) => void q.refetch())} className="font-medium underline underline-offset-2 hover:no-underline">
        Tentar de novo
      </button>
    </div>
  )
}
