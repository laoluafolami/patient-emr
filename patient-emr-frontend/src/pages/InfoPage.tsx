import React, { useCallback, useEffect, useState } from 'react';
import { Link } from 'react-router-dom';
import { motion } from 'framer-motion';
import { Logo } from '../components/Logo';
import { useTheme } from '../context/ThemeContext';

export type InfoTopic =
  | 'documentation'
  | 'support'
  | 'faq'
  | 'status'
  | 'privacy'
  | 'terms'
  | 'hipaa'
  | 'cookies';

interface InfoSection {
  heading: string;
  body?: string[];
  bullets?: string[];
}

interface InfoContent {
  title: string;
  subtitle: string;
  updated?: string;
  sections: InfoSection[];
}

const SUPPORT_EMAIL = 'support@task-app.online';
const LEGAL_UPDATED = '22 December 2026';

const TOPICS: Record<InfoTopic, InfoContent> = {
  documentation: {
    title: 'Documentation',
    subtitle: 'A practical guide to setting up your clinic and using every MediCore EMR portal.',
    sections: [
      {
        heading: 'Getting started',
        bullets: [
          'Start a 30-day free trial and choose a plan — Starter, Growth or Pro.',
          'Complete the clinic setup wizard: clinic details, subscription and your administrator account.',
          'Invite your team from Admin → Users & Roles. Each invitee receives a secure link to set their own password.',
          'Toggle on front-desk billing if reception should record payments alongside the accounts team.',
        ],
      },
      {
        heading: 'Portals by role',
        bullets: [
          'Front desk — patient queue, registration and check-in, and billing when enabled.',
          'Nurse — triage queue, patient list and vitals.',
          'Doctor — schedule, patient records, consultations, lab orders and prescriptions.',
          'Laboratory — bench of active lab orders, with results uploaded back to the record.',
          'Pharmacy — prescription queue, dispensing, inventory and HMO claims.',
          'Accounts — invoices, payments, HMO claims and billing.',
          'Patient — appointments, health records, lab results, prescriptions, billing and secure messages.',
          'Administrator — staff, activity logs, settings, backup & data export, subscription and security.',
        ],
      },
      {
        heading: 'Security and account controls',
        bullets: [
          'Two-factor authentication can be enabled from Security & Two-Factor in your profile menu.',
          'Sessions expire after inactivity; you can review and sign out active sessions at any time.',
          'Administrators can reset multi-factor authentication for a staff member from Admin → Users.',
          'If you lose access completely, contact platform support to verify your identity.',
        ],
      },
      {
        heading: 'Need more help?',
        body: ['Visit Contact Support to reach the team, or check System Status for live service health.'],
      },
    ],
  },
  support: {
    title: 'Contact Support',
    subtitle: 'We are here to help your clinic get the most out of MediCore EMR.',
    sections: [
      {
        heading: 'Email support',
        body: [
          `Send a message to ${SUPPORT_EMAIL} and the support team will respond during working hours.`,
          'To resolve your issue faster, include your clinic name, the email address on your account, the page you were using and what you expected to happen. Never send passwords or one-time codes by email.',
        ],
      },
      {
        heading: 'Common requests',
        bullets: [
          'Locked out or lost your authenticator device — ask your clinic administrator to reset MFA for you.',
          'Billing or subscription changes — an administrator can manage plans from Subscription in the admin portal.',
          'Data export or clinic closure — an administrator can start a data export from Backup & Data.',
          'Report a suspected security incident immediately and change your password from Security & Two-Factor.',
        ],
      },
    ],
  },
  faq: {
    title: 'Frequently Asked Questions',
    subtitle: 'Quick answers about trials, billing, data and day-to-day use.',
    sections: [
      {
        heading: 'How does the 30-day free trial work?',
        body: [
          'Every new clinic starts with a 30-day free trial of the full platform. You can pick a plan, try the portals with your team and upgrade or change plan before the trial ends.',
        ],
      },
      {
        heading: 'What currencies and payment methods are supported?',
        body: [
          'Plans are priced in Nigerian Naira (NGN) with a toggle to view and pay in US Dollars (USD). Card payments are accepted through our payment provider.',
        ],
      },
      {
        heading: 'Can we use our own domain or a subdomain?',
        body: [
          'Clinics can operate on a MediCore EMR subdomain, and the platform supports binding a clinic’s own domain. Contact support for help with domain setup.',
        ],
      },
      {
        heading: 'How is our data protected and backed up?',
        body: [
          'Data is stored in a shared multi-tenant database with strict per-clinic isolation, encrypted in transit and protected by role-based access, audit logs and session controls. Automated platform backups are managed by the platform owner, and clinic administrators can download a full clinic data export from Backup & Data at any time.',
        ],
      },
      {
        heading: 'What happens to our data if we leave?',
        body: [
          'An administrator can export the clinic’s records in a portable format before closure. Closed clinics are retained for the chosen grace period (30, 60 or 90 days) and then permanently purged.',
        ],
      },
      {
        heading: 'Who can reset multi-factor authentication?',
        body: [
          'A clinic administrator can reset MFA for a staff member from the admin portal. Platform support can perform a verified break-glass reset for a clinic administrator who has lost their device.',
        ],
      },
    ],
  },
  status: {
    title: 'System Status',
    subtitle: 'Live health of the MediCore EMR platform and API.',
    sections: [
      {
        heading: 'Service health',
        body: ['Use the check below to confirm the API is responding right now. The status refreshes on demand.'],
      },
      {
        heading: 'Reporting an outage',
        body: [`If the check fails or a portal is unavailable for more than a few minutes, email ${SUPPORT_EMAIL} with the time it started and the page you were using.`],
      },
    ],
  },
  privacy: {
    title: 'Privacy Policy',
    subtitle: 'How MediCore EMR collects, uses and protects information for clinics, staff and patients.',
    updated: LEGAL_UPDATED,
    sections: [
      {
        heading: 'Who we are',
        body: ['MediCore EMR is a cloud clinic-management platform operated by Rizconect (www.rizconect.com). Clinics (“tenants”) use the platform to manage patient records, appointments, billing and clinical workflows.'],
      },
      {
        heading: 'Information we process',
        bullets: [
          'Account and clinic details — names, work email addresses, roles, clinic name and subscription information.',
          'Clinical and administrative records — the appointments, records, results, prescriptions, invoices and messages your clinic enters.',
          'Technical data — sign-in history, device and browser information, IP address, audit logs and security events used to protect accounts.',
        ],
      },
      {
        heading: 'How information is used',
        bullets: [
          'To provide and secure the platform, authenticate users and route records to the right role.',
          'To send service notifications, appointment updates and account emails.',
          'To bill subscriptions, prevent fraud and meet legal and regulatory obligations.',
        ],
      },
      {
        heading: 'Our role',
        body: ['For clinical records your clinic enters, the clinic is the data controller and MediCore EMR acts as a processor on its instructions. Clinics are responsible for obtaining patient consent and handling records in line with applicable health-data law.'],
      },
      {
        heading: 'Sharing and retention',
        body: ['We do not sell personal data. Data is shared only with service providers that host, secure, email or process payments for the platform, under appropriate safeguards. Clinic data is retained while the subscription is active; after closure it is held for the grace period selected by the clinic (30, 60 or 90 days) and then purged.'],
      },
      {
        heading: 'Your rights',
        body: [`Individuals may ask their clinic, or contact ${SUPPORT_EMAIL}, to access, correct or export personal information. You can also raise a concern with your local data-protection authority.`],
      },
    ],
  },
  terms: {
    title: 'Terms of Service',
    subtitle: 'The agreement governing use of the MediCore EMR platform.',
    updated: LEGAL_UPDATED,
    sections: [
      {
        heading: 'Acceptance and accounts',
        body: ['By creating a clinic account you agree to these terms on behalf of your clinic. You must provide accurate information, keep credentials confidential and ensure every user only accesses the portal for their assigned role.'],
      },
      {
        heading: 'Subscriptions and payment',
        body: ['New clinics receive a 30-day free trial. After the trial, the plan selected by the administrator is billed in advance in Naira or US Dollars by card. Fees are non-refundable except where required by law. Failed payments may result in suspension after notice.'],
      },
      {
        heading: 'Acceptable use',
        bullets: [
          'Do not misuse the platform, attempt to access another clinic’s data, probe or disrupt the service, or upload malicious code.',
          'Do not upload content you have no right to process.',
          'Clinical decisions remain the responsibility of licensed healthcare professionals.',
        ],
      },
      {
        heading: 'Data and security',
        body: ['Clinics own the records they enter. We apply administrative, technical and physical safeguards, including encryption in transit, role-based access, audit logging and backups. No service can guarantee absolute security; report suspected incidents promptly.'],
      },
      {
        heading: 'Suspension, closure and export',
        body: ['A clinic administrator may export clinic data and request closure. Platform owners may suspend accounts for non-payment, security risk or breach of these terms. After closure, data is retained for the selected grace period and then permanently deleted.'],
      },
      {
        heading: 'Liability and changes',
        body: ['The platform is provided “as is” to the extent permitted by law. We are not liable for indirect or consequential loss. We may update these terms and will publish the revised version with a new effective date.'],
      },
    ],
  },
  hipaa: {
    title: 'HIPAA Notice',
    subtitle: 'Our approach to the U.S. Health Insurance Portability and Accountability Act safeguards.',
    updated: LEGAL_UPDATED,
    sections: [
      {
        heading: 'Commitment to protected health information',
        body: ['MediCore EMR is designed with the administrative, physical and technical safeguards HIPAA expects for electronic protected health information (ePHI): unique user accounts, role-based access, encryption in transit, audit trails, session timeout and data-retention controls.'],
      },
      {
        heading: 'Business Associate Agreements',
        body: ['Where a covered entity uses MediCore EMR to process ePHI, the parties may enter into a Business Associate Agreement before go-live. Contact support to request one.'],
      },
      {
        heading: 'Breach notification',
        body: [`If you suspect a breach involving your clinic’s data, notify us immediately at ${SUPPORT_EMAIL} and follow your organisation’s incident-response policy.`],
      },
      {
        heading: 'Your responsibilities',
        bullets: [
          'Configure roles so staff see only the patient information they need.',
          'Enable two-factor authentication for administrators and keep contact details current.',
          'Obtain patient consent and post your own Notice of Privacy Practices where required.',
          'Export and dispose of records in line with your retention policy.',
        ],
      },
    ],
  },
  cookies: {
    title: 'Cookie Policy',
    subtitle: 'How MediCore EMR uses cookies and browser storage.',
    updated: LEGAL_UPDATED,
    sections: [
      {
        heading: 'Essential storage only',
        body: ['MediCore EMR does not use advertising or third-party tracking cookies. We use strictly necessary browser storage to sign you in and keep the application working securely.'],
      },
      {
        heading: 'What we store',
        bullets: [
          'Authentication token and session expiry, so you stay signed in until your session ends.',
          'Your profile and role, so the right portal loads on return.',
          'Theme preference and notification dismissal state.',
          'A short-lived session notice explaining why you were signed out.',
        ],
      },
      {
        heading: 'Managing storage',
        body: ['You can clear site data from your browser at any time. Signing out removes your session token; you will need to sign in again after clearing storage.'],
      },
    ],
  },
};

