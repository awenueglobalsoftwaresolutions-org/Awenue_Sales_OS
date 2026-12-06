import { Link } from 'react-router-dom'
import { useFetch } from '../../hooks/useFetch'
import { listContactEmails } from '../../services/ticketComms'
import { fmtDateTime } from '../../lib/format'
import RelatedSection from '../common/RelatedSection'

const LABEL = { queued: 'Queued', processing: 'Sending', sent: 'Sent', delivered: 'Delivered', failed: 'Failed', bounced: 'Bounced', complained: 'Marked as spam', delivery_delayed: 'Delayed' }

// Every email the CRM has sent to this contact's address, including ticket emails (linked to their tickets).
export default function ContactEmailHistory({ email }) {
  const state = useFetch(() => (email ? listContactEmails(email) : Promise.resolve([])), [email])
  return (
    <RelatedSection title="Email history" state={state} empty={email ? 'No emails sent to this address yet.' : 'Add an email address to this contact to see its email history.'}>
      {(m) => (
        <li key={m.id} className="py-2">
          <p className="truncate text-sm font-medium text-ink-900">{m.subject}</p>
          <p className="text-xs text-ink-500">{LABEL[m.status] || m.status} · from {m.sender_email} · {fmtDateTime(m.sent_at || m.created_at)}
            {m.related_ticket_id && <> · <Link className="text-brand-700 hover:underline" to={`/tickets?q=${m.related_ticket_id}`}>open ticket</Link></>}</p>
        </li>)}
    </RelatedSection>)
}
