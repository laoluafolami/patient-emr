import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DashboardLayout, NavItem } from '../../layouts/DashboardLayout';
import { useAuth } from '../../context/AuthContext';
import { ProfilePage } from '../shared/ProfilePage';
import { ChangePasswordPage } from '../shared/ChangePasswordPage';
import { SecurityPage } from '../shared/SecurityPage';
import { PharmacyQueuePage } from './PharmacyQueuePage';
import { PharmacyInventoryPage } from './PharmacyInventoryPage';
import { PharmacyDispensesPage } from './PharmacyDispensesPage';
import { PharmacyReportsPage } from './PharmacyReportsPage';

const icon = (d: string) => (
  <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5">
    <path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d={d} />
  </svg>
);

// Admins can open this portal from their sidebar, so give them a way back out.
const adminDashboardNavItem: NavItem = {
  id: 'admin-dashboard',
  label: 'Admin Dashboard',
  path: '/admin/dashboard',
  section: 'Admin',
  icon: icon('M11 19l-7-7 7-7m8 14l-7-7 7-7'),
};

const portalNavItems: NavItem[] = [
  {
    id: 'queue',
    label: 'Dispensing Queue',
    path: '/pharmacy/queue',
    section: 'Pharmacy',
    icon: icon('M19.428 15.428a2 2 0 00-1.022-.547l-2.387-.477a6 6 0 00-3.86.517l-.318.158a6 6 0 01-3.86.517L6.05 15.21a2 2 0 00-1.806.547M8 4h8l-1 1v5.172a2 2 0 00.586 1.414l5 5c1.26 1.26.367 3.414-1.415 3.414H4.828c-1.782 0-2.674-2.154-1.414-3.414l5-5A2 2 0 009 10.172V5L8 4z'),
  },
  {
    id: 'inventory',
    label: 'Drug Inventory',
    path: '/pharmacy/inventory',
    section: 'Pharmacy',
    icon: icon('M20 7l-8-4-8 4m16 0l-8 4m8-4v10l-8 4m0-10L4 7m8 4v10M4 7v10l8 4'),
  },
  {
    id: 'dispenses',
    label: 'Dispensing History',
    path: '/pharmacy/dispenses',
    section: 'Pharmacy',
    icon: icon('M9 5H7a2 2 0 00-2 2v12a2 2 0 002 2h10a2 2 0 002-2V7a2 2 0 00-2-2h-2M9 5a2 2 0 002 2h2a2 2 0 002-2M9 5a2 2 0 012-2h2a2 2 0 012 2m-3 7h3m-3 4h3m-6-4h.01M9 16h.01'),
  },
  {
    id: 'reports',
    label: 'Reports',
    path: '/pharmacy/reports',
    section: 'Insights',
    icon: icon('M9 19v-6a2 2 0 00-2-2H5a2 2 0 00-2 2v6a2 2 0 002 2h2a2 2 0 002-2zm0 0V9a2 2 0 012-2h2a2 2 0 012 2v10m-6 0a2 2 0 002 2h2a2 2 0 002-2m0 0V5a2 2 0 012-2h2a2 2 0 012 2v14a2 2 0 01-2 2h-2a2 2 0 01-2-2z'),
  },
];

/**
 * Pharmacy department portal. Separate from Accounts & Billing: pharmacists see stock, dispensing and
 * prescription revenue, never invoices or claims ledgers. An admin can open the same portal.
 */
export const PharmacyPortal: React.FC = () => {
  const { user } = useAuth();
  const isAdmin = user?.role === 'ADMIN';
  const role = isAdmin ? 'ADMIN' : 'PHARMACIST';
  const navItems = isAdmin ? [adminDashboardNavItem, ...portalNavItems] : portalNavItems;

  return (
    <DashboardLayout navItems={navItems} role={role}>
      <Routes>
        <Route path="queue" element={<PharmacyQueuePage />} />
        <Route path="inventory" element={<PharmacyInventoryPage />} />
        <Route path="dispenses" element={<PharmacyDispensesPage />} />
        <Route path="reports" element={<PharmacyReportsPage />} />
        <Route path="profile" element={<ProfilePage />} />
        <Route path="change-password" element={<ChangePasswordPage />} />
        <Route path="security" element={<SecurityPage />} />
        <Route path="*" element={<Navigate to="queue" replace />} />
      </Routes>
    </DashboardLayout>
  );
};

export default PharmacyPortal;
