import { useState } from 'react'
import { RotateCcw } from 'lucide-react'
import { toast } from 'sonner'
import Modal from '../common/Modal'
import { friendlyError } from '../../lib/errors'
import { VARIABLE_NAMES } from '../../lib/ticketEmailTemplates'
import { saveTemplate, standardTemplate } from '../../services/ticketComms'

// Administrators edit a template's subject and body. Placeholders are filled from the ticket when an email is written.
export default function EmailTemplateEditor({ template, onClose, onSaved }) {
  const [subject, setSubject] = useState(template.subject)
  const [body, setBody] = useState(template.body)
  const [busy, setBusy] = useState(false)
  const save = async () => {
    if (!subject.trim() || subject.length > 300) return toast.error('The subject needs 1 to 300 characters.')
    if (!body.trim() || body.length > 60000) return toast.error('The body needs 1 to 60,000 characters.')
    setBusy(true)
    try { await saveTemplate(template.key, { subject: subject.trim(), body }); toast.success('Template saved'); onSaved() }
    catch (e) { toast.error(friendlyError(e)) } finally { setBusy(false) }
  }
  const restore = () => { const std = standardTemplate(template.key); if (std) { setSubject(std.subject); setBody(std.body) } }
  return (
    <Modal open title={`Edit template: ${template.label}`} onClose={() => !busy && onClose()} size="lg">
      <div className="space-y-4">
        <label className="block"><span className="label">Subject</span><input className="input" value={subject} onChange={(e) => setSubject(e.target.value)} maxLength={300} /></label>
        <label className="block"><span className="label">Message</span><textarea rows={10} className="input font-mono text-xs" value={body} onChange={(e) => setBody(e.target.value)} />
          <span className="mt-1 block text-xs text-ink-500">HTML is allowed for formatting. Placeholders: {VARIABLE_NAMES.map((v) => `{{${v}}}`).join(' ')}</span></label>
        <div className="flex items-center justify-between gap-3">
          <button className="btn-ghost text-xs" onClick={restore} disabled={busy}><RotateCcw className="h-3.5 w-3.5" />Restore standard text</button>
          <div className="flex gap-2"><button className="btn-ghost" onClick={onClose} disabled={busy}>Cancel</button><button className="btn-primary" onClick={save} disabled={busy}>Save template</button></div>
        </div>
      </div>
    </Modal>)
}
