export interface ClinicBrandSource {
  name?: string | null;
  displayName?: string | null;
  logoUrl?: string | null;
}

export const DEFAULT_PLATFORM_NAME = 'MediCore EMR';

/** White-label name shown inside a clinic workspace: displayName wins, then legal name, then platform name. */
export const getClinicBrandName = (
  organisation?: ClinicBrandSource | null,
  fallback = DEFAULT_PLATFORM_NAME,
): string => {
  const displayName = organisation?.displayName?.trim();
  if (displayName) return displayName;
  const name = organisation?.name?.trim();
  return name || fallback;
};

/** Custom clinic logos must be https; anything missing or invalid falls back to the bundled platform logo. */
export const getClinicLogoUrl = (
  organisation?: Pick<ClinicBrandSource, 'logoUrl'> | null,
  fallback = '/logo.png',
): string => {
  const logoUrl = organisation?.logoUrl?.trim();
  return logoUrl && /^https:\/\//i.test(logoUrl) ? logoUrl : fallback;
};
