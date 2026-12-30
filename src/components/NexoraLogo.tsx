interface NexoraLogoProps {
  size?: number;
  className?: string;
}

export function NexoraLogo({ size = 32, className = '' }: NexoraLogoProps) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 40 40"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={className}
      aria-hidden="true"
    >
      <defs>
        <linearGradient id="nxHexStroke" x1="4" y1="2" x2="36" y2="38" gradientUnits="userSpaceOnUse">
          <stop stopColor="#fb7185" />
          <stop offset="0.52" stopColor="#e11d48" />
          <stop offset="1" stopColor="#881337" />
        </linearGradient>
        <linearGradient id="nxFill" x1="8" y1="4" x2="32" y2="36" gradientUnits="userSpaceOnUse">
          <stop stopColor="#1c1015" />
          <stop offset="1" stopColor="#09090d" />
        </linearGradient>
      </defs>
      <path
        d="M20 2.5L35 11.2V28.8L20 37.5L5 28.8V11.2L20 2.5Z"
        fill="url(#nxFill)"
        stroke="url(#nxHexStroke)"
        strokeWidth="1.75"
      />
      <path
        d="M13 27V13L27 27V13"
        stroke="#f43f5e"
        strokeWidth="3.2"
        strokeLinecap="round"
        strokeLinejoin="round"
      />
    </svg>
  );
}