const statusUrl = process.env.REACT_APP_API_URL
  ? `${process.env.REACT_APP_API_URL.replace(/\/api\/?$/, '')}/health`
  : '/health';

const StatusCheck: React.FC = () => {
  const [state, setState] = useState<'checking' | 'up' | 'down'>('checking');

  const check = useCallback(async () => {
    setState('checking');
    try {
      const res = await fetch(statusUrl, { cache: 'no-store' });
      setState(res.ok ? 'up' : 'down');
    } catch {
      setState('down');
    }
  }, []);

  useEffect(() => {
    check();
  }, [check]);

  const tone = state === 'up'
    ? 'bg-secondary-50 text-secondary-700 dark:bg-secondary-900/40 dark:text-secondary-300'
    : state === 'down'
      ? 'bg-error-50 text-error-700 dark:bg-error-900/40 dark:text-error-300'
      : 'bg-neutral-100 text-neutral-600 dark:bg-neutral-800 dark:text-neutral-300';

  return (
    <div className={`rounded-2xl p-5 flex items-center justify-between gap-4 ${tone}`}>
      <div className="flex items-center gap-3">
        <span className={`w-3 h-3 rounded-full ${state === 'up' ? 'bg-secondary-500' : state === 'down' ? 'bg-error-500' : 'bg-neutral-400 animate-pulse'}`} />
        <div>
          <p className="font-semibold text-sm">
            {state === 'up' ? 'All systems operational' : state === 'down' ? 'API is not responding' : 'Checking service health…'}
          </p>
          <p className="text-xs opacity-80">MediCore EMR API · {statusUrl}</p>
        </div>
      </div>
      <button
        type="button"
        onClick={check}
        className="px-4 py-2 rounded-xl bg-white/70 dark:bg-neutral-900/60 text-sm font-semibold hover:scale-[1.03] active:scale-[0.97] transition-transform"
      >
        Check again
      </button>
    </div>
  );
};

