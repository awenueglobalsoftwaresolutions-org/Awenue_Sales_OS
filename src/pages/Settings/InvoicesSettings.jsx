import InvoiceSettingsSection from './InvoiceSettingsSection'
import InvoiceTemplateSection from './InvoiceTemplateSection'

// One "Invoices" settings section: company details and defaults first, then the invoice layout and branding.
export default function InvoicesSettings() {
  return (
    <div className="space-y-6">
      <InvoiceSettingsSection />
      <InvoiceTemplateSection />
    </div>
  )
}
