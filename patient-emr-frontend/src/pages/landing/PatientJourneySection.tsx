import React, { useEffect, useRef, useState } from 'react';
import { useReducedMotion } from 'framer-motion';
import { AnimatePresence, motion, EASE_OUT } from '../../components/motion';

interface Stage {
  status: string;
  title: string;
  who: string;
  icon: string;
  color: string;
  text: string;
  tags: string[];
}

const stages: Stage[] = [
  {
    status: 'WAITING',
    title: 'Front desk checks the patient in',
    who: 'Front Desk',
    icon: '🛎️',
    color: 'from-sky-500 to-blue-400',
    text: 'Reception registers a walk-in or checks in a booked appointment, capturing HMO or insurance details up front — so the patient’s cover is known before they see anyone.',
    tags: ['Walk-ins & booked visits', 'HMO provider, plan & member ID', 'Patient record linked'],
  },
  {
    status: 'TRIAGED',
    title: 'Nursing station records vitals',
    who: 'Nursing Station',
    icon: '🩺',
    color: 'from-emerald-500 to-teal-400',
    text: 'The patient moves to the nursing station. A nurse opens them in the triage queue and records temperature, blood pressure, pulse, respiration, SpO₂ and weight — all tied to the visit.',
    tags: ['Live triage queue', 'Structured vitals', 'Instant doctor visibility'],
  },
  {
    status: 'ASSIGNED',
    title: 'Front desk directs the patient to a doctor',
    who: 'Front Desk',
    icon: '📋',
    color: 'from-sky-500 to-blue-400',
    text: 'The patient returns to reception. The front desk assigns the doctor and tells the patient who to see — and the patient appears in that doctor’s clinic queue straight away.',
    tags: ['Assign doctor', 'Reception-guided flow', 'Live clinic queue'],
  },
  {
    status: 'IN_CONSULTATION',
    title: 'Doctor consults — and orders tests',
    who: 'Doctor',
    icon: '👨‍⚕️',
    color: 'from-purple-500 to-indigo-400',
    text: 'The doctor reviews the triage vitals, documents notes that auto-save, and — when needed — orders lab tests and sends the patient to the laboratory.',
    tags: ['Auto-saving notes', 'Lab orders with sample type', 'Visit-linked consultation'],
  },
  {
    status: 'IN_LAB',
    title: 'Lab receives the patient and runs the tests',
    who: 'Laboratory',
    icon: '🧪',
    color: 'from-fuchsia-500 to-pink-400',
    text: 'The order lands on the lab bench. The technician accepts the patient, records the sample type, marks the sample collected, enters a result for each test, and can attach a scanned report.',
    tags: ['Sample collection', 'Result entry per test', 'PDF / image report upload'],
  },
  {
    status: 'AWAITING_REVIEW',
    title: 'Doctor reviews the results with the patient',
    who: 'Doctor & Patient',
    icon: '🔬',
    color: 'from-amber-500 to-orange-400',
    text: 'Once every test is complete, the results return to the ordering doctor’s queue. The doctor sits with the patient, talks through each value, and marks the results reviewed.',
    tags: ['Results-ready queue', 'Countersign by ordering doctor', 'Shared review with patient'],
  },
  {
    status: 'COMPLETED',
    title: 'Visit closes and the record is complete',
    who: 'Doctor',
    icon: '✅',
    color: 'from-secondary-500 to-green-400',
    text: 'The doctor signs the consultation. Diagnosis, treatment plan and the reviewed lab results are saved together and the visit is completed — a clean, traceable record of the whole journey.',
    tags: ['One-tap sign-off', 'Visit COMPLETED', 'Full audit trail'],
  },
];

const statusTone: Record<string, string> = {
  WAITING: 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300',
  TRIAGED: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
  ASSIGNED: 'bg-sky-100 text-sky-700 dark:bg-sky-900/50 dark:text-sky-300',
  IN_CONSULTATION: 'bg-purple-100 text-purple-700 dark:bg-purple-900/50 dark:text-purple-300',
  IN_LAB: 'bg-fuchsia-100 text-fuchsia-700 dark:bg-fuchsia-900/50 dark:text-fuchsia-300',
  AWAITING_REVIEW: 'bg-amber-100 text-amber-700 dark:bg-amber-900/50 dark:text-amber-300',
  COMPLETED: 'bg-emerald-100 text-emerald-700 dark:bg-emerald-900/50 dark:text-emerald-300',
};

