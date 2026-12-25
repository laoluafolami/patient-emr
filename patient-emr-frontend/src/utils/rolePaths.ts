export type AppRole =
  | 'PATIENT'
  | 'NURSE'
  | 'DOCTOR'
  | 'ADMIN'
  | 'FRONT_DESK'
  | 'LAB_TECHNICIAN'
  | 'ACCOUNTS'
  | 'PHARMACIST'
  | 'PLATFORM_OWNER'
  | 'PLATFORM_SUPPORT';

/** URL prefix for each role's portal — must match the routes declared in App.tsx. */
const ROLE_BASE: Record<AppRole, string> = {
  PATIENT: '/patient',
  NURSE: '/nurse',
  DOCTOR: '/doctor',
  ADMIN: '/admin',
  FRONT_DESK: '/frontdesk',
  LAB_TECHNICIAN: '/lab',
  ACCOUNTS: '/accounts',
  PHARMACIST: '/pharmacy',
  PLATFORM_OWNER: '/platform',
  PLATFORM_SUPPORT: '/platform',
};

const ROLE_HOME: Record<AppRole, string> = {
  PATIENT: '/patient/dashboard',
  NURSE: '/nurse/dashboard',
  DOCTOR: '/doctor/dashboard',
  ADMIN: '/admin/dashboard',
  FRONT_DESK: '/frontdesk/queue',
  LAB_TECHNICIAN: '/lab/bench',
  ACCOUNTS: '/accounts/billing',
  PHARMACIST: '/pharmacy/queue',
  PLATFORM_OWNER: '/platform',
  PLATFORM_SUPPORT: '/platform',
};

export const roleBasePath = (role: string): string => ROLE_BASE[role as AppRole] ?? '/';

export const rolePath = (role: string, page: string): string => `${roleBasePath(role)}/${page}`;

export const roleHomePath = (role: string): string => ROLE_HOME[role as AppRole] ?? '/login';

/** Only patients and doctors have an in-portal messages page. */
export const roleHasMessages = (role: string): boolean => role === 'PATIENT' || role === 'DOCTOR';
