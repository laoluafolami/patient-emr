/** Friendly device name from a User-Agent string, e.g. "Chrome on Windows". */
export const parseUserAgent = (ua?: string | null): { browser: string; os: string; label: string; mobile: boolean } => {
  if (!ua) return { browser: 'Unknown browser', os: 'Unknown device', label: 'Unknown device', mobile: false };

  let browser = '';
  if (/Edg\//.test(ua)) browser = 'Edge';
  else if (/OPR\//.test(ua)) browser = 'Opera';
  else if (/Chrome\//.test(ua) || /CriOS\//.test(ua)) browser = 'Chrome';
  else if (/Firefox\//.test(ua) || /FxiOS\//.test(ua)) browser = 'Firefox';
  else if (/Safari\//.test(ua)) browser = 'Safari';

  let os = '';
  let mobile = false;
  if (/iPhone|iPad|iPod/.test(ua)) {
    os = 'iOS';
    mobile = true;
  } else if (/Android/.test(ua)) {
    os = 'Android';
    mobile = true;
  } else if (/Windows NT/.test(ua)) os = 'Windows';
  else if (/Mac OS X/.test(ua)) os = 'macOS';
  else if (/Linux/.test(ua)) os = 'Linux';

  // Non-browser clients (curl, API clients) send a bare "Product/1.0" user agent.
  if (!browser) {
    const product = ua.trim().split(/[\s/]/)[0];
    browser = product && !/^Mozilla$/i.test(product) ? product : 'Unknown browser';
  }

  const label = os ? `${browser} on ${os}` : browser;
  return { browser, os: os || 'Unknown OS', label, mobile };
};

/** Render IPv4-mapped IPv6 loopback addresses (::ffff:127.0.0.1) the way people read them. */
export const formatIp = (ip?: string | null): string =>
  ip ? ip.replace(/^::ffff:/i, '') : 'Unknown IP';

/** Short relative time such as "just now", "4m ago", "2h ago", "3d ago". */
export const timeAgo = (iso: string | Date): string => {
  const then = typeof iso === 'string' ? new Date(iso).getTime() : iso.getTime();
  const diff = Math.max(0, Date.now() - then);
  const mins = Math.floor(diff / 60000);
  if (mins < 1) return 'just now';
  if (mins < 60) return `${mins}m ago`;
  const hrs = Math.floor(mins / 60);
  if (hrs < 24) return `${hrs}h ago`;
  return `${Math.floor(hrs / 24)}d ago`;
};