/* Mini pieces of the patient's record shown inside the mock visit card. */
const MockBody: React.FC<{ status: string }> = ({ status }) => {
  switch (status) {
    case 'WAITING':
      return (
        <div className="space-y-2 text-xs">
          {[
            ['Patient', 'Ngozi E.'],
            ['Reason', 'Fever & headache · 3 days'],
            ['Phone', '0803 555 1234'],
          ].map(([k, v]) => (
            <div key={k} className="flex justify-between rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
              <span className="text-neutral-500 dark:text-neutral-400">{k}</span>
              <span className="font-semibold text-neutral-800 dark:text-neutral-100">{v}</span>
            </div>
          ))}
          <div className="flex items-center justify-between rounded-xl bg-sky-50 dark:bg-sky-950/40 border border-sky-200 dark:border-sky-800/50 px-3 py-2">
            <span className="font-semibold text-sky-700 dark:text-sky-300">🛡️ Hygeia HMO</span>
            <span className="text-[11px] text-sky-600 dark:text-sky-400">Gold Family · HYG-55021</span>
          </div>
        </div>
      );
    case 'TRIAGED':
      return (
        <div className="grid grid-cols-2 gap-2 text-xs">
          {[
            ['🌡️ Temp', '38.4 °C', true],
            ['🩸 BP', '118/76', false],
            ['💓 Pulse', '96 bpm', false],
            ['🫁 SpO₂', '97 %', false],
            ['⚖️ Weight', '68 kg', false],
            ['🌬️ Resp', '20 /min', false],
          ].map(([label, value, alert]) => (
            <div key={label as string} className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
              <p className="text-[10px] text-neutral-500 dark:text-neutral-400">{label}</p>
              <p className={`font-bold font-mono ${alert ? 'text-amber-600 dark:text-amber-400' : 'text-neutral-800 dark:text-neutral-100'}`}>{value}</p>
            </div>
          ))}
        </div>
      );
    case 'ASSIGNED':
      return (
        <div className="space-y-2 text-xs">
          <div className="flex items-center gap-3 rounded-xl bg-purple-50 dark:bg-purple-950/40 border border-purple-200 dark:border-purple-800/50 px-3 py-2.5">
            <div className="w-8 h-8 rounded-lg bg-purple-500 text-white flex items-center justify-center font-bold text-[11px]">JS</div>
            <div>
              <p className="font-semibold text-neutral-800 dark:text-neutral-100">Dr. James Smith</p>
              <p className="text-[10px] text-neutral-500 dark:text-neutral-400">General Practice · Outpatient</p>
            </div>
          </div>
          <div className="flex items-center gap-2 rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
            <span className="w-1.5 h-1.5 rounded-full bg-secondary-500 animate-pulse" />
            <span className="text-neutral-600 dark:text-neutral-300">“Please see Dr. Smith in Room 2.”</span>
          </div>
        </div>
      );
    case 'IN_CONSULTATION':
      return (
        <div className="space-y-2 text-xs">
          <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
            <p className="text-[10px] text-neutral-500 dark:text-neutral-400 mb-0.5">Diagnosis</p>
            <p className="font-semibold text-neutral-800 dark:text-neutral-100">Suspected malaria — confirm with lab</p>
          </div>
          <div className="flex flex-wrap gap-1.5">
            {['Full blood count', 'Malaria parasite'].map((t) => (
              <span key={t} className="px-2.5 py-1 rounded-full bg-purple-100 dark:bg-purple-900/50 text-purple-700 dark:text-purple-300 font-semibold text-[11px]">{t}</span>
            ))}
          </div>
          <div className="rounded-xl bg-gradient-to-r from-purple-500 to-indigo-400 text-white text-center py-2 font-semibold">Send patient to lab →</div>
        </div>
      );
    case 'IN_LAB':
      return (
        <div className="space-y-2 text-xs">
          <div className="flex justify-between rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
            <span className="text-neutral-500 dark:text-neutral-400">Specimen</span>
            <span className="font-semibold text-neutral-800 dark:text-neutral-100">Venous blood</span>
          </div>
          {['Full blood count', 'Malaria parasite'].map((t) => (
            <div key={t} className="flex items-center justify-between rounded-xl bg-fuchsia-50 dark:bg-fuchsia-950/40 px-3 py-2">
              <span className="text-neutral-700 dark:text-neutral-200 font-medium">{t}</span>
              <span className="text-fuchsia-600 dark:text-fuchsia-400 font-semibold">Result ready ✓</span>
            </div>
          ))}
          <div className="text-[11px] text-neutral-500 dark:text-neutral-400">📎 attached_report.pdf</div>
        </div>
      );
    case 'AWAITING_REVIEW':
      return (
        <div className="space-y-2 text-xs">
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 px-3 py-2">
            <p className="font-semibold text-neutral-800 dark:text-neutral-100">Full blood count</p>
            <p className="text-neutral-600 dark:text-neutral-300">Hb 10.2 g/dL · Mild anaemia</p>
          </div>
          <div className="rounded-xl bg-amber-50 dark:bg-amber-950/40 border border-amber-200 dark:border-amber-800/50 px-3 py-2">
            <p className="font-semibold text-neutral-800 dark:text-neutral-100">Malaria parasite</p>
            <p className="text-neutral-600 dark:text-neutral-300">RDT: POSITIVE (P. falciparum)</p>
          </div>
          <div className="rounded-xl bg-secondary-500 text-white text-center py-2 font-semibold">✓ Mark results reviewed</div>
        </div>
      );
    default:
      return (
        <div className="space-y-2 text-xs">
          <div className="flex items-center gap-2 rounded-xl bg-emerald-50 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800/50 px-3 py-3">
            <span className="text-lg">✅</span>
            <div>
              <p className="font-bold text-emerald-700 dark:text-emerald-300">Visit completed</p>
              <p className="text-[11px] text-neutral-500 dark:text-neutral-400">Signed &amp; saved · 11:12 AM</p>
            </div>
          </div>
          <div className="rounded-xl bg-neutral-50 dark:bg-neutral-800/60 px-3 py-2">
            <p className="text-[10px] text-neutral-500 dark:text-neutral-400">Final diagnosis</p>
            <p className="font-semibold text-neutral-800 dark:text-neutral-100">Malaria (P. falciparum), uncomplicated</p>
          </div>
        </div>
      );
  }
};

