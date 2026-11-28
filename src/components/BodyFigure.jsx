import { COLORS } from '../lib/palette';

// Silueta compartida (120 × 262) por el diario y el histórico de lesiones. Se
// dibuja la mitad izquierda y se refleja; las zonas (BODY_ZONES) van encima.

const HALF = [
  // brazo
  'M36 36 C30 38 28 46 28 56 L26 92 C25 104 26 114 28 122 L33 122 C34 112 34 100 35 92 L38 60 Z',
  // pierna
  'M38 118 C37 140 39 160 41 178 C40 192 40 206 42 222 L44 240 L52 240 L54 222 C56 206 56 192 55 180 C57 160 59 140 59 122 Z',
];
const TORSO = 'M48 30 L72 30 C80 32 86 34 87 42 L84 70 C82 84 80 94 80 104 C83 110 84 116 83 124 L37 124 C36 116 37 110 40 104 C40 94 38 84 36 70 L33 42 C34 34 40 32 48 30 Z';

export default function BodyFigure({ view, children, className = 'w-full max-w-[150px]' }) {
  const half = (
    <>
      {HALF.map((d) => <path key={d} d={d} />)}
      <ellipse cx="47" cy="247" rx="8" ry="5" />
    </>
  );
  return (
    <svg viewBox="0 0 120 262" className={className} role="group" aria-label={view === 'front' ? 'Vista frontal' : 'Vista trasera'}>
      <g fill={COLORS.hairlineSoft} stroke={COLORS.hairlineStrong} strokeWidth="1" strokeLinejoin="round">
        <circle cx="60" cy="15" r="10" />
        <rect x="55" y="23" width="10" height="9" rx="3" />
        {half}
        <g transform="matrix(-1 0 0 1 120 0)">{half}</g>
        <path d={TORSO} />
        {view === 'back' && <path d="M60 34 L60 104" fill="none" strokeDasharray="2 3" />}
      </g>
      <text x="60" y="258" textAnchor="middle" fontSize="7" fill={COLORS.hairlineStrong}>{view === 'front' ? 'Frente' : 'Espalda'}</text>
      {children}
    </svg>
  );
}
