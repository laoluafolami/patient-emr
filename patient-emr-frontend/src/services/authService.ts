import apiClient from './apiClient';

export interface OrganisationBrand {
  id: string;
  name: string;
  displayName: string | null;
  logoUrl: string | null;
  primaryColor: string;
  slug: string;
  currency?: string;
  status?: string;
}

export interface LoginCredentials {
  email: string;
  password: string;
  /** Second-factor fields, only sent after the server asks for them. */
  mfaCode?: string;
  recoveryCode?: string;
  challengeToken?: string;
}

export interface AuthUserPayload {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  status: string;
  phone?: string;
  dateOfBirth?: string;
  mfaEnabled?: boolean;
  organisation?: OrganisationBrand | null;
}

export interface LastLoginInfo {
  /** Last activity time of the previous active session (ISO). */
  at: string;
  ipAddress: string | null;
  userAgent: string | null;
}

export interface LoginSuccessData {
  mfaRequired?: false;
  token: string;
  expiresAt: string;
  lastLogin?: LastLoginInfo | null;
  user: AuthUserPayload;
  organisation?: OrganisationBrand | null;
}

export interface ActiveSession {
  id: string;
  createdAt: string;
  lastActiveAt: string;
  expiresAt: string;
  ipAddress: string | null;
  userAgent: string | null;
  current: boolean;
}

export interface MfaChallengeData {
  mfaRequired: true;
  challengeToken: string;
}

export type LoginResponse = {
  success: boolean;
  message: string;
  data: LoginSuccessData | MfaChallengeData;
};

export const isMfaChallenge = (data: LoginSuccessData | MfaChallengeData): data is MfaChallengeData =>
  (data as MfaChallengeData).mfaRequired === true;

export type Role = 'PATIENT' | 'NURSE' | 'DOCTOR' | 'ADMIN' | 'FRONT_DESK' | 'LAB_TECHNICIAN' | 'ACCOUNTS' | 'PHARMACIST' | 'PLATFORM_OWNER' | 'PLATFORM_SUPPORT';

export interface User {
  id: string;
  email: string;
  firstName: string;
  lastName: string;
  role: Role;
  status: string;
  phone?: string;
  dateOfBirth?: string;
  mfaEnabled?: boolean;
  organisation?: OrganisationBrand | null;
}

export interface MfaStatus {
  mfaEnabled: boolean;
  recoveryCodesRemaining: number;
}

export interface MfaSetupData {
  secret: string;
  otpauthUrl: string;
  qrCodeDataUrl: string;
  issuer: string;
  account: string;
}

export const authService = {
  login: async (credentials: LoginCredentials): Promise<LoginResponse> => {
    const response = await apiClient.post<LoginResponse>('/auth/login', credentials);
    return response.data;
  },

  logout: async (): Promise<void> => {
    await apiClient.post('/auth/logout');
  },

  forgotPassword: async (email: string): Promise<{ success: boolean; message: string }> => {
    const response = await apiClient.post('/auth/forgot-password', { email });
    return response.data;
  },

  resetPassword: async (
    token: string,
    password: string,
    confirmPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    const response = await apiClient.post('/auth/reset-password', {
      token,
      password,
      confirmPassword,
    });
    return response.data;
  },

  getMe: async (): Promise<{ success: boolean; data: { user: User } }> => {
    const response = await apiClient.get('/auth/me');
    return response.data;
  },

  changePassword: async (
    currentPassword: string,
    newPassword: string,
    confirmPassword: string
  ): Promise<{ success: boolean; message: string }> => {
    const response = await apiClient.post('/auth/change-password', {
      currentPassword,
      newPassword,
      confirmPassword,
    });
    return response.data;
  },

  mfa: {
    status: async (): Promise<{ success: boolean; data: MfaStatus }> => {
      const response = await apiClient.get('/auth/mfa/status');
      return response.data;
    },

    setup: async (): Promise<{ success: boolean; data: MfaSetupData }> => {
      const response = await apiClient.post('/auth/mfa/setup');
      return response.data;
    },

    enable: async (code: string): Promise<{ success: boolean; message: string; data: { mfaEnabled: boolean; recoveryCodes: string[] } }> => {
      const response = await apiClient.post('/auth/mfa/enable', { code });
      return response.data;
    },

    disable: async (password: string, code: string): Promise<{ success: boolean; message: string }> => {
      const response = await apiClient.post('/auth/mfa/disable', { password, code });
      return response.data;
    },

    regenerateRecoveryCodes: async (
      password: string,
      code: string
    ): Promise<{ success: boolean; message: string; data: { recoveryCodes: string[] } }> => {
      const response = await apiClient.post('/auth/mfa/recovery-codes', { password, code });
      return response.data;
    },
  },

  sessions: {
    list: async (): Promise<{ success: boolean; data: { sessions: ActiveSession[] } }> => {
      const response = await apiClient.get('/auth/sessions');
      return response.data;
    },

    revoke: async (id: string): Promise<{ success: boolean; message: string; data: { current: boolean } }> => {
      const response = await apiClient.delete(`/auth/sessions/${id}`);
      return response.data;
    },

    revokeOthers: async (): Promise<{ success: boolean; message: string; data: { revoked: number } }> => {
      const response = await apiClient.delete('/auth/sessions/others');
      return response.data;
    },
  },
};
