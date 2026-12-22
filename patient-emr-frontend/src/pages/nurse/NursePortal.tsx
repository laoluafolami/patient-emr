import React from 'react';
import { Routes, Route, Navigate } from 'react-router-dom';
import { DashboardLayout, NavItem } from '../../layouts/DashboardLayout';
import { NurseDashboard } from './NurseDashboard';
import { TriagePage } from './TriagePage';
import { NursePatientsPage } from './PatientsPage';
import { ProfilePage } from '../shared/ProfilePage';
import { ChangePasswordPage } from '../shared/ChangePasswordPage';
import { SecurityPage } from '../shared/SecurityPage';

const navItems: NavItem[] = [
  {
    id: 'dashboard',
    label: 'Dashboard',
    path: '/nurse/dashboard',
    section: 'Overview',
    icon: <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M3 12l2-2m0 0l7-7 7 7M5 10v10a1 1 0 001 1h3m10-11l2 2m-2-2v10a1 1 0 01-1 1h-3m-6 0a1 1 0 001-1v-4a1 1 0 011-1h2a1 1 0 011 1v4a1 1 0 001 1m-6 0h6" /></svg>,
  },
  {
    id: 'triage',
    label: 'Triage Queue',
    path: '/nurse/triage',
    section: 'Patient Care',
    icon: <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M4.318 6.318a4.5 4.5 0 000 6.364L12 20.364l7.682-7.682a4.5 4.5 0 00-6.364-6.364L12 7.636l-1.318-1.318a4.5 4.5 0 00-6.364 0z" /></svg>,
  },
  {
    id: 'patients',
    label: 'My Patients',
    path: '/nurse/patients',
    section: 'Patient Care',
    icon: <svg fill="none" stroke="currentColor" viewBox="0 0 24 24" className="w-5 h-5"><path strokeLinecap="round" strokeLinejoin="round" strokeWidth={2} d="M17 20h5v-2a3 3 0 00-5.356-1.857M17 20H7m10 0v-2c0-.656-.126-1.283-.356-1.857M7 20H2v-2a3 3 0 015.356-1.857M7 20v-2c0-.656.126-1.283.356-1.857m0 0a5.002 5.002 0 019.288 0M15 7a3 3 0 11-6 0 3 3 0 016 0z" /></svg>,
  },
];

export const NursePortal: React.FC = () => (
  <DashboardLayout navItems={navItems} role="NURSE">
    <Routes>
      <Route path="dashboard" element={<NurseDashboard />} />
      <Route path="triage" element={<TriagePage />} />
      <Route path="patients" element={<NursePatientsPage />} />
      <Route path="profile" element={<ProfilePage />} />
      <Route path="change-password" element={<ChangePasswordPage />} />
      <Route path="security" element={<SecurityPage />} />
      <Route path="*" element={<Navigate to="dashboard" replace />} />
    </Routes>
  </DashboardLayout>
);
