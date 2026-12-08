/** The Karaoke Coach mark: a microphone over a rising pitch line. Same drawing as build/icon.svg (the app icon). */
export function Logo({ size = 32 }: { size?: number }) {
  return (
    <svg width={size} height={size} viewBox="0 0 256 256" aria-hidden="true" focusable="false">
      <defs>
        <linearGradient id="kc-bg" x1="0" y1="0" x2="1" y2="1">
          <stop offset="0" stopColor="#4c6ef5" />
          <stop offset="1" stopColor="#1b2453" />
        </linearGradient>
        <linearGradient id="kc-mic" x1="0" y1="0" x2="0" y2="1">
          <stop offset="0" stopColor="#ffffff" />
          <stop offset="1" stopColor="#c9d4ff" />
        </linearGradient>
      </defs>
      <rect width="256" height="256" rx="56" fill="url(#kc-bg)" />
      <path d="M28 196 C 70 196, 78 150, 112 146 S 168 104, 228 60" fill="none" stroke="#4ade80" strokeWidth="14" strokeLinecap="round" />
      <circle cx="228" cy="60" r="13" fill="#4ade80" />
      <rect x="96" y="34" width="64" height="112" rx="32" fill="url(#kc-mic)" />
      <path d="M108 70 H148 M108 88 H148 M108 106 H148" stroke="#7a8fd6" strokeWidth="6" strokeLinecap="round" />
      <path d="M76 118 a52 52 0 0 0 104 0" fill="none" stroke="#ffffff" strokeWidth="12" strokeLinecap="round" />
      <path d="M128 170 V204 M98 210 H158" stroke="#ffffff" strokeWidth="12" strokeLinecap="round" />
    </svg>
  );
}
