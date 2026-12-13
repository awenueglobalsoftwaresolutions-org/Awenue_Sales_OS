import { useState } from 'react'
import { Plus, ShieldCheck, UserCheck, UserMinus, Users } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import { listProfiles } from '../../services/lookups'
import {
  addProjectMembers,
  listProjectMembers,
  listTeams,
  MEMBER_ROLES,
  MEMBER_STATUSES,
  removeProjectMember,
  updateProjectMember,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

const STATUS_TONE = { Active: 'green', Invited: 'blue', Suspended: 'amber', Removed: 'gray' }

export default function ProjectTeamTab({ project, userId, canEdit, onChanged }) {
  const members = useFetch(() => listProjectMembers(project.id), [project.id])
  const profiles = useFetch(listProfiles, [])
  const teams = useFetch(listTeams, [])

  const [adding, setAdding] = useState(false)
  const [assignMode, setAssignMode] = useState('individual') // 'individual' | 'multi' | 'team'
  const [selectedUsers, setSelectedUsers] = useState([])
  const [selectedTeamId, setSelectedTeamId] = useState('')
  const [role, setRole] = useState('Developer')
  const [responsibility, setResponsibility] = useState('')
  const [status, setStatus] = useState('Active')
  const [busy, setBusy] = useState(false)

  const activeMembers = (members.data || []).filter((m) => m.status !== 'Removed')
  const currentLead = activeMembers.find((m) => m.role === 'Project Lead')

  const handleAssign = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      let userIds = []
      if (assignMode === 'team') {
        const team = (teams.data || []).find((t) => t.id === selectedTeamId)
        userIds = (team?.members || []).map((m) => m.user_id)
        if (!userIds.length) throw new Error('Selected team has no members.')
      } else {
        userIds = selectedUsers
        if (!userIds.length) throw new Error('Select at least one user.')
      }

      if (role === 'Project Lead' && userIds.length > 1) {
        throw new Error('Only 1 Project Lead can be assigned at a time.')
      }

      // If assigning a new Project Lead, demote existing lead to Developer non-destructively
      if (role === 'Project Lead' && currentLead && currentLead.user_id !== userIds[0]) {
        await updateProjectMember(currentLead.id, { role: 'Developer' })
      }

      await addProjectMembers({
        projectId: project.id,
        workspaceId: project.workspace_id,
        assignedBy: userId,
        members: userIds.map((uid) => ({
          user_id: uid,
          role,
          responsibility: responsibility.trim() || null,
          status,
        })),
      })

      toast.success('Team updated')
      setAdding(false)
      setSelectedUsers([])
      setSelectedTeamId('')
      setResponsibility('')
      members.reload()
      onChanged?.()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const changeRole = async (m, newRole) => {
    try {
      if (newRole === 'Project Lead' && currentLead && currentLead.id !== m.id) {
        await updateProjectMember(currentLead.id, { role: 'Developer' })
      }
      await updateProjectMember(m.id, { role: newRole })
      toast.success('Role updated')
      members.reload()
      onChanged?.()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const changeStatus = async (m, newStatus) => {
    try {
      await updateProjectMember(m.id, { status: newStatus })
      toast.success('Member status updated')
      members.reload()
      onChanged?.()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const handleRemove = async (m) => {
    try {
      await removeProjectMember(m.id)
      toast.success('Member removed from active roster')
      members.reload()
      onChanged?.()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  if (members.loading && !members.data) return <Spinner className="py-10" />
  if (members.error) return <ErrorState message={members.error} onRetry={members.reload} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h3 className="text-sm font-semibold text-ink-900">Project Team ({activeMembers.length})</h3>
          <p className="text-xs text-ink-500">
            1 Project Lead max. Removing a member marks them Removed non-destructively.
          </p>
        </div>
        {canEdit && (
          <button className="btn-primary !py-2" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />Assign member / team
          </button>
        )}
      </div>

      <div className="overflow-hidden rounded-2xl border border-ink-100 bg-white shadow-card">
        <table className="w-full text-left text-sm">
          <thead className="border-b border-ink-100 bg-ink-50 text-xs font-medium text-ink-500">
            <tr>
              <th className="px-4 py-3">Member</th>
              <th className="px-4 py-3">Role</th>
              <th className="px-4 py-3">Responsibility</th>
              <th className="px-4 py-3">Status</th>
              <th className="px-4 py-3">Assigned</th>
              {canEdit && <th className="px-4 py-3 text-right">Actions</th>}
            </tr>
          </thead>
          <tbody className="divide-y divide-ink-100">
            {activeMembers.map((m) => (
              <tr key={m.id} className="hover:bg-ink-50/50">
                <td className="px-4 py-3">
                  <div className="flex items-center gap-2">
                    <div className="grid h-8 w-8 shrink-0 place-items-center rounded-full bg-brand-50 text-xs font-semibold text-brand-700">
                      {(m.user?.full_name || '?')[0]}
                    </div>
                    <div>
                      <p className="font-medium text-ink-900">{m.user?.full_name || 'Unknown'}</p>
                      <p className="text-xs text-ink-500">{m.user?.email}</p>
                    </div>
                  </div>
                </td>
                <td className="px-4 py-3">
                  {canEdit ? (
                    <select className="input !py-1 text-xs" value={m.role} onChange={(e) => changeRole(m, e.target.value)} aria-label={`Role for ${m.user?.full_name}`}>
                      {MEMBER_ROLES.map((r) => <option key={r.value} value={r.value}>{r.label}</option>)}
                    </select>
                  ) : (
                    <Badge tone={m.role === 'Project Lead' ? 'indigo' : 'gray'}>{m.role}</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-ink-600">{m.responsibility || '—'}</td>
                <td className="px-4 py-3">
                  {canEdit ? (
                    <select className="input !py-1 text-xs" value={m.status} onChange={(e) => changeStatus(m, e.target.value)} aria-label={`Status for ${m.user?.full_name}`}>
                      {MEMBER_STATUSES.filter((s) => s.value !== 'Removed').map((s) => <option key={s.value} value={s.value}>{s.label}</option>)}
                    </select>
                  ) : (
                    <Badge tone={STATUS_TONE[m.status]}>{m.status}</Badge>
                  )}
                </td>
                <td className="px-4 py-3 text-xs text-ink-500">{fmtDay(m.created_at)}</td>
                {canEdit && (
                  <td className="px-4 py-3 text-right">
                    <button className="btn-ghost !p-1.5 text-red-600 hover:bg-red-50" title="Remove member" onClick={() => handleRemove(m)}>
                      <UserMinus className="h-4 w-4" />
                    </button>
                  </td>
                )}
              </tr>
            ))}
            {!activeMembers.length && (
              <tr>
                <td colSpan={canEdit ? 6 : 5} className="px-4 py-8 text-center text-sm text-ink-500">
                  No team members assigned yet. Assign a Project Lead and developers to get started.
                </td>
              </tr>
            )}
          </tbody>
        </table>
      </div>

      <Modal open={adding} title="Assign Project Team" onClose={() => setAdding(false)} size="md">
        <form onSubmit={handleAssign} className="space-y-4">
          <div className="flex gap-2">
            {[
              ['individual', 'Individual', UserCheck],
              ['multi', 'Multi-Developer', Users],
              ['team', 'Existing Team', ShieldCheck],
            ].map(([k, l, Icon]) => (
              <button key={k} type="button" onClick={() => { setAssignMode(k); setSelectedUsers([]) }}
                className={`flex flex-1 items-center justify-center gap-1.5 rounded-xl border px-3 py-2 text-xs font-medium transition ${assignMode === k ? 'border-brand-600 bg-brand-50 text-brand-700' : 'border-ink-200 text-ink-600 hover:bg-ink-50'}`}>
                <Icon className="h-3.5 w-3.5" />{l}
              </button>
            ))}
          </div>

          {assignMode === 'team' ? (
            <Field label="Select Team" required>
              <select className="input" value={selectedTeamId} onChange={(e) => setSelectedTeamId(e.target.value)} required>
                <option value="">Choose a team...</option>
                {(teams.data || []).map((t) => (
                  <option key={t.id} value={t.id}>{t.name} ({t.members?.length || 0} members)</option>
                ))}
              </select>
            </Field>
          ) : assignMode === 'individual' ? (
            <Field label="Select User" required>
              <select className="input" value={selectedUsers[0] || ''} onChange={(e) => setSelectedUsers(e.target.value ? [e.target.value] : [])} required>
                <option value="">Choose a user...</option>
                {(profiles.data || []).map((u) => (
                  <option key={u.id} value={u.id}>{u.full_name} ({u.role || 'member'})</option>
                ))}
              </select>
            </Field>
          ) : (
            <Field label="Select Developers" required>
              <div className="max-h-44 space-y-1 overflow-y-auto rounded-xl border border-ink-200 p-2">
                {(profiles.data || []).map((u) => {
                  const checked = selectedUsers.includes(u.id)
                  return (
                    <label key={u.id} className="flex cursor-pointer items-center gap-2 rounded-lg px-2 py-1.5 text-sm hover:bg-ink-50">
                      <input type="checkbox" checked={checked}
                        onChange={() => setSelectedUsers((prev) => checked ? prev.filter((id) => id !== u.id) : [...prev, u.id])} />
                      <span className="font-medium text-ink-800">{u.full_name}</span>
                      <span className="text-xs text-ink-400">{u.role}</span>
                    </label>
                  )
                })}
              </div>
            </Field>
          )}

          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Role">
              <select className="input" value={role} onChange={(e) => setRole(e.target.value)}>
                {MEMBER_ROLES.filter((r) => assignMode === 'individual' || r.value !== 'Project Lead').map((r) => (
                  <option key={r.value} value={r.value}>{r.label}</option>
                ))}
              </select>
            </Field>
            <Field label="Initial Status">
              <select className="input" value={status} onChange={(e) => setStatus(e.target.value)}>
                {MEMBER_STATUSES.filter((s) => s.value !== 'Removed').map((s) => (
                  <option key={s.value} value={s.value}>{s.label}</option>
                ))}
              </select>
            </Field>
          </div>

          <Field label="Responsibility">
            <input className="input" placeholder="e.g. Frontend architecture, API integration" value={responsibility} onChange={(e) => setResponsibility(e.target.value)} />
          </Field>

          <FormFooter busy={busy} onCancel={() => setAdding(false)} label="Assign to project" />
        </form>
      </Modal>
    </div>
  )
}
