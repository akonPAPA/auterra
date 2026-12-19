// Crisp vector reproduction of the official AUTERRA group wordmark & 3-wing crimson E emblem.
import Link from 'next/link';

type BrandLogoProps = {
  tone?: 'dark' | 'light';
  compact?: boolean;
  asLink?: boolean;
};

/** Render the official AUTERRA group brand mark with razor-sharp SVG geometry on dark or light surfaces. */
export function BrandLogo({ tone = 'dark', compact = false, asLink = true }: BrandLogoProps) {
  const ink = tone === 'dark' ? '#FFFFFF' : '#11151C';
  const subInk = tone === 'dark' ? '#CBD5E1' : '#4B5563';
  const svg = (
    <svg
      viewBox="0 0 288 58"
      fill="none"
      xmlns="http://www.w3.org/2000/svg"
      className={compact ? 'brand-logo-svg brand-logo-svg-sm' : 'brand-logo-svg'}
      role="img"
      aria-label="AUTERRA group"
    >
      {/* AUT — wide geometric automotive letterforms */}
      <text
        x="2"
        y="37"
        fill={ink}
        fontFamily="var(--font-inter), 'Segoe UI', Arial, sans-serif"
        fontWeight="800"
        fontSize="33"
        letterSpacing="1.8"
      >
        AUT
      </text>

      {/* Iconic 3-wing AUTERRA stylized E emblem */}
      <g transform="translate(88, 3)">
        {/* Top swept wing */}
        <path
          d="M2 24.5C15 19.5 28 11.2 38 1.5H54.5C43.5 13 30.5 21.8 12.5 26L2 24.5Z"
          fill={ink}
        />
        {/* Middle crimson arrow blade */}
        <path
          d="M3.5 26.8C17.5 23.6 31 20.8 43.8 19.8L53.5 26.5L43 33.2C30.2 32.3 16.8 30 3.5 26.8Z"
          fill="#E11D25"
        />
        {/* Bottom swept wing */}
        <path
          d="M3 29.2L14 28.4C31 32.6 42.5 39.8 52.5 49.5H36.5C27 40.8 15 34.2 3 29.2Z"
          fill={ink}
        />
      </g>

      {/* RRA */}
      <text
        x="151"
        y="37"
        fill={ink}
        fontFamily="var(--font-inter), 'Segoe UI', Arial, sans-serif"
        fontWeight="800"
        fontSize="33"
        letterSpacing="1.8"
      >
        RRA
      </text>

      {/* group subtitle aligned cleanly below RRA */}
      <text
        x="189"
        y="53"
        fill={subInk}
        fontFamily="var(--font-inter), 'Segoe UI', Arial, sans-serif"
        fontWeight="700"
        fontSize="14.5"
        letterSpacing="1.9"
      >
        group
      </text>
    </svg>
  );

  if (!asLink) return <span className="brand-logo">{svg}</span>;
  return (
    <Link className="brand-logo" href="/" aria-label="AUTERRA group — каталог автозапчастей">
      {svg}
    </Link>
  );
}
