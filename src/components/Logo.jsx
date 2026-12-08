import { useId } from 'react';
import { LOGO_VIEWBOX, LOGO_BODY, LOGO_FILLS, LOGO_STROKE, LOGO_CLIP_Y, LOGO_HEAD, LOGO_SPEED } from '../lib/logoMark';

// Logo vectorial: la figura toma el color del texto (se adapta al tema) y las
// líneas de velocidad, el color de la app. Tono más claro en oscuro para que
// mantengan el contraste.
// `tone="light"` fija la versión clara (fondos siempre oscuros, como la landing).
const Logo = ({ className = 'w-10 h-10', style = {}, tone = 'auto' }) => {
  const clip = useId();
  return (
    <svg
      viewBox={LOGO_VIEWBOX}
      role="img"
      aria-label="RunAnalyzer"
      className={`${tone === 'light' ? 'text-[#f7f8f8]' : 'text-[#1b1c1f] dark:text-[#f7f8f8]'} ${className}`}
      style={style}
    >
      <defs>
        <clipPath id={clip}>
          <rect x="0" y="0" width="512" height={LOGO_CLIP_Y} />
        </clipPath>
      </defs>
      <g clipPath={`url(#${clip})`} fill="none" stroke="currentColor" strokeWidth={LOGO_STROKE} strokeLinejoin="round">
        {LOGO_BODY.map((d) => <path key={d} d={d} />)}
      </g>
      {LOGO_FILLS.map((d) => <path key={d} d={d} fill="currentColor" />)}
      <circle cx={LOGO_HEAD.cx} cy={LOGO_HEAD.cy} r={LOGO_HEAD.r} fill="currentColor" />
      <g className={tone === 'light' ? 'fill-brand-300' : 'fill-brand-600 dark:fill-brand-300'}>
        {LOGO_SPEED.map((d) => <path key={d} d={d} />)}
      </g>
    </svg>
  );
};

export default Logo;
