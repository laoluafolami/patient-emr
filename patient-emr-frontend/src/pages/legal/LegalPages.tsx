import React from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';

const UPDATED = '22 December 2026';

interface Section { id: string; heading: string; body: React.ReactNode }

const Shell: React.FC<{ kicker: string; title: string; intro: string; sections: Section[]; siblings: Array<{ to: string; label: string }> }> = ({ kicker, title, intro, sections, siblings }) => (
  <div className="min-h-screen bg-white dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200">
    <header className="sticky top-0 z-20 border-b border-neutral-200 dark:border-neutral-800 bg-white/85 dark:bg-neutral-950/85 backdrop-blur-xl">
      <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between">
        <Link to="/" className="flex items-center gap-2.5 font-bold text-neutral-900 dark:text-white">
          <span className="h-8 w-8 rounded-lg bg-gradient-to-br from-primary-500 to-secondary-500 grid place-items-center text-white">+</span>
          MediCore <span className="text-primary-500">EMR</span>
        </Link>
        <nav className="flex items-center gap-1 text-sm">
          {siblings.map((s) => (
            <Link key={s.to} to={s.to} className="rounded-lg px-3 py-1.5 font-medium text-neutral-500 hover:text-neutral-900 hover:bg-neutral-100 dark:hover:text-white dark:hover:bg-neutral-800">{s.label}</Link>
          ))}
        </nav>
      </div>
    </header>

    <div className="max-w-5xl mx-auto px-4 sm:px-6 py-12 lg:py-16 grid lg:grid-cols-[220px_1fr] gap-10">
      <aside className="hidden lg:block">
        <div className="sticky top-24">
          <p className="text-[11px] font-bold uppercase tracking-widest text-neutral-400 mb-3">On this page</p>
          <ul className="space-y-2 text-sm">
            {sections.map((s) => (
              <li key={s.id}><a href={`#${s.id}`} className="text-neutral-500 hover:text-primary-600 dark:hover:text-primary-400 transition-colors">{s.heading}</a></li>
            ))}
          </ul>
        </div>
      </aside>

      <main className="min-w-0">
        <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.45 }}>
          <p className="text-xs font-bold uppercase tracking-[0.2em] text-primary-600 dark:text-primary-400">{kicker}</p>
          <h1 className="mt-2 text-3xl sm:text-4xl font-black tracking-tight text-neutral-900 dark:text-white">{title}</h1>
          <p className="mt-2 text-xs text-neutral-400">Last updated: {UPDATED}</p>
          <p className="mt-4 text-base leading-relaxed text-neutral-600 dark:text-neutral-300">{intro}</p>
        </motion.div>

        <div className="mt-10 space-y-10">
          {sections.map((s, i) => (
            <motion.section key={s.id} id={s.id} className="scroll-mt-24"
              initial={{ opacity: 0, y: 12 }} whileInView={{ opacity: 1, y: 0 }} viewport={{ once: true, margin: '-40px' }} transition={{ duration: 0.4, delay: Math.min(i, 4) * 0.03 }}>
              <h2 className="text-lg font-extrabold text-neutral-900 dark:text-white">{i + 1}. {s.heading}</h2>
              <div className="mt-3 space-y-3 text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300 [&_li]:ml-5 [&_li]:list-disc [&_ul]:space-y-1.5 [&_strong]:text-neutral-900 dark:[&_strong]:text-white">{s.body}</div>
            </motion.section>
          ))}
        </div>

        <div className="mt-14 rounded-2xl border border-neutral-200 dark:border-neutral-800 bg-neutral-50 dark:bg-neutral-900/60 p-5 text-sm text-neutral-500">
          Questions about this document? Contact the platform owner at <a className="font-semibold text-primary-600 dark:text-primary-400" href="mailto:legal@medicore.health">legal@medicore.health</a>.
        </div>
      </main>
    </div>
  </div>
);

const p = (t: string) => <p>{t}</p>;
const ul = (...items: string[]) => <ul>{items.map((t) => <li key={t}>{t}</li>)}</ul>;

/* ── Terms of Service ─────────────────────────────────────────────────────── */

