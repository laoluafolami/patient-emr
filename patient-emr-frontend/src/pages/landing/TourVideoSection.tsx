import React, { useCallback, useEffect, useState } from 'react';
import { AnimatePresence, motion, useReducedMotion } from 'framer-motion';
import { Link } from 'react-router-dom';

const VIDEO_SRC = '/media/medicore-emr-flow-tour-1920x1080.mp4';
const POSTER_SRC = '/media/medicore-emr-flow-tour-poster.jpg';

const EASE = [0.22, 1, 0.36, 1] as const;

const highlights = [
  {
    title: 'One patient, eight roles',
    text: 'Front desk, nursing, doctor, lab, pharmacy, accounts, patient app and admin — 44 seconds end to end.',
    chips: 'from-primary-500 to-sky-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
        <path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2" />
        <circle cx="9" cy="7" r="4" />
        <path d="M22 21v-2a4 4 0 0 0-3-3.87M16 3.13a4 4 0 0 1 0 7.75" />
      </svg>
    ),
  },
  {
    title: 'Real screens, live data',
    text: 'Captured from the actual application — dashboards, queues, the lab bench, dispensing and billing.',
    chips: 'from-secondary-500 to-emerald-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
        <rect x="2" y="3" width="20" height="14" rx="2" />
        <path d="M8 21h8M12 17v4" />
        <path d="m10 8 4 2-4 2V8Z" />
      </svg>
    ),
  },
  {
    title: 'Pricing you can plan for',
    text: 'Starter ₦35,000 · Growth ₦75,000 · Pro ₦150,000 per month — every plan starts with a 30-day free trial.',
    chips: 'from-purple-500 to-fuchsia-400',
    icon: (
      <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={1.8} strokeLinecap="round" strokeLinejoin="round" className="h-5 w-5">
        <path d="M12 2v20M17 5H9.5a3.5 3.5 0 0 0 0 7h5a3.5 3.5 0 0 1 0 7H6" />
      </svg>
    ),
  },
];

