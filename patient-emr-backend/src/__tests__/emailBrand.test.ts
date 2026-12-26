import { emailBrandName, emailTemplates } from '../utils/email';

describe('clinic branding in outbound email', () => {
  it('prefers displayName, then name, then the platform name', () => {
    expect(emailBrandName({ name: 'Lagoon Clinic', displayName: 'Lagoon Family Clinic' })).toBe('Lagoon Family Clinic');
    expect(emailBrandName({ name: 'Lagoon Clinic', displayName: '   ' })).toBe('Lagoon Clinic');
    expect(emailBrandName(null)).toBe('MediCore EMR');
  });

  it('uses the clinic name in invite emails and escapes it in HTML', () => {
    const template = emailTemplates.staffInvite(
      'Ada',
      'Doctor',
      'https://task-app.online/accept-invite?token=abc',
      72,
      { name: 'Lagoon Clinic', displayName: 'Lagoon & Co <Clinic>' }
    );
    expect(template.subject).toContain('Lagoon & Co <Clinic>');
    expect(template.html).toContain('Lagoon &amp; Co &lt;Clinic&gt;');
    expect(template.html).not.toContain('join Patient EMR');
    expect(template.text).toContain('Lagoon & Co <Clinic>');
  });

  it('falls back to MediCore EMR when the clinic brand is unknown', () => {
    const template = emailTemplates.passwordReset('Ada', 'https://task-app.online/reset-password?token=abc');
    expect(template.subject).toContain('MediCore EMR');
    expect(template.html).toContain('MediCore EMR');
  });

  it('brands welcome, password reset and password changed emails with the clinic name', () => {
    const org = { name: 'Lagoon Clinic', displayName: 'Lagoon Family Clinic' };
    expect(emailTemplates.welcomeNewUser('Ada', 'ada@example.com', 'Temp123!', 'doctor', org).subject).toContain('Lagoon Family Clinic');
    expect(emailTemplates.passwordReset('Ada', 'https://example.com/reset', org).subject).toContain('Lagoon Family Clinic');
    expect(emailTemplates.passwordChanged('Ada', org).subject).toContain('Lagoon Family Clinic');
  });
});
