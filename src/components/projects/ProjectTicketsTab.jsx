import { useState } from 'react'
import { ArrowRightCircle, Plus } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { createTicket, listTicketsForProject, TICKET_CATEGORIES, TICKET_STATUSES } from '../../services/projects'
import { convertTicketToTask } from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDateTime } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import TicketForm from './TicketForm'

const label = (list, v) => list.find((x) => x.value === v)?.label || v

export default function ProjectTicketsTab({ project, userId, canCreate, canEdit, onOpen }) {
  const tickets = useFetch(() => listTicketsForProject(project.id), [project.id])
  const [raising, setRaising] = useState(false)
  const [convertingId, setConvertingId] = useState(null)

  const handleConvert = async (e, ticket) => {
    e.stopPropagation()
    setConvertingId(ticket.id)
    try {
      await convertTicketToTask({
        ticket,
        projectId: project.id,
        workspaceId: project.workspace_id,
        userId,
      })
      toast.success(`Ticket TKT-${String(ticket.ticket_number).padStart(4, '0')} converted to task`)
      tickets.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setConvertingId(null)
    }
  }

  return (
    <div className="space-y-4">
      {canCreate && (
        <div className="flex justify-end">
          <button className="btn-primary !py-2" onClick={() => setRaising(true)}>
            <Plus className="h-4 w-4" />Raise ticket
          </button>
        </div>
      )}
      {tickets.loading && !tickets.data ? <Spinner className="py-6" /> : tickets.error ? <ErrorState message={tickets.error} onRetry={tickets.reload} /> : (
        <ul className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
          {(tickets.data || []).map((t) => (
            <li key={t.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3 hover:bg-brand-50/40">
              <button onClick={() => onOpen(t.id)} className="min-w-0 flex-1 text-left">
                <p className="truncate text-sm font-medium text-ink-900">
                  TKT-{String(t.ticket_number).padStart(4, '0')} · {t.subject}
                </p>
                <p className="text-xs text-ink-500">{label(TICKET_CATEGORIES, t.category)} · {fmtDateTime(t.created_at)}</p>
              </button>
              <div className="flex items-center gap-2">
                {canEdit && !t.converted_task_id && (
                  <button type="button" disabled={convertingId === t.id} onClick={(e) => handleConvert(e, t)}
                    className="inline-flex items-center gap-1 rounded-xl border border-ink-200 bg-white px-2.5 py-1 text-xs font-medium text-ink-700 hover:bg-ink-50">
                    <ArrowRightCircle className="h-3.5 w-3.5 text-brand-600" />
                    {convertingId === t.id ? 'Converting...' : 'Convert to Task'}
                  </button>
                )}
                {t.converted_task_id && <Badge tone="indigo">Converted to Task</Badge>}
                <Badge tone={['resolved', 'closed'].includes(t.status) ? 'green' : t.status === 'open' ? 'amber' : 'blue'}>
                  {label(TICKET_STATUSES, t.status)}
                </Badge>
              </div>
            </li>
          ))}
          {!(tickets.data || []).length && (
            <li className="px-4 py-8 text-center text-sm text-ink-500">No support tickets for this project.</li>
          )}
        </ul>
      )}
      <Modal open={raising} title="Raise a support ticket" onClose={() => setRaising(false)} size="lg">
        {raising && (
          <TicketForm
            lockOrg
            lockProject
            initial={{ organization_id: project.organization_id, project_id: project.id }}
            onCancel={() => setRaising(false)}
            onSubmit={async (v) => {
              await createTicket({ ...v, assigned_to: v.assigned_to || null }, { workspaceId: project.workspace_id, userId })
              toast.success('Ticket raised')
              setRaising(false)
              tickets.reload()
            }}
          />
        )}
      </Modal>
    </div>
  )
}