export const PatientJourneySection: React.FC = () => {
  const ref = useRef<HTMLElement>(null);
  const reduce = useReducedMotion();
  const [visible, setVisible] = useState(false);
  const [active, setActive] = useState(0);
  const [paused, setPaused] = useState(false);
  const [dir, setDir] = useState(1);

  useEffect(() => {
    const el = ref.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      ([entry]) => { if (entry.isIntersecting) setVisible(true); },
      { threshold: 0.15 }
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, []);

  useEffect(() => {
    if (!visible || paused || reduce) return;
    const timer = setTimeout(() => {
      setDir(1);
      setActive((prev) => (prev + 1) % stages.length);
    }, 3600);
    return () => clearTimeout(timer);
  }, [visible, paused, reduce, active]);

  const goTo = (i: number) => {
    setDir(i >= active ? 1 : -1);
    setActive(i);
  };

  const stage = stages[active];
  const progress = active / (stages.length - 1);

  return (
    <section
      id="journey"
      ref={ref}
      className="py-24 relative overflow-hidden bg-gradient-to-b from-white via-primary-50/40 to-white dark:from-neutral-900 dark:via-neutral-950 dark:to-neutral-900"
    >
      {/* Background decoration */}
      <div className="absolute inset-0 opacity-[0.03] dark:opacity-[0.05]" style={{
        backgroundImage: `linear-gradient(rgba(74,144,226,1) 1px, transparent 1px), linear-gradient(90deg, rgba(74,144,226,1) 1px, transparent 1px)`,
        backgroundSize: '56px 56px',
      }} />
      <div className="absolute top-24 -left-24 w-80 h-80 rounded-full bg-sky-300/20 dark:bg-sky-700/10 blur-3xl animate-drift pointer-events-none" />
      <div className="absolute bottom-16 -right-24 w-96 h-96 rounded-full bg-purple-300/20 dark:bg-purple-700/10 blur-3xl animate-drift-slow pointer-events-none" />

      <div className="relative max-w-7xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Header */}
        <div className={`text-center mb-14 transition-all duration-700 ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'}`}>
          <div className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-sky-50 dark:bg-sky-900/30 border border-sky-200 dark:border-sky-800/50 mb-4">
            <span className="text-xs font-semibold text-sky-700 dark:text-sky-300 uppercase tracking-wide">Patient Journey</span>
          </div>
          <h2 className="text-4xl lg:text-5xl font-bold font-headline text-neutral-900 dark:text-white mb-4">
            From Front Desk to <span className="gradient-text">Follow-Up</span>
          </h2>
          <p className="text-lg text-neutral-600 dark:text-neutral-400 max-w-2xl mx-auto">
            One connected visit flow — reception, nursing station, doctor and laboratory all working from the same live visit record.
          </p>
        </div>

        {/* Stepper track */}
        <div
          className={`relative mb-10 transition-all duration-700 delay-150 ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'}`}
          onMouseEnter={() => setPaused(true)}
          onMouseLeave={() => setPaused(false)}
        >
          {/* Rail */}
          <div className="absolute top-6 sm:top-7 left-[7%] right-[7%] h-1 rounded-full bg-neutral-200 dark:bg-neutral-700 hidden sm:block" />
          <div className="absolute top-6 sm:top-7 left-[7%] right-[7%] h-1 hidden sm:block pointer-events-none">
            <motion.div
              className="h-full rounded-full bg-gradient-to-r from-sky-500 via-purple-500 to-secondary-500 origin-left"
              initial={{ scaleX: 0 }}
              animate={{ scaleX: progress }}
              transition={{ duration: 0.6, ease: EASE_OUT }}
            />
          </div>

          <ol className="relative grid grid-cols-7 gap-1 sm:gap-2">
            {stages.map((s, i) => {
              const isActive = i === active;
              const isDone = i < active;
              return (
                <li key={s.status} className="flex flex-col items-center text-center">
                  <button
                    onClick={() => goTo(i)}
                    aria-label={`${s.who}: ${s.title}`}
                    aria-current={isActive ? 'step' : undefined}
                    className="group flex flex-col items-center gap-2 w-full focus:outline-none"
                  >
                    <motion.span
                      animate={{ scale: isActive ? 1.12 : 1 }}
                      transition={{ type: 'spring', stiffness: 340, damping: 20 }}
                      className={`relative w-11 h-11 sm:w-14 sm:h-14 rounded-2xl flex items-center justify-center text-lg sm:text-2xl transition-all duration-300 ${
                        isActive
                          ? `bg-gradient-to-br ${s.color} shadow-elevation-3 ring-4 ring-white dark:ring-neutral-900`
                          : isDone
                            ? `bg-gradient-to-br ${s.color} opacity-90 shadow-elevation-1`
                            : 'bg-white dark:bg-neutral-800 border border-neutral-200 dark:border-neutral-700 group-hover:border-primary-300'
                      }`}
                    >
                      {isActive && (
                        <motion.span
                          key={`pulse-${i}`}
                          className={`absolute inset-0 rounded-2xl bg-gradient-to-br ${s.color} opacity-40`}
                          initial={{ scale: 1, opacity: 0.45 }}
                          animate={{ scale: 1.5, opacity: 0 }}
                          transition={{ duration: 1.6, repeat: Infinity, ease: EASE_OUT }}
                        />
                      )}
                      <span className="relative">{s.icon}</span>
                    </motion.span>
                    <span className={`text-[10px] sm:text-xs font-semibold leading-tight transition-colors duration-300 ${
                      isActive ? 'text-neutral-900 dark:text-white' : 'text-neutral-500 dark:text-neutral-400'
                    }`}>
                      <span className="hidden sm:inline">{s.who}</span>
                      <span className="sm:hidden">{i + 1}</span>
                    </span>
                  </button>
                </li>
              );
            })}
          </ol>
        </div>

        {/* Detail + live visit mock */}
        <div className={`grid lg:grid-cols-2 gap-8 items-stretch transition-all duration-700 delay-200 ${visible ? 'opacity-100 translate-y-0' : 'opacity-0 translate-y-8'}`}>
          {/* Left: active stage */}
          <div
            className="clay rounded-3xl p-7 lg:p-9 flex flex-col relative overflow-hidden"
            onMouseEnter={() => setPaused(true)}
            onMouseLeave={() => setPaused(false)}
          >
            {/* stage progress bar */}
            <div className="absolute top-0 left-0 right-0 h-1 bg-neutral-100 dark:bg-neutral-800">
              <motion.div
                key={`bar-${active}-${paused}`}
                className={`h-full bg-gradient-to-r ${stage.color}`}
                initial={{ width: '0%' }}
                animate={{ width: paused || reduce ? `${((active + 1) / stages.length) * 100}%` : '100%' }}
                transition={{ duration: paused || reduce ? 0.3 : 3.6, ease: 'linear' }}
              />
            </div>

            <AnimatePresence mode="wait" custom={dir}>
              <motion.div
                key={stage.status}
                custom={dir}
                initial={{ opacity: 0, x: dir * 28 }}
                animate={{ opacity: 1, x: 0 }}
                exit={{ opacity: 0, x: dir * -28 }}
                transition={{ duration: 0.32, ease: EASE_OUT }}
                className="flex flex-col h-full"
              >
                <div className="flex flex-wrap items-center gap-2 mb-4">
                  <span className={`inline-flex items-center gap-2 px-3 py-1.5 rounded-full bg-gradient-to-r ${stage.color} text-white text-xs font-bold`}>
                    <span>{stage.icon}</span> {stage.who}
                  </span>
                  <span className={`px-3 py-1.5 rounded-full text-[11px] font-bold tracking-wide ${statusTone[stage.status] || ''}`}>
                    {stage.status.replace('_', ' ')}
                  </span>
                  <span className="ml-auto text-xs font-semibold text-neutral-400 dark:text-neutral-500 font-mono">
                    {String(active + 1).padStart(2, '0')} / {String(stages.length).padStart(2, '0')}
                  </span>
                </div>

                <h3 className="text-2xl lg:text-3xl font-bold font-headline text-neutral-900 dark:text-white mb-3 leading-tight">
                  {stage.title}
                </h3>
                <p className="text-neutral-600 dark:text-neutral-400 leading-relaxed mb-6">
                  {stage.text}
                </p>

                <div className="flex flex-wrap gap-2 mt-auto">
                  {stage.tags.map((tag) => (
                    <span key={tag} className="px-3 py-1.5 rounded-full text-xs font-semibold bg-neutral-100 dark:bg-neutral-800 text-neutral-600 dark:text-neutral-300">
                      {tag}
                    </span>
                  ))}
                </div>
              </motion.div>
            </AnimatePresence>
          </div>

          {/* Right: live visit card */}
          <div className="relative">
            <div className={`absolute inset-3 rounded-3xl blur-2xl opacity-20 bg-gradient-to-br ${stage.color} transition-all duration-700`} />
            <div className="relative clay rounded-3xl overflow-hidden h-full flex flex-col border border-white/60 dark:border-neutral-700/60">
              {/* Visit header */}
              <div className={`bg-gradient-to-r ${stage.color} p-5 transition-all duration-500`}>
                <div className="flex items-center justify-between gap-3">
                  <div className="flex items-center gap-3 min-w-0">
                    <div className="w-11 h-11 rounded-2xl bg-white/25 flex items-center justify-center font-bold text-white flex-shrink-0">NE</div>
                    <div className="min-w-0">
                      <p className="text-white font-bold leading-tight truncate">Ngozi E. · Visit #A-1042</p>
                      <p className="text-white/80 text-xs">Fever &amp; headache for 3 days · Walk-in</p>
                    </div>
                  </div>
                  <AnimatePresence mode="wait">
                    <motion.span
                      key={stage.status}
                      initial={{ opacity: 0, scale: 0.85, y: -6 }}
                      animate={{ opacity: 1, scale: 1, y: 0 }}
                      exit={{ opacity: 0, scale: 0.85, y: 6 }}
                      transition={{ duration: 0.22 }}
                      className="px-2.5 py-1 rounded-full bg-white/25 backdrop-blur-sm text-white text-[10px] font-bold tracking-wide whitespace-nowrap"
                    >
                      {stage.status.replace('_', ' ')}
                    </motion.span>
                  </AnimatePresence>
                </div>
                {/* Stage dots */}
                <div className="flex gap-1.5 mt-4">
                  {stages.map((s, i) => (
                    <motion.div
                      key={s.status}
                      animate={{ flexGrow: i <= active ? 1 : 0.35, opacity: i <= active ? 1 : 0.35 }}
                      transition={{ duration: 0.4, ease: EASE_OUT }}
                      className="h-1.5 rounded-full bg-white"
                    />
                  ))}
                </div>
              </div>

              {/* Visit body */}
              <div className="p-5 flex-1">
                <AnimatePresence mode="wait">
                  <motion.div
                    key={stage.status}
                    initial={{ opacity: 0, y: 14 }}
                    animate={{ opacity: 1, y: 0 }}
                    exit={{ opacity: 0, y: -10 }}
                    transition={{ duration: 0.3, ease: EASE_OUT }}
                  >
                    <MockBody status={stage.status} />
                  </motion.div>
                </AnimatePresence>
              </div>

              {/* Visit footer */}
              <div className="px-5 pb-5 flex items-center justify-between text-[11px] text-neutral-500 dark:text-neutral-400">
                <span>MediCore EMR · live visit record</span>
                <span className="inline-flex items-center gap-1.5">
                  <span className="w-1.5 h-1.5 rounded-full bg-secondary-500 animate-pulse" />
                  synced across all roles
                </span>
              </div>
            </div>
          </div>
        </div>
      </div>
    </section>
  );
};

export default PatientJourneySection;
