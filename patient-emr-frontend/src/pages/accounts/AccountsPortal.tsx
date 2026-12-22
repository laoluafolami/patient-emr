import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DashboardLayout, NavItem } from '../../layouts/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { FrontDeskBillingPage } from '../billing/FrontDeskBillingPage';
import { AdminClaimsPage } from '../admin/AdminClaimsPage';
import { ProfilePage } from '../shared/ProfilePage';
import { ChangePasswordPage } from '../shared/ChangePasswordPage';
import { SecurityPage } from '../shared/SecurityPage';

// Admins can open this portal from their sidebar, so give them a way back out.
const adminDashboardNavItem: NavItem = {
  id: 'admin-dashboard',
  label: 'Admin Dashboard',
  path: '/admin/dashboard',
  section: 'Admin',
  icon: (
    <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
      <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M11 19l-7-7 7-7m8 14l-7-7 7-7" />
    </svg>
  ),
};

const portalNavItems: NavItem[] = [
  {
    id: 'billing',
    label: 'Billing & Payments',
    path: '/accounts/billing',
    section: 'Finance',
    icon: (
      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 10h18M7 15h1m4 0h1m-7 4h12a3 3 0 003-3V8a3 3 0 00-3-3H6a3 3 0 00-3 3v8a3 3 0 003 3z" />
      </svg>
    ),
  },
  {
    id: 'claims',
    label: 'HMO Claims',
    path: '/accounts/claims',
    section: 'Finance',
    icon: (
      <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
        <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M9 12l2 2 4-4m5.618-4.016A11.955 11.955 0 0112 2.944a11.955 11.955 0 01-8.618 3.04A12.02 12.02 0 003 9c0 5.591 3.824 10.29 9 11.622 5.176-1.332 9-6.03 9-11.622 0-1.042-.133-2.052-.382-3.016z" />
      </svg>
    ),
  },
];

/**
 * Accounts & Finance department portal. Accounts officers land here after login; an admin can
 * open the same portal (the layout keeps admin branding for them).
 */
export const AccountsPortal: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const role = isAdmin ? 'ADMIN' : 'ACCOUNTS';
  const navItems = isAdmin ? [adminDashboardNavItem, ...portalNavItems] : portalNavItems;

  return (
    <DashboardLayout navItems={navItems} role={role}>
      <Routes>
        <Route path="billing" element={<FrontDeskBillingPage variant="accounts" />} />
        <Route path="claims" element={<AdminClaimsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="change-password" element={<ChangePasswordPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="*" element={<Navigate to="billing" replace />} />
      </Routes>
    </DashboardLayout>
  );
};

export default AccountsPortal;
