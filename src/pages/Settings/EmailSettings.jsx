import { EmailAccountSection, EmailTemplatesSection } from './EmailSections'
import EmailNotificationsSection from './EmailNotificationsSection'

// One "Email" settings section: sending account, email templates and the notification log.
export default function EmailSettings() {
  return (
    <div className="space-y-6">
      <EmailAccountSection />
      <EmailTemplatesSection />
      <EmailNotificationsSection />
    </div>
  )
}
