import { useState } from 'react'
import { ExternalLink, FileText, Lock, Plus, Trash2 } from 'lucide-react'
import { toast } from 'sonner'
import { useFetch } from '../../hooks/useFetch'
import {
  createProjectDocument,
  deleteProjectDocument,
  DOC_CATEGORIES,
  listProjectDocuments,
} from '../../services/projectManagement'
import { friendlyError } from '../../lib/errors'
import { fmtDay } from '../../lib/format'
import Spinner from '../common/Spinner'
import ErrorState from '../common/ErrorState'
import Badge from '../common/Badge'
import Modal from '../common/Modal'
import { Field, FormFooter } from '../forms/FormParts'

export default function ProjectDocsTab({ project, userId, canEdit, canManage }) {
  const docs = useFetch(() => listProjectDocuments(project.id), [project.id])
  const [categoryFilter, setCategoryFilter] = useState('All')
  const [adding, setAdding] = useState(false)
  const [busy, setBusy] = useState(false)

  const [title, setTitle] = useState('')
  const [category, setCategory] = useState('Requirements')
  const [version, setVersion] = useState('v1.0')
  const [fileUrl, setFileUrl] = useState('')
  const [isInternal, setIsInternal] = useState(false)

  const handleAdd = async (e) => {
    e.preventDefault()
    setBusy(true)
    try {
      await createProjectDocument(
        { title: title.trim(), category, version: version.trim() || 'v1.0', file_url: fileUrl.trim(), is_internal: isInternal },
        { projectId: project.id, workspaceId: project.workspace_id, userId }
      )
      toast.success('Document added')
      setAdding(false)
      setTitle('')
      setFileUrl('')
      setIsInternal(false)
      docs.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    } finally {
      setBusy(false)
    }
  }

  const handleDelete = async (id) => {
    try {
      await deleteProjectDocument(id)
      toast.success('Document removed')
      docs.reload()
    } catch (err) {
      toast.error(friendlyError(err))
    }
  }

  const rows = (docs.data || []).filter((d) => categoryFilter === 'All' || d.category === categoryFilter)

  if (docs.loading && !docs.data) return <Spinner className="py-10" />
  if (docs.error) return <ErrorState message={docs.error} onRetry={docs.reload} />

  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div className="flex flex-wrap gap-1.5">
          {['All', ...DOC_CATEGORIES].map((c) => (
            <button key={c} type="button" onClick={() => setCategoryFilter(c)}
              className={`rounded-full px-3 py-1 text-xs font-medium transition ${categoryFilter === c ? 'bg-brand-600 text-white' : 'bg-ink-100 text-ink-600 hover:bg-ink-200'}`}>
              {c}
            </button>
          ))}
        </div>
        {canEdit && (
          <button className="btn-primary !py-2" onClick={() => setAdding(true)}>
            <Plus className="h-4 w-4" />Add document
          </button>
        )}
      </div>

      <div className="divide-y divide-ink-100 rounded-2xl border border-ink-100 bg-white shadow-card">
        {rows.map((d) => (
          <div key={d.id} className="flex flex-wrap items-center justify-between gap-3 px-4 py-3">
            <div className="flex items-center gap-3 min-w-0">
              <div className="grid h-9 w-9 shrink-0 place-items-center rounded-xl bg-brand-50 text-brand-700">
                <FileText className="h-4 w-4" />
              </div>
              <div className="min-w-0">
                <div className="flex items-center gap-2">
                  <p className="truncate text-sm font-medium text-ink-900">{d.title}</p>
                  <Badge tone="gray">{d.category}</Badge>
                  {d.version && <span className="font-mono text-xs text-ink-400">{d.version}</span>}
                  {d.is_internal && <Badge tone="amber"><Lock className="mr-1 inline h-3 w-3" />Internal</Badge>}
                </div>
                <p className="text-xs text-ink-500">
                  Uploaded by {d.uploader?.full_name || 'Unknown'} · {fmtDay(d.created_at)}
                </p>
              </div>
            </div>
            <div className="flex items-center gap-2">
              {d.file_url && (
                <a href={d.file_url} target="_blank" rel="noreferrer" className="btn-outline !py-1.5 text-xs">
                  Open <ExternalLink className="h-3.5 w-3.5" />
                </a>
              )}
              {canManage && (
                <button className="btn-ghost !p-1.5 text-red-600 hover:bg-red-50" onClick={() => handleDelete(d.id)} aria-label="Delete document">
                  <Trash2 className="h-4 w-4" />
                </button>
              )}
            </div>
          </div>
        ))}
        {!rows.length && <p className="px-4 py-8 text-center text-sm text-ink-500">No documents in this category yet.</p>}
      </div>

      <Modal open={adding} title="Add Project Document" onClose={() => setAdding(false)} size="md">
        <form onSubmit={handleAdd} className="space-y-4">
          <Field label="Document Title" required>
            <input className="input" value={title} onChange={(e) => setTitle(e.target.value)} placeholder="e.g. API Contract v1.2" required />
          </Field>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <Field label="Category">
              <select className="input" value={category} onChange={(e) => setCategory(e.target.value)}>
                {DOC_CATEGORIES.map((c) => <option key={c} value={c}>{c}</option>)}
              </select>
            </Field>
            <Field label="Version">
              <input className="input" value={version} onChange={(e) => setVersion(e.target.value)} placeholder="v1.0" />
            </Field>
          </div>
          <Field label="Document / File URL" required>
            <input type="url" className="input" value={fileUrl} onChange={(e) => setFileUrl(e.target.value)} placeholder="https://..." required />
          </Field>
          <label className="flex items-center gap-2 text-sm text-ink-700">
            <input type="checkbox" checked={isInternal} onChange={(e) => setIsInternal(e.target.checked)} />
            Internal only (hidden from Sales / external)
          </label>
          <FormFooter busy={busy} onCancel={() => setAdding(false)} label="Add document" />
        </form>
      </Modal>
    </div>
  )
}
