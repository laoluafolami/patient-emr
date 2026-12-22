import React from 'react';
import { NavLink, Outlet, Route, Routes, useLocation } from 'react-router-dom';
import { AnimatePresence, motion } from 'framer-motion';
import { useAuth } from '../../context/AuthContext';
import { useTheme } from '../../context/ThemeContext';
import { publicService } from '../../services/saasService';
import { PlatformOverview } from './PlatformOverview';
import { PlatformClinics } from './PlatformClinics';
import { PlatformPlans } from './PlatformPlans';
import { PlatformBilling } from './PlatformBilling';
import { PlatformStaff } from './PlatformStaff';
import { PlatformSettings } from './PlatformSettings';
import { PlatformAudit } from './PlatformAudit';
import { PlatformDataRequests } from './PlatformDataRequests';

const NAV = [
  { to: '/platform', label: 'Overview', end: true, icon: 'M3 12l9-9 9 9M5 10v10h5v-6h4v6h5V10' },
  { to: '/platform/clinics', label: 'Clinics', icon: 'M3 21h18M5 21V7l7-4 7 4v14M9 9h2M13 9h2M9 13h2M13 13h2M10 21v-4h4v4' },
  { to: '/platform/plans', label: 'Plans', icon: 'M12 2l3 6.5 7 .9-5 4.8 1.2 7L12 17.8 5.8 21.2 7 14.2 2 9.4l7-.9L12 2z' },
  { to: '/platform/billing', label: 'Billing', icon: 'M3 10h18M3 7a2 2 0 012-2h14a2 2 0 012 2v10a2 2 0 01-2 2H5a2 2 0 01-2-2V7zm4 8h4' },
  { to: '/platform/staff', label: 'Support staff', icon: 'M17 21v-2a4 4 0 00-4-4H7a4 4 0 00-4 4v2M9 11a4 4 0 100-8 4 4 0 000 8zm12 10v-2a4 4 0 00-3-3.9M16 3.1a4 4 0 010 7.8' },
  { to: '/platform/data', label: 'Data requests', icon: 'M12 3 4 6v6c0 5 3.5 8 8 9 4.5-1 8-4 8-9V6l-8-3zM9 12l2 2 4-4' },
  { to: '/platform/settings', label: 'Settings', icon: 'M12 15a3 3 0 100-6 3 3 0 000 6zm7.4-3a7.4 7.4 0 00-.1-1.2l2-1.6-2-3.4-2.4 1a7.5 7.5 0 00-2-1.2L14.5 3h-4l-.4 2.6a7.5 7.5 0 00-2 1.2l-2.4-1-2 3.4 2 1.6a7.4 7.4 0 000 2.4l-2 1.6 2 3.4 2.4-1a7.5 7.5 0 002 1.2l.4 2.6h4l.4-2.6a7.5 7.5 0 002-1.2l2.4 1 2-3.4-2-1.6c.1-.4.1-.8.1-1.2z' },
  { to: '/platform/audit', label: 'Audit trail', icon: 'M9 12h6M9 16h6M9 8h2M7 3h10a2 2 0 012 2v16l-3-2-3 2-3-2-3 2V5a2 2 0 012-2z' },
];

