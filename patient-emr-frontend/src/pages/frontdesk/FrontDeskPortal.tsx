import React, { useEffect, useState } from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { settingsService } from '../../services/emrService';
import { DashboardLayout, NavItem } from '../../layouts/DashboardLayout';
import { FrontDeskQueuePage } from './FrontDeskQueuePage';
import { FrontDeskRegisterPage } from './FrontDeskRegisterPage';
import { FrontDeskBillingPage } from '../billing/FrontDeskBillingPage';
import { ProfilePage } from '../shared/ProfilePage';
import { ChangePasswordPage } from '../shared/ChangePasswordPage';
import { SecurityPage } from '../shared/SecurityPage';

const navItems: NavItem[] = [
  {
    id: 'queue',
    label: 'Patient Queue',
    path: '/frontdesk/queue',
    section: 'Reception',
    icon: (
      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" />
      </svg>
    ),
  },
  {
    id: 'register',
    label: 'Register & Check In',
    path: '/frontdesk/register',
    section: 'Reception',
    icon: (
      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M18 9v3m0 0v3m0-3h3m-3 0h-3m-2-5a4 4 0 11-8 0 4 4 0 018 0zM3 20a6 6 0 0112 0v1H3v-1z" />
      </svg>
    ),
  },
  {
    id: 'billing',
    label: 'Billing & Payments',
    path: '/frontdesk/billing',
    section: 'Reception',
    icon: (
      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12h6m-6 4h6m2 5H7a2 2 0 01-2-2V5a2 2 0 012-2h5.586a1 1 0 01.707.293l5.414 5.414a1 1 0 01.293.707V19a2 2 0 01-2 2z" />
      </svg>
    ),
  },
];

export const FrontDeskPortal: React.FC = () => {
  // Billing belongs to Accounts; front desk only sees it when an admin switches it on in Settings.
  // null = still loading, so a deep link to /frontdesk/billing waits instead of bouncing to the queue.
  const [billingEnabled, setBillingEnabled] = useState<boolean | null>(null);

  useEffect(() => {
    let active = true;
    settingsService
      .features()
      .then((flags) => {
        if (active) setBillingEnabled(flags.allowFrontDeskBillingView);
      })
      .catch(() => {
        // Fail closed: keep billing hidden if the switch cannot be read.
        if (active) setBillingEnabled(false);
      });
    return () => {
      active = false;
    };
  }, []);

  const visibleNav = billingEnabled ? navItems : navItems.filter((item) => item.id !== 'billing');

  return (
    <DashboardLayout navItems={visibleNav} role="FRONT_DESK">
      <Routes>
        <Route path="queue" element={<FrontDeskQueuePage />} />
        <Route path="register" element={<FrontDeskRegisterPage />} />
        <Route path="billing" element={billingEnabled === null ? null : billingEnabled ? <FrontDeskBillingPage /> : <Navigate to="/frontdesk/queue" replace />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="change-password" element={<ChangePasswordPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="*" element={<Navigate to="/frontdesk/queue" replace />} />
      </Routes>
    </DashboardLayout>
  );
};
