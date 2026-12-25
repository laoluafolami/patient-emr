import React from 'react';
import { BrowserRouter, Routes, Route, Navigate } from 'react-router-dom';
import { ThemeProvider } from './context/ThemeContext';
import { AuthProvider } from './context/AuthContext';
import { NotificationProvider } from './context/NotificationContext';
import { ProtectedRoute } from './components/ProtectedRoute';
import ErrorBoundary from './components/ErrorBoundary';
import { ScrollToTop } from './components/ScrollToTop';

// Landing page
import LandingPage from './pages/landing/LandingPage';

// Auth pages
import LoginPage from './pages/auth/LoginPage';
import ForgotPasswordPage from './pages/auth/ForgotPasswordPage';
import ResetPasswordPage from './pages/auth/ResetPasswordPage';
import AcceptInvitePage from './pages/auth/AcceptInvitePage';
import SignupPage from './pages/auth/SignupPage';
import InfoPage from './pages/InfoPage';

// Dashboard redirect
import DashboardRedirect from './pages/DashboardRedirect';

// Role portals
import { PatientPortal } from './pages/patient/PatientPortal';
import { DoctorPortal } from './pages/doctor/DoctorPortal';
import { NursePortal } from './pages/nurse/NursePortal';
import { FrontDeskPortal } from './pages/frontdesk/FrontDeskPortal';
import { LabPortal } from './pages/lab/LabPortal';
import { AdminPortal } from './pages/admin/AdminPortal';
import { AccountsPortal } from './pages/accounts/AccountsPortal';
import { PharmacyPortal } from './pages/pharmacy/PharmacyPortal';
import { PlatformPortal } from './pages/platform/PlatformPortal';

function App() {
  return (
    <ErrorBoundary>
      <BrowserRouter>
        <ScrollToTop />
        <ThemeProvider>
          <AuthProvider>
          <NotificationProvider>
          <Routes>
            {/* Landing page */}
            <Route path="/" element={<LandingPage />} />

            {/* Public auth routes */}
            <Route path="/login" element={<LoginPage />} />
            <Route path="/forgot-password" element={<ForgotPasswordPage />} />
            <Route path="/reset-password" element={<ResetPasswordPage />} />
            <Route path="/accept-invite" element={<AcceptInvitePage />} />
            <Route path="/signup" element={<SignupPage />} />

            {/* Public information, support and legal pages */}
            <Route path="/docs" element={<InfoPage topic="documentation" />} />
            <Route path="/support" element={<InfoPage topic="support" />} />
            <Route path="/faq" element={<InfoPage topic="faq" />} />
            <Route path="/status" element={<InfoPage topic="status" />} />
            <Route path="/privacy" element={<InfoPage topic="privacy" />} />
            <Route path="/terms" element={<InfoPage topic="terms" />} />
            <Route path="/hipaa" element={<InfoPage topic="hipaa" />} />
            <Route path="/cookies" element={<InfoPage topic="cookies" />} />

            {/* Smart dashboard redirect — routes by role */}
            <Route
              path="/dashboard"
              element={
                <ProtectedRoute>
                  <DashboardRedirect />
                </ProtectedRoute>
              }
            />

            {/* Patient portal */}
            <Route
              path="/patient/*"
              element={
                <ProtectedRoute allowedRoles={['PATIENT']}>
                  <PatientPortal />
                </ProtectedRoute>
              }
            />

            {/* Doctor portal */}
            <Route
              path="/doctor/*"
              element={
                <ProtectedRoute allowedRoles={['DOCTOR']}>
                  <DoctorPortal />
                </ProtectedRoute>
              }
            />

            {/* Nurse portal */}
            <Route
              path="/nurse/*"
              element={
                <ProtectedRoute allowedRoles={['NURSE']}>
                  <NursePortal />
                </ProtectedRoute>
              }
            />

            {/* Front desk portal */}
            <Route
              path="/frontdesk/*"
              element={
                <ProtectedRoute allowedRoles={['FRONT_DESK']}>
                  <FrontDeskPortal />
                </ProtectedRoute>
              }
            />

            {/* Laboratory portal */}
            <Route
              path="/lab/*"
              element={
                <ProtectedRoute allowedRoles={['LAB_TECHNICIAN']}>
                  <LabPortal />
                </ProtectedRoute>
              }
            />

            {/* Accounts & Finance department */}
            <Route
              path="/accounts/*"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'ACCOUNTS']}>
                  <AccountsPortal />
                </ProtectedRoute>
              }
            />

            {/* Pharmacy department */}
            <Route
              path="/pharmacy/*"
              element={
                <ProtectedRoute allowedRoles={['ADMIN', 'PHARMACIST']}>
                  <PharmacyPortal />
                </ProtectedRoute>
              }
            />

            {/* Admin portal */}
            <Route
              path="/admin/*"
              element={
                <ProtectedRoute allowedRoles={['ADMIN']}>
                  <AdminPortal />
                </ProtectedRoute>
              }
            />

            {/* SaaS platform console (owner & support staff) */}
            <Route
              path="/platform/*"
              element={
                <ProtectedRoute allowedRoles={['PLATFORM_OWNER', 'PLATFORM_SUPPORT']}>
                  <PlatformPortal />
                </ProtectedRoute>
              }
            />

            {/* Catch-all */}
            <Route path="*" element={<Navigate to="/" replace />} />
          </Routes>
          </NotificationProvider>
        </AuthProvider>
      </ThemeProvider>
    </BrowserRouter>
  </ErrorBoundary>
  );
}

export default App;