const PlatformChrome: React.FC = () => {
  const { user, logout } = useAuth();
  const { theme, toggleTheme } = useTheme();
  const location = useLocation();
  const [platformName, setPlatformName] = React.useState('MediCore');
  const [mobileOpen, setMobileOpen] = React.useState(false);

  React.useEffect(() => {
    publicService.getPlatform().then((p) => setPlatformName(p.platformName)).catch(() => undefined);
  }, []);

  const sidebar = (
    <div className="flex h-full flex-col">
      <div className="px-5 pt-6 pb-5">
        <div className="flex items-center gap-3">
          <div className="relative h-10 w-10 rounded-xl bg-gradient-to-br from-lime-400 via-emerald-400 to-teal-500 grid place-items-center shadow-lg shadow-lime-500/30">
            <motion.span
              className="absolute inset-0 rounded-xl bg-lime-400/40 blur-md"
              animate={{ scale: [1, 1.25, 1], opacity: [0.4, 0.1, 0.4] }}
              transition={{ duration: 3, repeat: Infinity }}
            />
            <svg className="relative w-5 h-5 text-slate-950" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2.4} d="M12 3v18M3 12h18" /></svg>
          </div>
          <div>
            <p className="text-sm font-black text-white leading-tight">Lemon Control</p>
            <p className="text-[11px] text-slate-400">{platformName} platform</p>
          </div>
        </div>
      </div>
      <nav className="flex-1 px-3 space-y-1">
        {NAV.map((item) => (
          <NavLink
            key={item.to}
            to={item.to}
            end={item.end}
            onClick={() => setMobileOpen(false)}
            className={({ isActive }) =>
              `group relative flex items-center gap-3 rounded-xl px-3 py-2.5 text-sm font-medium transition ${
                isActive ? 'text-slate-950' : 'text-slate-300 hover:text-white hover:bg-white/5'
              }`
            }
          >
            {({ isActive }) => (
              <>
                {isActive && (
                  <motion.span
                    layoutId="platform-nav-pill"
                    className="absolute inset-0 rounded-xl bg-gradient-to-r from-lime-300 to-emerald-300 shadow-lg shadow-lime-500/20"
                    transition={{ type: 'spring', stiffness: 380, damping: 32 }}
                  />
                )}
                <svg className="relative w-5 h-5 shrink-0" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={1.8} d={item.icon} /></svg>
                <span className="relative">{item.label}</span>
              </>
            )}
          </NavLink>
        ))}
      </nav>
      <div className="p-4 border-t border-white/10">
        <div className="flex items-center gap-3">
          <div className="h-9 w-9 rounded-full bg-gradient-to-br from-lime-400 to-teal-500 grid place-items-center text-sm font-black text-slate-950">
            {(user?.firstName?.[0] ?? 'S').toUpperCase()}
          </div>
          <div className="min-w-0 flex-1">
            <p className="text-sm font-semibold text-white truncate">{user?.firstName} {user?.lastName}</p>
            <p className="text-[11px] text-slate-400 truncate">{user?.role === 'PLATFORM_OWNER' ? 'Platform owner' : 'Support staff'}</p>
          </div>
          <button onClick={() => { void logout(); }} title="Sign out" className="rounded-lg p-2 text-slate-400 hover:text-white hover:bg-white/10">
            <svg className="w-4 h-4" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 16l4-4m0 0l-4-4m4 4H7m6 4v1a3 3 0 01-3 3H6a3 3 0 01-3-3V7a3 3 0 013-3h4a3 3 0 013 3v1" /></svg>
          </button>
        </div>
      </div>
    </div>
  );

  return (
    <div className="min-h-screen bg-slate-50 dark:bg-slate-950 text-slate-900 dark:text-slate-100">
      {/* Ambient background glow */}
      <div className="pointer-events-none fixed inset-0 overflow-hidden">
        <motion.div className="absolute -top-40 -right-32 h-[520px] w-[520px] rounded-full bg-lime-400/20 dark:bg-lime-400/10 blur-3xl"
          animate={{ x: [0, -40, 0], y: [0, 30, 0] }} transition={{ duration: 18, repeat: Infinity, ease: 'easeInOut' }} />
        <motion.div className="absolute -bottom-48 -left-24 h-[480px] w-[480px] rounded-full bg-teal-400/20 dark:bg-teal-500/10 blur-3xl"
          animate={{ x: [0, 50, 0], y: [0, -25, 0] }} transition={{ duration: 22, repeat: Infinity, ease: 'easeInOut' }} />
      </div>

      {/* Desktop sidebar */}
      <aside className="fixed inset-y-0 left-0 z-40 hidden w-64 bg-slate-950 border-r border-white/10 lg:block">{sidebar}</aside>

      {/* Mobile sidebar */}
      <AnimatePresence>
        {mobileOpen && (
          <div className="fixed inset-0 z-50 lg:hidden">
            <motion.div className="absolute inset-0 bg-slate-950/60" initial={{ opacity: 0 }} animate={{ opacity: 1 }} exit={{ opacity: 0 }} onClick={() => setMobileOpen(false)} />
            <motion.aside className="relative h-full w-64 bg-slate-950" initial={{ x: '-100%' }} animate={{ x: 0 }} exit={{ x: '-100%' }} transition={{ type: 'spring', stiffness: 320, damping: 34 }}>
              {sidebar}
            </motion.aside>
          </div>
        )}
      </AnimatePresence>

      <div className="relative lg:pl-64">
        <header className="sticky top-0 z-30 flex items-center justify-between gap-4 border-b border-slate-200/70 dark:border-white/10 bg-white/70 dark:bg-slate-950/70 backdrop-blur-xl px-4 sm:px-6 py-3">
          <button className="lg:hidden rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10" onClick={() => setMobileOpen(true)} aria-label="Open menu">
            <svg className="w-5 h-5" fill="none" stroke="currentColor" viewBox="0 0 24 24"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4 6h16M4 12h16M4 18h16" /></svg>
          </button>
          <div className="flex items-center gap-2 text-sm text-slate-500">
            <span className="relative flex h-2 w-2">
              <span className="absolute inline-flex h-full w-full animate-ping rounded-full bg-emerald-400 opacity-75" />
              <span className="relative inline-flex h-2 w-2 rounded-full bg-emerald-500" />
            </span>
            Live platform data
          </div>
          <button onClick={toggleTheme} className="rounded-lg p-2 text-slate-600 dark:text-slate-300 hover:bg-slate-100 dark:hover:bg-white/10" aria-label="Toggle dark mode">
            {theme === 'dark' ? '☀️' : '🌙'}
          </button>
        </header>

        <main className="px-4 sm:px-6 lg:px-8 py-6 max-w-[1400px] mx-auto">
          <Outlet />
        </main>
      </div>
    </div>
  );
};

export const PlatformPortal: React.FC = () => {
  const location = useLocation();
  return (
    <AnimatePresence mode="wait">
      <motion.div key={location.pathname}>
        <Routes location={location}>
          <Route element={<PlatformChrome />}>
            <Route index element={<PlatformOverview />} />
            <Route path="clinics" element={<PlatformClinics />} />
            <Route path="plans" element={<PlatformPlans />} />
            <Route path="billing" element={<PlatformBilling />} />
            <Route path="staff" element={<PlatformStaff />} />
            <Route path="settings" element={<PlatformSettings />} />
            <Route path="data" element={<PlatformDataRequests />} />
            <Route path="audit" element={<PlatformAudit />} />
          </Route>
        </Routes>
      </motion.div>
    </AnimatePresence>
  );
};

export default PlatformPortal;