export const TourVideoSection: React.FC = () => {
  const [open, setOpen] = useState(false);
  const reduce = useReducedMotion();
  const close = useCallback(() => setOpen(false), []);

  useEffect(() => {
    if (!open) return;
    const onKey = (e: KeyboardEvent) => {
      if (e.key === 'Escape') setOpen(false);
    };
    document.addEventListener('keydown', onKey);
    const previous = document.body.style.overflow;
    document.body.style.overflow = 'hidden';
    return () => {
      document.removeEventListener('keydown', onKey);
      document.body.style.overflow = previous;
    };
  }, [open]);

  return (
    <section id="tour" className="relative overflow-hidden scroll-mt-20 bg-white dark:bg-neutral-900 py-20 lg:py-28">
      {/* Ambient background */}
      <div aria-hidden className="pointer-events-none absolute inset-0">
        <div className="absolute inset-0 bg-gradient-to-b from-blue-50/70 via-white to-emerald-50/60 dark:from-neutral-950 dark:via-neutral-900 dark:to-neutral-950" />
        <motion.div
          className="absolute -top-24 -left-24 h-96 w-96 rounded-full bg-primary-400/25 dark:bg-primary-600/15 blur-3xl"
          animate={reduce ? undefined : { x: [0, 60, 0], y: [0, 40, 0], scale: [1, 1.1, 1] }}
          transition={{ duration: 16, repeat: Infinity, ease: 'easeInOut' }}
        />
        <motion.div
          className="absolute -bottom-32 -right-20 h-[28rem] w-[28rem] rounded-full bg-secondary-400/25 dark:bg-secondary-600/15 blur-3xl"
          animate={reduce ? undefined : { x: [0, -50, 0], y: [0, -30, 0], scale: [1, 1.08, 1] }}
          transition={{ duration: 19, repeat: Infinity, ease: 'easeInOut' }}
        />
        <div
          className="absolute inset-0 opacity-[0.035] dark:opacity-[0.06]"
          style={{
            backgroundImage: 'linear-gradient(rgba(74,144,226,1) 1px, transparent 1px), linear-gradient(90deg, rgba(74,144,226,1) 1px, transparent 1px)',
            backgroundSize: '56px 56px',
            maskImage: 'radial-gradient(ellipse 70% 70% at 50% 45%, #000 30%, transparent 80%)',
            WebkitMaskImage: 'radial-gradient(ellipse 70% 70% at 50% 45%, #000 30%, transparent 80%)',
          }}
        />
      </div>

      <div className="relative max-w-6xl mx-auto px-4 sm:px-6 lg:px-8">
        {/* Heading */}
        <motion.div
          className="text-center max-w-3xl mx-auto"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.4 }}
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.12 } } }}
        >
          <motion.span
            variants={{ hidden: { opacity: 0, y: 20 }, show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } } }}
            className="inline-flex items-center gap-2 px-4 py-2 rounded-full bg-primary-50 dark:bg-primary-900/30 border border-primary-200 dark:border-primary-800/50 mb-5"
          >
            <span className="relative flex h-2 w-2">
              {!reduce && <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-secondary-400 opacity-75" />}
              <span className="relative inline-flex h-2 w-2 rounded-full bg-secondary-500" />
            </span>
            <span className="text-xs font-semibold uppercase tracking-wider text-primary-700 dark:text-primary-300">
              44-second product tour
            </span>
          </motion.span>

          <motion.h2
            variants={{ hidden: { opacity: 0, y: 28 }, show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE } } }}
            className="font-headline font-bold text-3xl sm:text-4xl lg:text-5xl text-neutral-900 dark:text-white leading-tight"
          >
            See every role <span className="gradient-text">in motion</span>
          </motion.h2>

          <motion.p
            variants={{ hidden: { opacity: 0, y: 24 }, show: { opacity: 1, y: 0, transition: { duration: 0.8, ease: EASE } } }}
            className="mt-4 text-base sm:text-lg text-neutral-600 dark:text-neutral-400 leading-relaxed"
          >
            Follow one patient through every station in the clinic — from check-in to settled bill — in a single 44-second walkthrough of MediCore EMR.
          </motion.p>
        </motion.div>

        {/* Video theatre */}
        <motion.div
          className="relative mt-12 lg:mt-16"
          initial={{ opacity: 0, y: 60, scale: 0.94 }}
          whileInView={{ opacity: 1, y: 0, scale: 1 }}
          viewport={{ once: true, amount: 0.25 }}
          transition={{ duration: 0.9, ease: EASE }}
        >
          <motion.div
            aria-hidden
            className="absolute -inset-x-4 -inset-y-4 sm:-inset-x-8 sm:-inset-y-8 rounded-[3rem] bg-gradient-to-r from-primary-500/45 via-purple-500/30 to-secondary-500/45 blur-3xl"
            animate={reduce ? undefined : { opacity: [0.5, 0.95, 0.5], scale: [0.98, 1.03, 0.98] }}
            transition={{ duration: 7, repeat: Infinity, ease: 'easeInOut' }}
          />

          <div className="relative rounded-[1.6rem] sm:rounded-[2.1rem] bg-gradient-to-b from-neutral-700 via-neutral-900 to-black p-1.5 sm:p-2.5 shadow-2xl shadow-primary-900/30 ring-1 ring-white/10">
            <button
              type="button"
              onClick={() => setOpen(true)}
              aria-label="Play the 44-second MediCore EMR product tour"
              className="group relative block w-full aspect-video overflow-hidden rounded-[1.15rem] sm:rounded-[1.55rem] bg-neutral-950 text-left focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400"
            >
              <img
                src={POSTER_SRC}
                alt="MediCore EMR product tour — doctor dashboard preview"
                loading="lazy"
                decoding="async"
                className="absolute inset-0 h-full w-full object-cover transition-transform duration-[1200ms] ease-out group-hover:scale-[1.035]"
              />
              <span className="absolute inset-0 bg-gradient-to-t from-neutral-950/75 via-neutral-950/10 to-neutral-950/25 transition-opacity duration-500 group-hover:opacity-80" />

              {/* Play button with pulsing rings */}
              <span className="absolute inset-0 flex items-center justify-center">
                <span className="relative flex items-center justify-center" style={{ width: 'clamp(4rem, 7vw, 6rem)', height: 'clamp(4rem, 7vw, 6rem)' }}>
                  {!reduce && (
                    <>
                      <motion.span
                        aria-hidden
                        className="absolute inset-0 rounded-full bg-white/45"
                        animate={{ scale: [1, 1.8], opacity: [0.6, 0] }}
                        transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut' }}
                      />
                      <motion.span
                        aria-hidden
                        className="absolute inset-0 rounded-full bg-white/35"
                        animate={{ scale: [1, 1.8], opacity: [0.6, 0] }}
                        transition={{ duration: 2.2, repeat: Infinity, ease: 'easeOut', delay: 1.1 }}
                      />
                    </>
                  )}
                  <span className="relative flex h-full w-full items-center justify-center rounded-full bg-white text-primary-600 shadow-2xl ring-4 ring-white/30 transition-transform duration-300 group-hover:scale-110 group-active:scale-95">
                    <svg viewBox="0 0 24 24" className="ml-0.5 h-7 w-7 sm:h-9 sm:w-9" fill="currentColor">
                      <path d="M8 5.14v13.72a1 1 0 0 0 1.52.85l11-6.86a1 1 0 0 0 0-1.7l-11-6.86A1 1 0 0 0 8 5.14Z" />
                    </svg>
                  </span>
                </span>
              </span>

              {/* Bottom chrome */}
              <span className="pointer-events-none absolute inset-x-0 bottom-0 flex items-center justify-between gap-3 p-4 sm:p-6">
                <span className="inline-flex items-center gap-2 rounded-full bg-neutral-950/60 px-3.5 py-1.5 text-[11px] sm:text-xs font-semibold text-white/90 backdrop-blur-md ring-1 ring-white/15">
                  <span className="h-1.5 w-1.5 rounded-full bg-secondary-400" />
                  MediCore EMR · Product tour
                </span>
                <span className="rounded-full bg-neutral-950/60 px-3 py-1.5 text-[11px] sm:text-xs font-semibold tabular-nums text-white/90 backdrop-blur-md ring-1 ring-white/15">
                  0:44
                </span>
              </span>
            </button>
          </div>
        </motion.div>

        {/* Highlights */}
        <motion.div
          className="mt-10 sm:mt-12 grid gap-4 sm:grid-cols-3"
          initial="hidden"
          whileInView="show"
          viewport={{ once: true, amount: 0.3 }}
          variants={{ hidden: {}, show: { transition: { staggerChildren: 0.12 } } }}
        >
          {highlights.map((item) => (
            <motion.div
              key={item.title}
              variants={{ hidden: { opacity: 0, y: 26 }, show: { opacity: 1, y: 0, transition: { duration: 0.7, ease: EASE } } }}
              whileHover={reduce ? undefined : { y: -5 }}
              className="flex items-start gap-4 rounded-2xl border border-neutral-200/80 dark:border-neutral-800 bg-white/75 dark:bg-neutral-800/50 backdrop-blur-sm p-5 shadow-elevation-1 hover:shadow-elevation-3 transition-shadow"
            >
              <span className={`flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-gradient-to-br ${item.chips} text-white shadow-md`}>
                {item.icon}
              </span>
              <span>
                <span className="block font-semibold text-neutral-900 dark:text-white">{item.title}</span>
                <span className="mt-1 block text-sm leading-relaxed text-neutral-600 dark:text-neutral-400">{item.text}</span>
              </span>
            </motion.div>
          ))}
        </motion.div>

        {/* Closing line */}
        <motion.div
          className="mt-10 flex flex-col sm:flex-row items-center justify-center gap-3 sm:gap-5 text-center"
          initial={{ opacity: 0, y: 20 }}
          whileInView={{ opacity: 1, y: 0 }}
          viewport={{ once: true, amount: 0.5 }}
          transition={{ duration: 0.7, ease: EASE }}
        >
          <span className="text-neutral-600 dark:text-neutral-400">Ready to see it with your own patients?</span>
          <Link
            to="/signup"
            className="group inline-flex items-center gap-2 font-semibold text-primary-600 dark:text-primary-400 hover:text-primary-700 dark:hover:text-primary-300 transition-colors"
          >
            Start your 30-day free trial
            <span aria-hidden className="inline-block transition-transform duration-300 group-hover:translate-x-1">→</span>
          </Link>
        </motion.div>
      </div>

      {/* Lightbox / fly-out player */}
      <AnimatePresence>
        {open && (
          <motion.div
            key="tour-lightbox"
            className="fixed inset-0 z-[100] flex items-center justify-center p-3 sm:p-6 lg:p-10"
            role="dialog"
            aria-modal="true"
            aria-label="MediCore EMR product tour video"
            initial={{ opacity: 0 }}
            animate={{ opacity: 1 }}
            exit={{ opacity: 0 }}
            transition={{ duration: 0.25 }}
          >
            <motion.div
              aria-hidden
              className="absolute inset-0 bg-neutral-950/90 backdrop-blur-md"
              onClick={close}
              initial={{ opacity: 0 }}
              animate={{ opacity: 1 }}
              exit={{ opacity: 0 }}
            />

            <motion.div
              className="relative w-full"
              // Keep the 16:9 frame inside short viewports (e.g. phones in landscape)
              style={{ maxWidth: 'min(72rem, calc((100vh - 7.5rem) * 16 / 9))' }}
              initial={{ opacity: 0, scale: 0.88, y: 44 }}
              animate={{ opacity: 1, scale: 1, y: 0 }}
              exit={{ opacity: 0, scale: 0.94, y: 20 }}
              transition={{ type: 'spring', stiffness: 240, damping: 26, mass: 0.9 }}
            >
              <div className="relative aspect-video overflow-hidden rounded-2xl sm:rounded-3xl bg-black shadow-2xl ring-1 ring-white/15">
                {/* Mounted only while open, so the video downloads and plays on demand */}
                <video
                  src={VIDEO_SRC}
                  poster={POSTER_SRC}
                  controls
                  autoPlay
                  playsInline
                  preload="auto"
                  className="h-full w-full object-contain"
                >
                  Your browser does not support embedded video. You can still start a free trial and explore MediCore EMR live.
                </video>
              </div>

              <div className="mt-3 sm:mt-4 flex flex-wrap items-center justify-between gap-3 text-white/80">
                <p className="text-xs sm:text-sm">
                  MediCore EMR · Product tour <span className="text-white/40">·</span> 44 seconds
                  <span className="hidden sm:inline text-white/40"> · </span>
                  <span className="hidden sm:inline text-white/60">Press Esc to close</span>
                </p>
                <Link
                  to="/signup"
                  onClick={close}
                  className="group inline-flex items-center gap-2 rounded-full bg-white px-5 py-2.5 text-sm font-semibold text-neutral-900 shadow-lg transition-colors hover:bg-neutral-100"
                >
                  Start your free trial
                  <span aria-hidden className="transition-transform duration-300 group-hover:translate-x-1">→</span>
                </Link>
              </div>

              <motion.button
                type="button"
                onClick={close}
                aria-label="Close video"
                autoFocus
                whileHover={reduce ? undefined : { scale: 1.08, rotate: 90 }}
                whileTap={reduce ? undefined : { scale: 0.92 }}
                className="absolute -top-3 -right-2 sm:-top-4 sm:-right-4 flex h-10 w-10 items-center justify-center rounded-full bg-white text-neutral-900 shadow-xl ring-1 ring-black/10 hover:bg-neutral-100 focus:outline-none focus-visible:ring-4 focus-visible:ring-primary-400"
              >
                <svg viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth={2.4} strokeLinecap="round" className="h-5 w-5">
                  <path d="M6 6l12 12M18 6L6 18" />
                </svg>
              </motion.button>
            </motion.div>
          </motion.div>
        )}
      </AnimatePresence>
    </section>
  );
};

export default TourVideoSection;