const termSections: Section[] = [
  { id: 'agreement', heading: 'Who we are and what this agreement covers', body: (<>
    {p('MediCore EMR ("MediCore", "the platform", "we", "us") provides a cloud clinic-management service: patient records, appointments, consultations, laboratory, pharmacy, billing and reporting for healthcare providers ("Clinic", "you"). These Terms govern your subscription to the platform and the accounts created for your staff.')}
    {p('By creating a clinic account you confirm that you are authorised to bind the Clinic and that you accept these Terms, the Privacy Notice and the Data Processing Agreement ("DPA"). If you do not agree, do not use the platform.')}
  </>) },
  { id: 'trial', heading: 'Free trial', body: (<>
    {p('New clinics receive a 30-day free trial starting when the clinic account is created. No card is charged during the trial. At the end of the trial the Clinic must choose a paid plan to keep using the platform; if it does not, access is suspended and data is handled as set out in section "Closure, export and deletion".')}
  </>) },
  { id: 'plans-billing', heading: 'Plans, prices and payment', body: (<>
    {p('Plans are sold per clinic on a monthly or annual cycle and are priced in Nigerian Naira (NGN) with an equivalent display in US dollars (USD) for convenience. The amount charged is the NGN amount shown at checkout.')}
    {ul(
      'Payment is by card only, processed by our payment sub-processor Paystack. We never store full card numbers.',
      'Subscriptions renew automatically at the end of each billing period unless cancelled before the renewal date.',
      'Prices may change with at least 30 days notice; a change never applies retroactively to a period already paid.',
      'Failed payments are retried; if a payment remains outstanding after the grace period the Clinic may be suspended (read-only or locked out) until settled.',
      'Plan limits (staff accounts, storage, features) are those shown on the pricing page for the plan the Clinic is on.',
    )}
  </>) },
  { id: 'accounts', heading: 'Accounts and security', body: (<>
    {ul(
      'The Clinic nominates one or more administrators who can create staff accounts and assign roles.',
      'Each user must have their own account. Sharing passwords is not permitted.',
      'We recommend multi-factor authentication for all administrators; the platform supports TOTP authenticator apps.',
      'The Clinic is responsible for the acts of its users and for keeping contact and billing details accurate.',
      'Tell us immediately at security@medicore.health if you believe an account has been compromised.',
    )}
  </>) },
  { id: 'acceptable-use', heading: 'Acceptable use', body: (<>
    {p('You must use the platform only for lawful healthcare administration and in compliance with applicable law, including the Nigeria Data Protection Act 2023 (NDPA) and professional and health-record rules that apply to your practice. You must not:')}
    {ul(
      'upload malware, attempt to access another clinic’s data, or probe or disrupt the platform;',
      'resell or sublicense access without our written consent;',
      'use the platform to store data you have no lawful basis to process;',
      'reverse-engineer the platform except where the law expressly allows it.',
    )}
    {p('We may suspend an account that poses a security, legal or abuse risk, and will tell the Clinic promptly and restore access once the issue is resolved.')}
  </>) },
  { id: 'clinic-data', heading: 'Clinic data and patient data', body: (<>
    {p('The Clinic owns its clinic data and the patient records it holds on the platform. MediCore processes that data only on the Clinic’s instructions, as a processor, under the DPA. The Clinic is the data controller and is responsible for having a lawful basis to collect and process patient information and for giving patients the required notices.')}
    {p('MediCore may use aggregated, de-identified service metrics (for example, number of clinics and uptime) to operate and improve the platform.')}
  </>) },
  { id: 'export', heading: 'Your copy of the data (tenant export)', body: (<>
    {p('At any time a clinic administrator can request an export from Admin → Data & Privacy. The export is a single zip archive containing:')}
    {ul(
      'CSV files for each record type (patients, appointments, visits, vitals, lab orders, prescriptions, invoices, payments, and more);',
      'a complete machine-readable data.json;',
      'FHIR R4 NDJSON resources for interoperability (Patient, Encounter, Observation, MedicationRequest, DiagnosticReport, AllergyIntolerance);',
      'the Clinic’s uploaded laboratory result files.',
    )}
    {p('Passwords, MFA secrets and other credentials are never included. The download link is valid for 72 hours and every download is logged. Requesting an export requires the administrator to re-enter their password.')}
  </>) },
  { id: 'closure', heading: 'Closure, export and deletion', body: (<>
    {ul(
      'A clinic administrator can request closure of the clinic at any time from Admin → Data & Privacy. The Clinic first takes (or is offered) an export.',
      'On a closure request the Clinic becomes read-only for a retention grace period of 30, 60 or 90 days — whichever the Clinic has selected in its settings. Nothing is deleted during this period and the request can be withdrawn (or restored by the platform owner) at any time.',
      'When the grace period ends, clinic data is permanently deleted from the live system and uploaded lab files are removed from storage. The organisation record is kept only as a deletion certificate, which is emailed to the Clinic’s administrators and the platform owner.',
      'Deletion is irreversible. Copies may remain in encrypted backups for up to 35 days (daily backups) and 12 months (monthly archives) until those backups expire in the normal course; backups are not used to restore a single purged clinic.',
      'We may place a legal hold on a closing clinic where required by law, a regulator, a court or a live dispute; deletion waits until the hold is released.',
    )}
  </>) },
  { id: 'availability', heading: 'Availability, backups and support', body: (<>
    {p('We aim to keep the platform available at all reasonable times and back up the platform database daily with off-site copies, targeting a recovery point objective (RPO) of 5–15 minutes with point-in-time recovery and a recovery time objective (RTO) of 4 hours. Planned maintenance is announced in advance where practical. Support is provided by email during business hours; incident notices are sent to clinic administrators.')}
  </>) },
  { id: 'ip', heading: 'Our intellectual property', body: (<>
    {p('The platform, its software, design and documentation remain our property or our licensors’. These Terms grant the Clinic a non-exclusive, non-transferable right for its staff to use the platform during the subscription. Feedback you send us may be used to improve the platform without obligation.')}
  </>) },
  { id: 'liability', heading: 'Liability', body: (<>
    {p('The platform is a record-keeping and workflow tool. It does not provide medical advice and does not replace clinical judgement. To the extent permitted by law, MediCore is not liable for indirect or consequential loss, and our total liability arising out of the agreement in any 12-month period is limited to the fees paid by the Clinic in the 12 months before the event giving rise to the claim. Nothing limits liability that cannot be limited by law, including for fraud or wilful misconduct.')}
  </>) },
  { id: 'term', heading: 'Termination', body: (<>
    {p('Either party may terminate for material breach that is not remedied within 30 days of written notice. We may suspend or terminate for non-payment after the grace period or for serious misuse. Sections that by their nature should survive termination — including data handling, liability and governing law — survive.')}
  </>) },
  { id: 'changes', heading: 'Changes to these Terms', body: (<>
    {p('We may update these Terms from time to time. Material changes are notified to clinic administrators by email at least 30 days before taking effect. Continuing to use the platform after the effective date means accepting the updated Terms.')}
  </>) },
  { id: 'law', heading: 'Governing law', body: (<>
    {p('These Terms are governed by the laws of the Federal Republic of Nigeria, including the NDPA 2023, and the courts of Nigeria have jurisdiction, without prejudice to mandatory consumer or data-protection rights in your place of residence.')}
  </>) },
];

