import type { ReactNode } from 'react'
import { TramitaLogo } from '@/components/brand/TramitaLogo'

// Public pages around signing in (login, forgot password, create password): the brand panel on wide
// screens, the form on the right
export function AuthShell({ children, tagline }: { children: ReactNode; tagline?: string }) {
  return (
    <div className="min-h-screen flex">
      <div className="hidden lg:flex lg:w-1/2 bg-[#0B1F3F] flex-col items-center justify-center p-12 text-white">
        <img src="/brand/tramita-logo-horizontal-branco.svg" alt="" className="w-80 max-w-full" />
        <p className="mt-3 text-[#B8C4D6] text-sm">by AutoHubs</p>
        <p className="mt-8 text-center text-[#B8C4D6] text-sm max-w-xs leading-relaxed">
          {tagline ?? 'Acompanhe processos entre escritórios contábeis e seus clientes em tempo real.'}
        </p>
      </div>

      <div className="flex-1 flex items-center justify-center p-6 sm:p-8 bg-surface">
        <div className="w-full max-w-sm">
          <h1 className="mb-8 lg:sr-only">
            <TramitaLogo className="h-8 w-auto text-brand lg:hidden" aria-hidden />
            <span className="sr-only">Tramita — Gestão de processos contábeis</span>
          </h1>
          {children}
        </div>
      </div>
    </div>
  )
}
