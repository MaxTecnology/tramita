import { useQuery } from '@tanstack/react-query'
import { api } from '@/lib/api'
import { LoadError } from '@/components/ui/load-error'
import { Card, CardContent } from '@/components/ui/card'
import { TrendingUp, Building2, TrendingDown } from 'lucide-react'

interface Revenue {
  mrr: number
  mrrAsaas: number
  mrrManual: number
  totalOrgsAtivas: number
  churn: number
}

export default function MasterDashboard() {
  const revenueQuery = useQuery<Revenue>({
    queryKey: ['master', 'revenue'],
    queryFn: () => api.get('/master/revenue').then((r) => r.data as Revenue),
  })

  const { data } = revenueQuery
  if (revenueQuery.isLoadingError) return <LoadError what="a receita" query={revenueQuery} />
  if (!data) return <div className="p-8 text-muted-foreground">Carregando...</div>

  return (
    <div className="p-8">
      <h1 className="text-xl font-bold text-foreground mb-6">Dashboard</h1>
      <div className="grid grid-cols-1 sm:grid-cols-3 gap-4">
        <StatCard
          label="MRR"
          value={brl(data.mrr)}
          hint={`Asaas ${brl(data.mrrAsaas)} · acerto direto ${brl(data.mrrManual)}`}
          icon={<TrendingUp size={20} />}
          iconColor="#1E3A5F"
        />
        <StatCard
          label="Orgs Ativas"
          value={String(data.totalOrgsAtivas)}
          icon={<Building2 size={20} />}
          iconColor="#378ADD"
        />
        <StatCard
          label="Churn"
          value={String(data.churn)}
          icon={<TrendingDown size={20} />}
          iconColor="#dc2626"
        />
      </div>
    </div>
  )
}

const brl = (n: number) => `R$ ${n.toLocaleString('pt-BR', { minimumFractionDigits: 2 })}`

function StatCard({
  label,
  value,
  hint,
  icon,
  iconColor,
}: {
  label: string
  value: string
  hint?: string
  icon: React.ReactNode
  iconColor: string
}) {
  return (
    <Card>
      <CardContent className="pt-6">
        <div className="flex items-center justify-between mb-3">
          <p className="text-sm text-muted-foreground">{label}</p>
          <span style={{ color: iconColor }}>{icon}</span>
        </div>
        <p className="text-3xl font-bold text-foreground">{value}</p>
        {hint && <p className="text-xs text-muted-foreground mt-1">{hint}</p>}
      </CardContent>
    </Card>
  )
}
