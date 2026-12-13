import { useEffect, useMemo, useState } from 'react'
import { useForm } from 'react-hook-form'
import { zodResolver } from '@hookform/resolvers/zod'
import { z } from 'zod'
import { CheckSquare, Copy, History, Pencil, Plus, Shield, Sparkles, Trash2, UserPlus, Zap } from 'lucide-react'
import { toast } from 'sonner'
import { useAuth } from '../../contexts/AuthContext'
import { useFetch } from '../../hooks/useFetch'
import { useFormSubmit } from '../../hooks/useFormSubmit'
import { friendlyError } from '../../lib/errors'
import { ACTION_LABELS, ACTION_ORDER, MODULE_LABELS, UPCOMING_MODULES } from '../../constants/permissions'
import {
  assignUsersToRole,
  createRole,
  deleteRole,
  duplicateRole,
  listPermissions,
  listRbacAuditLogs,
  listRolePermissions,
  listRoles,
  listUsers,
  reassignAndDeleteRole,
  saveRolePermissions,
  updateRole,
} from '../../services/settings'
import { Field, FormError, FormFooter } from '../../components/forms/FormParts'
import Badge from '../../components/common/Badge'
import ConfirmDialog from '../../components/common/ConfirmDialog'
import ErrorState from '../../components/common/ErrorState'
import Modal from '../../components/common/Modal'
import Spinner from '../../components/common/Spinner'
import { Card } from './Sections'

const schema = z.object({ name: z.string().trim().min(1, 'Enter a role name').max(60), description: z.string().trim().max(200).optional() })

function NewRoleModal({ onClose, onDone }) {
  const { profile } = useAuth()
  const form = useForm({ resolver: zodResolver(schema), defaultValues: { name: '', description: '' } })
  const { submit, formError } = useFormSubmit(form, async (v) => { const r = await createRole(v, profile); toast.success('Role created. Now choose its permissions.'); onDone(r.id) })
  return (
    <Modal open title="New role" onClose={() => !form.formState.isSubmitting && onClose()} size="sm">
      <form onSubmit={submit} noValidate>
        <FormError message={formError} />
        <div className="space-y-4">
          <Field label="Role name" required error={form.formState.errors.name?.message}><input autoFocus className="input" placeholder="e.g. Support Agent" {...form.register('name')} /></Field>
          <Field label="Description"><input className="input" {...form.register('description')} /></Field>
        </div>
        <FormFooter busy={form.formState.isSubmitting} onCancel={onClose} label="Create role" />
      </form>
    </Modal>
  )
}