export const TermsPage: React.FC = () => (
  <Shell kicker="Legal" title="Terms of Service" intro="The rules for using MediCore EMR — written for the people who run a clinic on the platform."
    sections={termSections}
    siblings={[{ to: '/privacy', label: 'Privacy Notice' }, { to: '/dpa', label: 'DPA' }]} />
);

/* ── Privacy Notice ───────────────────────────────────────────────────────── */

const privacySections: Section[] = [
  { id: 'roles', heading: 'Our roles', body: (<>
    {ul(
      'For patient and clinic records you enter into the platform, the Clinic is the data controller and MediCore is the data processor acting on its instructions. The Clinic decides what is collected and why.',
      'For your account details (name, email, phone, role, login history) and for billing, MediCore is the data controller.',
    )}
    {p('Our processing of clinic data as processor is set out in the Data Processing Agreement.')}
  </>) },
  { id: 'collect', heading: 'What we collect', body: (<>
    {ul(
      'Account and contact data: first and last name, work email, phone number, role, clinic, hashed password, MFA status, login and session timestamps.',
      'Clinic data you enter: patient demographics, appointments, consultations, vital signs, diagnoses, prescriptions, lab orders and results and uploaded result files, invoices, payments and insurance/HMO details.',
      'Usage and technical data: IP address, browser and device, pages or API calls, and an audit trail of who changed what (required for health-data accountability).',
      'Billing data: plan, invoices and subscription status. Card details are collected and stored by Paystack, not by us.',
    )}
  </>) },
  { id: 'why', heading: 'Why and on what basis we use it', body: (<>
    {ul(
      'To provide the service, keep records accurate and secure — performance of the contract.',
      'To protect patient safety and the integrity of health records, and to maintain audit logs — legal obligation and legitimate interest.',
      'To bill and recover payment — performance of the contract and legal obligation (tax and accounting).',
      'To send security alerts, service notices and password-reset and invite emails — performance of the contract and legitimate interest.',
      'To prevent abuse and fraud — legitimate interest.',
    )}
    {p('We do not sell personal data, run advertising on the platform, or use patient data to train third-party models.')}
  </>) },
  { id: 'subprocessors', heading: 'Sub-processors we share data with', body: (<>
    {ul(
      'Cloud hosting and managed PostgreSQL provider — stores the database, encrypted backups and uploaded lab files.',
      'Email delivery provider — sends transactional email (invites, password resets, closure notices, deletion certificates). Message content includes the recipient’s email address and the notice text.',
      'Paystack — card payment processing for subscriptions (receives the payer’s email and payment amount; no patient data).',
    )}
    {p('Each sub-processor is bound by a written agreement with data-protection terms and may process data only to provide its service to us. The current list is also kept in the DPA; we notify clinic administrators by email before adding a new sub-processor that handles clinic data.')}
  </>) },
  { id: 'retention', heading: 'How long we keep data', body: (<>
    {ul(
      'While the Clinic is active: for as long as it uses the platform.',
      'After a closure request: the clinic is read-only for its chosen retention period (30, 60 or 90 days), after which live data is permanently deleted and a deletion certificate is issued.',
      'Backups: daily dumps are kept 35 days; monthly archives 12 months, then expire.',
      'Audit and activity logs that record who accessed or changed what are kept for as long as required for security and accountability, and after a clinic is purged only the deletion certificate (organisation name, dates, counts) is retained.',
      'Account and billing records are kept for the period required by Nigerian tax and company law.',
    )}
  </>) },
  { id: 'security', heading: 'How we protect data', body: (<>
    {ul(
      'Tenant isolation: every clinic-scoped query is filtered by clinic at the data layer, and every request is checked against the user’s clinic and role.',
      'Encryption in transit (HTTPS/TLS) and at rest on the hosting provider’s disks and backups; export archives can be encrypted at rest.',
      'Passwords are hashed with bcrypt; multi-factor authentication is available for every account and enforced for sensitive platform operations.',
      'Least-privilege roles (admin, doctor, nurse, front desk, lab, pharmacist, accounts, patient) and an immutable platform audit trail.',
      'Destructive actions require typed confirmation, and sensitive ones (exports, closure, MFA reset) require password or administrator re-authentication.',
      'Daily backups with off-site copies and a quarterly tested restore drill.',
    )}
    {p('No system is perfectly secure. If a personal-data breach occurs, we notify the Clinic without undue delay and support the Clinic’s notification to the Nigeria Data Protection Commission (within 72 hours where required by the NDPA).')}
  </>) },
  { id: 'rights', heading: 'Your rights', body: (<>
    {p('Under the NDPA you can ask for access to, correction of, or deletion of your personal data; object to or restrict certain processing; ask for a portable copy; and withdraw consent where processing relies on consent.')}
    {ul(
      'For patient records held by a Clinic, please contact that Clinic first — it is the controller and can use the platform’s export and correction tools directly. We assist it on request.',
      'For your own staff account, email privacy@medicore.health and we will respond within 30 days.',
      'You may complain to the Nigeria Data Protection Commission.',
    )}
  </>) },
  { id: 'cookies', heading: 'Cookies and local storage', body: (<>
    {p('The platform uses no advertising or tracking cookies. After sign-in, a session token is stored in your browser’s local storage so you stay signed in; it is removed on sign-out or expiry. We use strictly necessary cookies only for security and load-balancing.')}
  </>) },
  { id: 'transfers', heading: 'International transfers', body: (<>
    {p('Some sub-processors may store or process data outside Nigeria. Where that happens we rely on the NDPA’s transfer safeguards (including adequacy decisions or the Commission’s standard contractual clauses) and put the same protections in place with the sub-processor.')}
  </>) },
  { id: 'contact', heading: 'Contact', body: (<>
    {p('Data-protection contact: privacy@medicore.health. Security incidents: security@medicore.health. We may update this Notice; material changes are notified to clinic administrators by email.')}
  </>) },
];

