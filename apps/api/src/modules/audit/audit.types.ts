// What the audit trail records. The catalog grows delivery by delivery
// (docs/superpowers/specs/2026-12-19-prova-e-auditoria-design.md, "Catálogo de ações").
export type AuditAction =
  | 'task.deleted'
  | 'task.regenerated'
  | 'task.regenerated_linked'
  | 'task.adjusted'
  | 'task.replaced'
  | 'task.disregarded'
  | 'task.reconsidered'
  | 'template_import.confirmed'
  | 'recurring.rule_changed'
  | 'recurring.occurrence_skipped'
  | 'recurring.batch_started'
  | 'recurring.batch_finished'
  | 'recurring.updates_started'
  | 'portal_invites.started'
  | 'portal_invites.extended'
  | 'portal_invites.cancelled'

export interface AuditEvent {
  // null: events without an office (Master, system) — they go to the '_system' chain.
  organizationId: string | null
  action: AuditAction
  entityType: 'task' | 'template_import' | 'portal_invite_run' | 'organization' | 'recurring_template' | 'recurring_batch'
  entityId: string
  clientId: string | null
  // Ready-to-show pt-BR sentence.
  summary: string
  reason?: string
  // { field: [before, after] }, only fields that changed. Never secrets (passwords, tokens).
  changes?: Record<string, [unknown, unknown]>
  // Copy of what was removed.
  snapshot?: Record<string, unknown>
}

export interface AuditActor {
  type: 'user' | 'client_user' | 'master' | 'system'
  id: string | null
  // Name and role at the time of the action.
  name: string | null
  role: string | null
  ip: string | null
  userAgent: string | null
}