export default function RolesSection() {
  const { can } = useAuth()
  const editable = can('roles.manage')
  const roles = useFetch(listRoles, [])
  const users = useFetch(listUsers, [])
  const catalog = useFetch(listPermissions, [])
  const [selectedId, setSelectedId] = useState(null)
  const roleId = selectedId || roles.data?.[0]?.id
  const role = roles.data?.find((r) => r.id === roleId)
  const saved = useFetch(() => (roleId ? listRolePermissions(roleId) : Promise.resolve([])), [roleId])
  const [draft, setDraft] = useState(new Set())
  const [saving, setSaving] = useState(false)
  const [creating, setCreating] = useState(false)
  const [editingRole, setEditingRole] = useState(null)
  const [deleting, setDeleting] = useState(false)
  const [duplicatingRole, setDuplicatingRole] = useState(null)
  const [assigningRole, setAssigningRole] = useState(null)
  const [showAudit, setShowAudit] = useState(false)
  const [cloningRole, setCloningRole] = useState(false)

  // Delete / Reassign state
  const [reassignKey, setReassignKey] = useState('')
  const [deleteBusy, setDeleteBusy] = useState(false)

  // Duplicate state
  const [dupName, setDupName] = useState('')
  const [dupDesc, setDupDesc] = useState('')
  const [dupBusy, setDupBusy] = useState(false)

  // Assign users state
  const [userSearch, setUserSearch] = useState('')
  const [selectedUserIds, setSelectedUserIds] = useState([])
  const [assignBusy, setAssignBusy] = useState(false)

  const auditLogs = useFetch(() => (showAudit ? listRbacAuditLogs() : Promise.resolve([])), [showAudit])

  useEffect(() => { if (saved.data) setDraft(new Set(saved.data)) }, [saved.data])
  const modules = useMemo(() => { const m = new Map(); (catalog.data || []).forEach((p) => { if (!m.has(p.module)) m.set(p.module, new Map()); m.get(p.module).set(p.action, p.key) }); return m }, [catalog.data])
  const userCount = (key) => (users.data || []).filter((u) => u.role === key).length

  const base = new Set(saved.data || [])
  const add = [...draft].filter((k) => !base.has(k)); const remove = [...base].filter((k) => !draft.has(k))
  const dirty = add.length + remove.length > 0
  const locked = !editable || role?.key === 'super_admin'
  const toggle = (key) => setDraft((d) => { const n = new Set(d); n.has(key) ? n.delete(key) : n.add(key); return n })

  // Quick module row actions: 'view' | 'full' | 'none'
  const setModuleRow = (moduleKey, mode) => {
    if (locked) return
    const actionsMap = modules.get(moduleKey)
    if (!actionsMap) return

    setDraft((prev) => {
      const next = new Set(prev)
      const allRowKeys = Array.from(actionsMap.values())

      if (mode === 'none') {
        allRowKeys.forEach((k) => next.delete(k))
      } else if (mode === 'view') {
        allRowKeys.forEach((k) => next.delete(k))
        const viewKey = actionsMap.get('view')
        if (viewKey) next.add(viewKey)
      } else if (mode === 'full') {
        allRowKeys.forEach((k) => next.add(k))
      }
      return next
    })
  }

  // Clone/copy permissions from another role
  const handleCopyFromRole = async (sourceRoleId) => {
    if (!sourceRoleId || locked) return
    setCloningRole(true)
    try {
      const sourcePerms = await listRolePermissions(sourceRoleId)
      setDraft(new Set(sourcePerms))
      const sourceRole = roles.data?.find((r) => r.id === sourceRoleId)
      toast.success(`Copied permissions from "${sourceRole?.name || 'role'}"! Remember to save.`)
    } catch (e) {
      toast.error(friendlyError(e))
    } finally {
      setCloningRole(false)
    }
  }

  const save = async () => {
    setSaving(true)
    try { await saveRolePermissions(roleId, add, remove); toast.success('Permissions saved'); saved.reload() } catch (e) { toast.error(friendlyError(e)) } finally { setSaving(false) }
  }

  if ((roles.loading && !roles.data) || (catalog.loading && !catalog.data)) return <Spinner className="py-16" />
  if (roles.error || catalog.error) return <ErrorState message={roles.error || catalog.error} onRetry={() => { roles.reload(); catalog.reload() }} />

  return (
    <Card
      title="Roles & Permissions"
      description="Manage user roles, control module access, and configure permissions across your organization."
      actions={
        <div className="flex flex-wrap items-center gap-2">
          {editable && (
            <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => setShowAudit(true)}>
              <History className="h-3.5 w-3.5" />Audit Log
            </button>
          )}
          {editable && (
            <button type="button" className="btn-primary !py-1.5 text-xs" onClick={() => setCreating(true)}>
              <Plus className="h-3.5 w-3.5" />Add New Role
            </button>
          )}
        </div>
      }
    >
      {!editable && <p className="mb-3 rounded-lg bg-ink-50 p-3 text-sm text-ink-700">You can view roles but not change them.</p>}
      <div className="flex flex-col gap-5 lg:flex-row">
        <div className="shrink-0 lg:w-56">
          <ul className="space-y-1" aria-label="Roles">
            {roles.data.map((r) => (
              <li key={r.id} className="group flex items-center gap-1">
                <button onClick={() => setSelectedId(r.id)} className={`min-w-0 flex-1 rounded-lg px-3 py-2 text-left text-sm ${r.id === roleId ? 'bg-brand-50 font-semibold text-brand-700' : 'hover:bg-ink-100'}`}>
                  <span className="block truncate">{r.name}</span>
                  <span className="text-xs font-normal text-ink-500">{userCount(r.key)} {userCount(r.key) === 1 ? 'user' : 'users'}{r.is_system ? ' · built-in' : ''}</span>
                </button>
                {editable && r.key !== 'super_admin' ? (
                  <button
                    type="button"
                    title={`Delete ${r.name}`}
                    aria-label={`Delete ${r.name}`}
                    onClick={() => {
                      const adminActive = (roles.data || []).some((x) => x.key === 'admin' && x.is_active !== false && x.id !== r.id)
                      setReassignKey(adminActive ? 'admin' : '')
                      setSelectedId(r.id)
                      setDeleting(true)
                    }}
                    className="shrink-0 rounded-lg p-1.5 text-red-500 hover:bg-red-50 hover:text-red-700"
                  >
                    <Trash2 className="h-4 w-4" />
                  </button>
                ) : r.key === 'super_admin' ? (
                  <span className="shrink-0 rounded-md bg-ink-100 px-1.5 py-0.5 text-[10px] font-medium text-ink-500">Protected</span>
                ) : null}
              </li>
            ))}
          </ul>
          {editable && <button className="btn-ghost mt-3 w-full border border-ink-300" onClick={() => setCreating(true)}><Plus className="h-4 w-4" />New role</button>}
        </div>

        <div className="min-w-0 flex-1">
          {role && (
            <>
              <div className="mb-3 flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h3 className="font-semibold text-ink-900">{role.name}</h3>
                  <p className="text-xs text-ink-500">{role.description || 'Configurable role permissions across all system modules.'}</p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  {editable && (
                    <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => { setAssigningRole(role); setSelectedUserIds([]); setUserSearch('') }}>
                      <UserPlus className="h-3.5 w-3.5" />Assign Users
                    </button>
                  )}
                  {editable && (
                    <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => { setDuplicatingRole(role); setDupName(`${role.name} Copy`); setDupDesc(role.description || '') }}>
                      <Copy className="h-3.5 w-3.5" />Duplicate
                    </button>
                  )}
                  {editable && role.key !== 'super_admin' && (
                    <button type="button" className="btn-outline !py-1.5 text-xs" onClick={() => setEditingRole({ ...role })}>
                      <Pencil className="h-3.5 w-3.5" />Edit
                    </button>
                  )}
                  {editable && role.key !== 'super_admin' && (
                    <button
                      type="button"
                      className="btn-ghost !text-red-600 hover:!bg-red-50"
                      onClick={() => {
                        const adminActive = (roles.data || []).some((x) => x.key === 'admin' && x.is_active !== false && x.id !== role.id)
                        setReassignKey(adminActive ? 'admin' : '')
                        setDeleting(true)
                      }}
                    >
                      <Trash2 className="h-4 w-4" />Delete role
                    </button>
                  )}
                  {!locked && (
                    <>
                      <button className="btn-ghost" disabled={!dirty || saving} onClick={() => setDraft(new Set(saved.data))}>Reset</button>
                      <button className="btn-primary" disabled={!dirty || saving} onClick={save}>
                        {saving ? 'Saving…' : dirty ? `Save changes (${add.length + remove.length})` : 'Save permissions'}
                      </button>
                    </>
                  )}
                </div>
              </div>

              {/* Fast Clone / Copy Toolbar */}
              {!locked && (
                <div className="mb-3 flex flex-wrap items-center justify-between gap-2 rounded-xl border border-brand-100 bg-brand-50/50 p-2.5 text-xs">
                  <div className="flex items-center gap-1.5 font-medium text-brand-900">
                    <Sparkles className="h-3.5 w-3.5 text-brand-600" />
                    <span>Quick Template Helper:</span>
                  </div>
                  <div className="flex items-center gap-2">
                    <span className="text-ink-500">Copy setup from:</span>
                    <select
                      className="rounded border border-ink-200 bg-white px-2 py-1 text-xs text-ink-800 shadow-2xs"
                      defaultValue=""
                      disabled={cloningRole || saving}
                      onChange={(e) => {
                        if (e.target.value) {
                          handleCopyFromRole(e.target.value)
                          e.target.value = ''
                        }
                      }}
                    >
                      <option value="" disabled>Select existing role...</option>
                      {roles.data.filter((r) => r.id !== role.id && r.key !== 'super_admin').map((r) => (
                        <option key={r.id} value={r.id}>{r.name} ({r.is_system ? 'Built-in' : 'Custom'})</option>
                      ))}
                    </select>
                  </div>
                </div>
              )}

              {role.key === 'super_admin' && <p className="mb-3 rounded-lg bg-ink-50 p-3 text-sm text-ink-700">Super Admin always has every permission and cannot be modified.</p>}

              {saved.loading && !saved.data ? <Spinner /> : (
                <div className="overflow-x-auto rounded-lg border border-ink-100">
                  <table className="w-full min-w-[720px] text-sm">
                    <thead className="bg-ink-50 text-xs font-semibold text-ink-500">
                      <tr>
                        <th className="px-4 py-2.5 text-left">Module</th>
                        <th className="px-2 py-2.5 text-center text-[11px] font-normal text-ink-400">Quick Row</th>
                        {ACTION_ORDER.map((a) => <th key={a} className="px-2 py-2.5 text-center">{ACTION_LABELS[a]}</th>)}
                      </tr>
                    </thead>
                    <tbody className="divide-y divide-ink-100">
                      {[...modules.entries()].map(([module, actions]) => (
                        <tr key={module} className="hover:bg-ink-50/30 transition-colors">
                          <td className="px-4 py-2 font-medium">
                            {MODULE_LABELS[module] || module}
                            {UPCOMING_MODULES.includes(module) && <span className="ml-2"><Badge>Coming soon</Badge></span>}
                          </td>
                          <td className="px-2 py-1.5 text-center">
                            {!locked && (
                              <div className="inline-flex items-center gap-1 rounded bg-ink-100/70 p-0.5 text-[10px]">
                                <button
                                  type="button"
                                  title="Grant View Only"
                                  onClick={() => setModuleRow(module, 'view')}
                                  className="rounded px-1.5 py-0.5 hover:bg-white text-ink-700 font-medium transition"
                                >
                                  View
                                </button>
                                <button
                                  type="button"
                                  title="Grant Full Actions"
                                  onClick={() => setModuleRow(module, 'full')}
                                  className="rounded px-1.5 py-0.5 hover:bg-white text-brand-700 font-semibold transition"
                                >
                                  Full
                                </button>
                                <button
                                  type="button"
                                  title="Clear All in Row"
                                  onClick={() => setModuleRow(module, 'none')}
                                  className="rounded px-1.5 py-0.5 hover:bg-white text-rose-600 transition"
                                >
                                  Clear
                                </button>
                              </div>
                            )}
                          </td>
                          {ACTION_ORDER.map((a) => {
                            const key = actions.get(a)
                            return (
                              <td key={a} className="px-2 py-2 text-center">
                                {key ? (
                                  <input
                                    type="checkbox"
                                    className="h-4 w-4 rounded accent-brand-600 cursor-pointer"
                                    disabled={locked || saving}
                                    checked={draft.has(key)}
                                    onChange={() => toggle(key)}
                                    aria-label={`${role.name}: ${ACTION_LABELS[a]} ${MODULE_LABELS[module] || module}`}
                                  />
                                ) : (
                                  <span className="text-ink-300">–</span>
                                )}
                              </td>
                            )
                          })}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
              <ul className="mt-3 space-y-1 text-xs text-ink-500">
                <li><strong>Manage</strong> includes every other action in that module and covers all records, not just your own.</li>
                <li>Without Manage, View, Edit and Delete apply to records a person owns, created, or that belong to their team.</li>
                <li><strong>Assign</strong> controls who can reassign leads, deals and tasks to other people.</li>
              </ul>
            </>
          )}
        </div>
      </div>
      {creating && <NewRoleModal onClose={() => setCreating(false)} onDone={(id) => { setCreating(false); setSelectedId(id); roles.reload() }} />}

      {/* Edit Role Modal */}
      <Modal open={Boolean(editingRole)} title={`Edit Role · ${editingRole?.name || ''}`} onClose={() => setEditingRole(null)} size="sm">
        {editingRole && (
          <form onSubmit={async (e) => {
            e.preventDefault()
            try {
              await updateRole(editingRole.id, { name: editingRole.name.trim(), description: editingRole.description?.trim() || '', is_active: editingRole.is_active ?? true })
              toast.success('Role updated')
              setEditingRole(null)
              roles.reload()
            } catch (err) { toast.error(friendlyError(err)) }
          }} className="space-y-4">
            <Field label="Role Name" required><input className="input" value={editingRole.name} onChange={(e) => setEditingRole({ ...editingRole, name: e.target.value })} required /></Field>
            <Field label="Description"><textarea rows={2} className="input" value={editingRole.description || ''} onChange={(e) => setEditingRole({ ...editingRole, description: e.target.value })} /></Field>
            <label className="flex items-center gap-2 text-sm text-ink-700">
              <input type="checkbox" checked={editingRole.is_active !== false} onChange={(e) => setEditingRole({ ...editingRole, is_active: e.target.checked })} />
              Active
            </label>
            <FormFooter busy={false} onCancel={() => setEditingRole(null)} label="Save Changes" />
          </form>
        )}
      </Modal>

      {/* Duplicate Role Modal */}
      <Modal open={Boolean(duplicatingRole)} title={`Duplicate Role · ${duplicatingRole?.name || ''}`} onClose={() => !dupBusy && setDuplicatingRole(null)} size="sm">
        {duplicatingRole && (
          <form onSubmit={async (e) => {
            e.preventDefault()
            setDupBusy(true)
            try {
              const created = await duplicateRole(duplicatingRole.id, dupName, dupDesc)
              toast.success('Role duplicated')
              setDuplicatingRole(null)
              setSelectedId(created.id)
              roles.reload()
            } catch (err) { toast.error(friendlyError(err)) } finally { setDupBusy(false) }
          }} className="space-y-4">
            <Field label="New Role Name" required><input className="input" value={dupName} onChange={(e) => setDupName(e.target.value)} required /></Field>
            <Field label="Description"><textarea rows={2} className="input" value={dupDesc} onChange={(e) => setDupDesc(e.target.value)} /></Field>
            <FormFooter busy={dupBusy} onCancel={() => setDuplicatingRole(null)} label="Duplicate Role" />
          </form>
        )}
      </Modal>

      {/* Assign Users Modal */}
      <Modal open={Boolean(assigningRole)} title={`Assign Users to ${assigningRole?.name || ''}`} onClose={() => !assignBusy && setAssigningRole(null)} size="md">
        {assigningRole && (
          <form onSubmit={async (e) => {
            e.preventDefault()
            if (!selectedUserIds.length) { toast.error('Select at least one user.'); return }
            setAssignBusy(true)
            try {
              await assignUsersToRole(assigningRole.key, selectedUserIds)
              toast.success(`Assigned ${selectedUserIds.length} user(s) to ${assigningRole.name}`)
              setAssigningRole(null)
              users.reload()
            } catch (err) { toast.error(friendlyError(err)) } finally { setAssignBusy(false) }
          }} className="space-y-4">
            <input className="input text-sm" placeholder="Search employees by name or email..." value={userSearch} onChange={(e) => setUserSearch(e.target.value)} />
            <div className="max-h-56 space-y-1 overflow-y-auto rounded-xl border border-ink-200 p-2">
              {(users.data || []).filter((u) => `${u.full_name || ''} ${u.email || ''}`.toLowerCase().includes(userSearch.toLowerCase())).map((u) => {
                const checked = selectedUserIds.includes(u.id)
                return (
                  <label key={u.id} className="flex cursor-pointer items-center justify-between rounded-lg px-2 py-1.5 text-sm hover:bg-ink-50">
                    <span className="flex items-center gap-2">
                      <input type="checkbox" checked={checked} onChange={() => setSelectedUserIds((prev) => checked ? prev.filter((id) => id !== u.id) : [...prev, u.id])} />
                      <span className="font-medium text-ink-800">{u.full_name || u.email}</span>
                    </span>
                    <Badge tone="gray">{u.role}</Badge>
                  </label>
                )
              })}
            </div>
            <FormFooter busy={assignBusy} onCancel={() => setAssigningRole(null)} label="Assign Selected Users" />
          </form>
        )}
      </Modal>

      {/* Delete Role + Reassignment Modal */}
      <Modal open={deleting} title="Delete Role?" onClose={() => !deleteBusy && setDeleting(false)} size="sm">
        {role && (
          <div className="space-y-4">
            <p className="text-sm text-ink-700">
              Are you sure you want to delete the role <strong>"{role.name}"</strong>?
            </p>
            {userCount(role.key) > 0 && (
              <div className="space-y-2 rounded-xl border border-amber-200 bg-amber-50 p-3 text-xs text-amber-900">
                <p className="font-semibold">{userCount(role.key)} user(s) currently have this role.</p>
                <p>Select another role to reassign them before deletion (user accounts will not be deleted):</p>
                <select className="input !py-1.5 text-xs bg-white" value={reassignKey} onChange={(e) => setReassignKey(e.target.value)} required>
                  <option value="">Choose target role...</option>
                  {(roles.data || []).filter((r) => r.id !== role.id && r.is_active !== false).map((r) => (
                    <option key={r.id} value={r.key}>{r.name}</option>
                  ))}
                </select>
              </div>
            )}
            <div className="flex justify-end gap-2 pt-2">
              <button type="button" className="btn-ghost" onClick={() => setDeleting(false)} disabled={deleteBusy}>Cancel</button>
              <button
                type="button"
                disabled={deleteBusy || (userCount(role.key) > 0 && !reassignKey)}
                className="inline-flex items-center gap-1.5 rounded-xl bg-red-600 px-4 py-2 text-sm font-medium text-white hover:bg-red-700 disabled:opacity-50"
                onClick={async () => {
                  setDeleteBusy(true)
                  try {
                    await reassignAndDeleteRole(role.id, reassignKey || null)
                    toast.success('Role deleted')
                    setDeleting(false)
                    setSelectedId(null)
                    roles.reload()
                    users.reload()
                  } catch (err) {
                    toast.error(friendlyError(err))
                  } finally {
                    setDeleteBusy(false)
                  }
                }}
              >
                {deleteBusy ? 'Deleting…' : 'Delete Role'}
              </button>
            </div>
          </div>
        )}
      </Modal>

      {/* RBAC Audit Log Modal */}
      <Modal open={showAudit} title="RBAC Audit Log" onClose={() => setShowAudit(false)} size="lg">
        <div className="max-h-96 divide-y divide-ink-100 overflow-y-auto">
          {(auditLogs.data || []).map((log) => (
            <div key={log.id} className="py-2.5 text-xs">
              <p className="font-medium text-ink-900">{log.action.replace(/_/g, ' ')} · <span className="font-mono text-brand-700">{log.target_role_key}</span></p>
              <p className="text-ink-500">{log.actor?.full_name || 'Super Admin'} · {new Date(log.created_at).toLocaleString()}</p>
            </div>
          ))}
          {!(auditLogs.data || []).length && <p className="py-6 text-center text-sm text-ink-500">No RBAC audit events recorded yet.</p>}
        </div>
      </Modal>
    </Card>
  )
}

