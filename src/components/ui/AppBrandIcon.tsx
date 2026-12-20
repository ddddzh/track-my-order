import { useId } from 'react';

interface AppBrandIconProps {
  className?: string;
}

/**
 * Track My Order brand icon (warm peach chubby receipt with order status checks).
 * Uses `useId()` to scope SVG `<defs>` IDs safely across multiple simultaneous instances.
 */
export function AppBrandIcon({ className = 'h-full w-full' }: AppBrandIconProps) {
  const uid = useId().replace(/:/g, '');
  const bgId = `tmo-bg-${uid}`;
  const glowId = `tmo-glow-${uid}`;
  const shadowId = `tmo-sh-${uid}`;

  return (
    <svg
      xmlns="http://www.w3.org/2000/svg"
      viewBox="0 0 512 512"
      fill="none"
      aria-hidden="true"
      className={className}
    >
      <defs>
        <linearGradient id={bgId} x1="56" y1="24" x2="456" y2="488" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFC59C" />
          <stop offset="52%" stopColor="#FF9678" />
          <stop offset="100%" stopColor="#FF7066" />
        </linearGradient>
        <radialGradient id={glowId} cx="150" cy="100" r="320" gradientUnits="userSpaceOnUse">
          <stop offset="0%" stopColor="#FFF3E2" stopOpacity="0.7" />
          <stop offset="100%" stopColor="#FF9678" stopOpacity="0" />
        </radialGradient>
        <filter
          id={shadowId}
          x="76"
          y="72"
          width="360"
          height="398"
          filterUnits="userSpaceOnUse"
          colorInterpolationFilters="sRGB"
        >
          <feDropShadow
            dx="0"
            dy="16"
            stdDeviation="14"
            floodColor="#A8382B"
            floodOpacity="0.28"
          />
        </filter>
      </defs>

      <rect width="512" height="512" fill={`url(#${bgId})`} />
      <rect width="512" height="512" fill={`url(#${glowId})`} />

      <path
        d="M408 134 L414 118 L420 134 L436 140 L420 146 L414 162 L408 146 L392 140 Z"
        fill="#FFF8D9"
      />
      <circle cx="96" cy="364" r="12" fill="#FFF2E2" fillOpacity="0.85" />

      <g transform="translate(0, 6) rotate(-4 256 260)" filter={`url(#${shadowId})`}>
        <path
          d="M162 114 H350 C374 114 392 132 392 156 V368 A34 22 0 0 1 324 368 A34 22 0 0 1 256 368 A34 22 0 0 1 188 368 A34 22 0 0 1 120 368 V156 C120 132 138 114 162 114 Z"
          fill="#FFFDF7"
          stroke="#5E3321"
          strokeWidth="15"
          strokeLinejoin="round"
        />

        <rect
          x="200"
          y="88"
          width="112"
          height="48"
          rx="24"
          fill="#FFCA4B"
          stroke="#5E3321"
          strokeWidth="14"
        />
        <path d="M222 102 H240" stroke="#FFF4C2" strokeWidth="6" strokeLinecap="round" />
        <circle cx="256" cy="112" r="9" fill="#FFFDF7" />

        <circle cx="176" cy="192" r="24" fill="#4CD489" stroke="#5E3321" strokeWidth="10" />
        <path
          d="M166 192.5 L173 199.5 L187 184.5"
          stroke="#FFFFFF"
          strokeWidth="7.5"
          strokeLinecap="round"
          strokeLinejoin="round"
        />
        <rect x="220" y="179" width="128" height="26" rx="13" fill="#5E3321" />

        <circle cx="176" cy="258" r="24" fill="#FFAD42" stroke="#5E3321" strokeWidth="10" />
        <circle cx="176" cy="258" r="8" fill="#FFFDF7" />
        <rect x="220" y="245" width="98" height="26" rx="13" fill="#FF8C61" />

        <ellipse cx="204" cy="332" rx="17" ry="10" fill="#FF8DA1" fillOpacity="0.65" />
        <ellipse cx="308" cy="332" rx="17" ry="10" fill="#FF8DA1" fillOpacity="0.65" />
        <circle cx="222" cy="318" r="10.5" fill="#5E3321" />
        <circle cx="218.5" cy="314.5" r="3.5" fill="#FFFFFF" />
        <circle cx="290" cy="318" r="10.5" fill="#5E3321" />
        <circle cx="286.5" cy="314.5" r="3.5" fill="#FFFFFF" />
        <path
          d="M244 326 C249 337 263 337 268 326"
          stroke="#5E3321"
          strokeWidth="9"
          strokeLinecap="round"
        />
      </g>
    </svg>
  );
}
