// Preview configuration. Future production integration will read the same fields.
window.RELAY_COUNTDOWNS = {
  enabled: true,
  timezone: 'Asia/Dubai',
  intervalMs: 450000,
  displayMs: 12000,
  enabledFrom: '2026-12-29T00:00:00+04:00',
  events: [
    {
      id: 'new-year',
      target: '2027-01-01T00:00:00+04:00',
      background: 'backgrounds/new-year-v2.jpg',
      clouds: 'overlays/new-year-clouds.webp',
      volume: 'overlays/new-year-full-frame-v3.webp',
      heading: 'Countdown to New Year 2027',
      arabic: 'العد التنازلي للعام الجديد',
      date: 'Friday, 1 January 2027 · 00:00 UAE',
      dateArabic: 'الجمعة، ١ يناير ٢٠٢٧',
      confirmed: true
    },
    {
      id: 'ramadan',
      audio: 'audio/ramadan-oud-20s-v2.m4a',
      audioIntervalMs: 3600000,
      durationMs: 20000,
      target: '2027-02-08T00:00:00+04:00',
      background: 'backgrounds/ramadan-darker-v4.jpg',
      clouds: 'overlays/ramadan-clouds.webp',
      volume: 'overlays/ramadan-natural-v3.webp',
      heading: 'Countdown to Ramadan',
      arabic: 'العد التنازلي لشهر رمضان',
      date: 'Expected Monday, 8th February 2027',
      dateArabic: 'الموعد المتوقع: الاثنين، ٨ فبراير ٢٠٢٧',
      confirmed: false,
      // Civil date boundary, not a claim about sunset or Fajr.
      targetConvention: 'midnight-on-first-fasting-date'
    }
  ]
};
