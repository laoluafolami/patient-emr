import { getClinicBrandName, getClinicLogoUrl } from './clinicBrand';

describe('clinic brand helpers', () => {
  test('prefers the clinic display name, then its legal name, then the platform name', () => {
    expect(getClinicBrandName({ name: 'Lagoon Family Clinic Ltd', displayName: 'Lagoon Family Clinic' })).toBe('Lagoon Family Clinic');
    expect(getClinicBrandName({ name: 'Lagoon Family Clinic Ltd', displayName: '   ' })).toBe('Lagoon Family Clinic Ltd');
    expect(getClinicBrandName({ name: '  ', displayName: null })).toBe('MediCore EMR');
    expect(getClinicBrandName(null)).toBe('MediCore EMR');
  });

  test('uses only https clinic logos and falls back to the bundled logo otherwise', () => {
    expect(getClinicLogoUrl({ logoUrl: 'https://cdn.example.com/clinic.png' })).toBe('https://cdn.example.com/clinic.png');
    expect(getClinicLogoUrl({ logoUrl: 'http://cdn.example.com/clinic.png' })).toBe('/logo.png');
    expect(getClinicLogoUrl({ logoUrl: 'javascript:alert(1)' })).toBe('/logo.png');
    expect(getClinicLogoUrl({ logoUrl: null })).toBe('/logo.png');
    expect(getClinicLogoUrl(undefined)).toBe('/logo.png');
  });
});