export const InfoPage: React.FC<{ topic: InfoTopic }> = ({ topic }) => {
  const content = TOPICS[topic];
  const { theme, toggleTheme } = useTheme();

  return (
    <div className="min-h-screen bg-neutral-50 dark:bg-neutral-950 text-neutral-800 dark:text-neutral-200">
      <header className="sticky top-0 z-20 backdrop-blur-xl bg-white/75 dark:bg-neutral-950/75 border-b border-neutral-200/60 dark:border-neutral-800/60">
        <div className="max-w-5xl mx-auto px-4 sm:px-6 h-16 flex items-center justify-between gap-4">
          <Link to="/"><Logo size="sm" /></Link>
          <div className="flex items-center gap-2">
            <button
              onClick={toggleTheme}
              aria-label="Toggle theme"
              className="w-9 h-9 rounded-xl flex items-center justify-center text-neutral-500 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors"
            >
              {theme === 'light' ? (
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path d="M17.293 13.293A8 8 0 016.707 2.707a8.001 8.001 0 1010.586 10.586z" /></svg>
              ) : (
                <svg className="w-4 h-4" fill="currentColor" viewBox="0 0 20 20"><path fillRule="evenodd" d="M10 2a1 1 0 011 1v1a1 1 0 11-2 0V3a1 1 0 011-1zm4 8a4 4 0 11-8 0 4 4 0 018 0zm-.464 4.536a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 1.414l-.707.707zm2.121-10.607a1 1 0 010 1.414l-.707.707a1 1 0 11-1.414-1.414l.707-.707a1 1 0 011.414 0zM17 11a1 1 0 100-2h-1a1 1 0 100 2h1zm-7 4a1 1 0 011 1v1a1 1 0 11-2 0v-1a1 1 0 011-1zM5.05 6.464A1 1 0 106.464 5.05l-.707-.707a1 1 0 00-1.414 1.414l.707.707zm1.414 8.486l-.707.707a1 1 0 01-1.414-1.414l.707-.707a1 1 0 011.414 1.414zM4 11a1 1 0 100-2H3a1 1 0 000 2h1z" clipRule="evenodd" /></svg>
              )}
            </button>
            <Link to="/login" className="px-4 py-2 rounded-xl text-sm font-semibold text-neutral-700 dark:text-neutral-200 hover:bg-neutral-100 dark:hover:bg-neutral-800 transition-colors">Sign In</Link>
            <Link to="/signup" className="px-4 py-2 rounded-xl text-sm font-semibold text-white bg-gradient-to-r from-primary-500 to-secondary-500 shadow-elevation-2 hover:shadow-elevation-3 hover:-translate-y-0.5 transition-all">Start Free Trial</Link>
          </div>
        </div>
      </header>

      <main className="relative overflow-hidden">
        <div className="absolute -top-32 -right-24 w-96 h-96 rounded-full bg-primary-400/20 blur-3xl pointer-events-none" />
        <div className="absolute top-40 -left-24 w-80 h-80 rounded-full bg-secondary-400/20 blur-3xl pointer-events-none" />

        <div className="relative max-w-3xl mx-auto px-4 sm:px-6 py-12 sm:py-16">
          <motion.nav
            initial={{ opacity: 0, y: 8 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.35 }}
            className="text-xs font-semibold uppercase tracking-widest text-primary-600 dark:text-primary-400 mb-3"
          >
            <Link to="/" className="hover:underline">Home</Link> <span className="text-neutral-400">/</span> {content.title}
          </motion.nav>
          <motion.h1
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.05, ease: [0.22, 1, 0.36, 1] }}
            className="text-3xl sm:text-4xl font-headline font-bold text-neutral-900 dark:text-white"
          >
            {content.title}
          </motion.h1>
          <motion.p
            initial={{ opacity: 0, y: 16 }}
            animate={{ opacity: 1, y: 0 }}
            transition={{ duration: 0.45, delay: 0.12, ease: [0.22, 1, 0.36, 1] }}
            className="mt-3 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 leading-relaxed"
          >
            {content.subtitle}
          </motion.p>
          {content.updated && (
            <p className="mt-3 text-xs text-neutral-500">Last updated: {content.updated}</p>
          )}

          <div className="mt-8 space-y-4">
            {topic === 'status' && (
              <motion.div initial={{ opacity: 0, y: 14 }} animate={{ opacity: 1, y: 0 }} transition={{ duration: 0.4, delay: 0.15 }}>
                <StatusCheck />
              </motion.div>
            )}
            {topic === 'support' && (
              <motion.div
                initial={{ opacity: 0, y: 14 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.4, delay: 0.15 }}
                className="rounded-2xl bg-gradient-to-br from-primary-500 to-secondary-500 text-white p-6 shadow-elevation-3 flex flex-col sm:flex-row sm:items-center justify-between gap-4"
              >
                <div>
                  <p className="font-headline font-bold text-lg">Email the support team</p>
                  <p className="text-sm text-white/85 mt-1">{SUPPORT_EMAIL} · replies during working hours</p>
                </div>
                <a
                  href={`mailto:${SUPPORT_EMAIL}?subject=MediCore%20EMR%20support%20request`}
                  className="inline-flex items-center justify-center px-5 py-2.5 rounded-xl bg-white text-primary-700 text-sm font-bold shadow hover:scale-[1.03] active:scale-[0.97] transition-transform"
                >
                  Compose email
                </a>
              </motion.div>
            )}

            {content.sections.map((section, index) => (
              <motion.section
                key={section.heading}
                initial={{ opacity: 0, y: 18 }}
                animate={{ opacity: 1, y: 0 }}
                transition={{ duration: 0.45, delay: 0.16 + index * 0.06, ease: [0.22, 1, 0.36, 1] }}
                className="rounded-2xl bg-white dark:bg-neutral-900 border border-neutral-200/70 dark:border-neutral-800 p-6 shadow-elevation-1"
              >
                <h2 className="font-headline font-bold text-lg text-neutral-900 dark:text-white">{section.heading}</h2>
                {section.body?.map((paragraph) => (
                  <p key={paragraph} className="mt-3 text-sm sm:text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                    {paragraph}
                  </p>
                ))}
                {section.bullets && (
                  <ul className="mt-3 space-y-2">
                    {section.bullets.map((item) => (
                      <li key={item} className="flex gap-2.5 text-sm sm:text-[15px] leading-relaxed text-neutral-600 dark:text-neutral-300">
                        <span className="mt-2 w-1.5 h-1.5 rounded-full bg-primary-500 flex-shrink-0" />
                        <span>{item}</span>
                      </li>
                    ))}
                  </ul>
                )}
              </motion.section>
            ))}

            {(topic === 'privacy' || topic === 'terms' || topic === 'hipaa' || topic === 'cookies') && (
              <p className="text-xs text-neutral-500 leading-relaxed pt-2">
                This document is provided for transparency about how MediCore EMR operates. Clinics should have their legal adviser review it before relying on it for regulatory compliance.
              </p>
            )}
          </div>

          <div className="mt-10 flex flex-wrap items-center gap-3">
            <Link to="/" className="px-4 py-2 rounded-xl text-sm font-semibold bg-white dark:bg-neutral-900 border border-neutral-200 dark:border-neutral-800 hover:-translate-y-0.5 transition-transform">← Back to home</Link>
            <Link to="/support" className="px-4 py-2 rounded-xl text-sm font-semibold text-primary-600 dark:text-primary-400 hover:bg-primary-50 dark:hover:bg-primary-900/40 transition-colors">Contact Support</Link>
          </div>
        </div>
      </main>
    </div>
  );
};

export default InfoPage;