export const PrivacyPage: React.FC = () => (
  <Shell kicker="Legal" title="Privacy Notice" intro="What personal data MediCore EMR processes, why, who we share it with, how long we keep it and the rights you have."
    sections={privacySections}
    siblings={[{ to: '/terms', label: 'Terms' }, { to: '/dpa', label: 'DPA' }]} />
);

/* ── Data Processing Agreement ────────────────────────────────────────────── */

const dpaSections: Section[] = [
  { id: 'parties', heading: 'Parties', body: (<>
    {p('This Data Processing Agreement ("DPA") forms part of the Terms of Service between the Clinic (the data controller) and MediCore (the data processor) and applies to all personal data the Clinic enters into or generates through the platform.')}
  </>) },
  { id: 'scope', heading: 'Subject matter, duration, nature and purpose', body: (<>
    {p('The processor provides the clinic-management platform, storage, backup and support. Processing lasts for the subscription term and the retention grace period after closure, and covers collection, storage, retrieval, organisation, correction, export, transmission to the Clinic, and deletion.')}
    {ul(
      'Categories of data subjects: the Clinic’s patients, staff, and other persons whose details the Clinic records.',
      'Categories of personal data: identity and contact details, dates of birth, gender, medical history, symptoms, diagnoses, vitals, prescriptions, laboratory results, insurance/HMO identifiers, invoices and payments.',
      'Special-category (health) data is processed only as instructed by the Clinic.',
    )}
  </>) },
  { id: 'instructions', heading: 'Processor obligations', body: (<>
    {ul(
      'Process personal data only on the Clinic’s documented instructions (the Terms, this DPA and the Clinic’s use of the platform’s features), and not for any other purpose.',
      'Ensure persons authorised to process the data are bound by confidentiality and receive role-based access only.',
      'Implement the technical and organisational measures in section "Security measures".',
      'Assist the Clinic in responding to data-subject requests (access, correction, deletion, portability) using the platform’s export, correction and deletion tools, free of charge within the normal operation of the platform.',
      'Notify the Clinic without undue delay after becoming aware of a personal-data breach, with the information the Clinic needs to meet its own notification duties.',
      'Delete or return all personal data at the end of the provision of services as set out in "Deletion and return".',
      'Make available the information reasonably necessary to demonstrate compliance with this DPA.',
    )}
  </>) },
  { id: 'security', heading: 'Security measures', body: (<>
    {ul(
      'Role-based access control enforced server-side; tenant-scoped data access on every query; patients can only see their own records.',
      'Passwords hashed with bcrypt; TOTP multi-factor authentication; password re-authentication for exports, closure requests and MFA resets; typed confirmation for destructive actions.',
      'Audit logging of logins and of who created, changed or deleted records, and of every platform-owner action.',
      'TLS for data in transit; encryption at rest on hosting disks and backups; daily off-site backups tested by a quarterly restore drill; exports expire after 72 hours and are downloadable only by the Clinic’s administrators.',
      'Secrets are kept in environment configuration, never in source code; no personal or patient data is written to application logs.',
    )}
  </>) },
  { id: 'subprocessors', heading: 'Sub-processors', body: (<>
    {p('The Clinic authorises the processor to engage the following sub-processors: (a) a cloud hosting and managed-PostgreSQL provider for storage, backups and files; (b) an email-delivery provider for transactional notices; (c) Paystack for card payment processing of subscription fees. The processor will give at least 30 days’ notice to clinic administrators before adding or replacing a sub-processor that will handle clinic data, so the Clinic may object; the processor places equivalent data-protection obligations on each sub-processor and remains responsible for their performance.')}
  </>) },
  { id: 'deletion', heading: 'Deletion and return', body: (<>
    {p('On termination the Clinic receives a full tenant export (CSV, JSON, FHIR R4 NDJSON and uploaded files) from Admin → Data & Privacy. The Clinic’s data is then held read-only for its selected retention period of 30, 60 or 90 days so the request can be withdrawn; at the end of that period the processor permanently deletes the data in dependency order, removes uploaded lab files, and issues a deletion certificate to the Clinic’s administrators. Data remains in encrypted backups only until they expire (daily 35 days, monthly 12 months).')}
  </>) },
  { id: 'audits', heading: 'Audits', body: (<>
    {p('The processor answers reasonable written security and compliance questionnaires and provides the information needed to demonstrate compliance. Where a regulator or the Clinic requires an on-site audit, the parties will agree reasonable scope, timing, confidentiality and cost.')}
  </>) },
  { id: 'transfers', heading: 'International transfers', body: (<>
    {p('Where a sub-processor processes data outside Nigeria, the processor relies on the transfer safeguards recognised under the NDPA (adequacy decision or the Commission’s standard contractual clauses), and informs the Clinic of the mechanism on request.')}
  </>) },
  { id: 'liability', heading: 'Liability and governing law', body: (<>
    {p('Each party is responsible for its own obligations under applicable data-protection law. The liability limits in the Terms apply to this DPA. This DPA is governed by the laws of the Federal Republic of Nigeria, including the NDPA 2023.')}
  </>) },
];

export const DpaPage: React.FC = () => (
  <Shell kicker="Legal" title="Data Processing Agreement" intro="How MediCore EMR processes clinic and patient data on behalf of a clinic, as required by the NDPA 2023 and GDPR-style processor terms."
    sections={dpaSections}
    siblings={[{ to: '/terms', label: 'Terms' }, { to: '/privacy', label: 'Privacy Notice' }]} />
);
