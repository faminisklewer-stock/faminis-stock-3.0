// Original flat illustration: the market shophouses, a garment rack, and stock boxes.

function Garment({ x, color, sleeve = true, length = 46 }: { x: number; color: string; sleeve?: boolean; length?: number }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <path d="M0 0 q0 -7 6 -8" fill="none" stroke="#5E2D00" strokeWidth="1.6" strokeLinecap="round" />
      <path d={sleeve ? `M-13 8 L-5 2 L5 2 L13 8 L19 22 L12 25 L9 18 L9 ${length} L-9 ${length} L-9 18 L-12 25 L-19 22 Z` : `M-9 2 L9 2 L13 ${length} L-13 ${length} Z`} fill={color} />
      <path d={`M-5 2 Q0 8 5 2`} fill="none" stroke="#fff" strokeOpacity=".6" strokeWidth="1.4" />
    </g>
  )
}

function Box({ x, y, w, h, tone }: { x: number; y: number; w: number; h: number; tone: string }) {
  return (
    <g>
      <rect x={x} y={y} width={w} height={h} rx="3" fill={tone} />
      <rect x={x + w / 2 - 4} y={y} width="8" height={h} fill="#fff" fillOpacity=".35" />
      <rect x={x} y={y} width={w} height="5" rx="2" fill="#000" fillOpacity=".06" />
    </g>
  )
}

function Shophouse({ x, roof, door }: { x: number; roof: string; door: string }) {
  return (
    <g transform={`translate(${x} 0)`}>
      <rect x="0" y="54" width="150" height="150" fill="#fff" />
      <path d="M-6 58 L75 22 L156 58 Z" fill={roof} />
      <rect x="18" y="70" width="34" height="30" rx="3" fill="#F1E2B8" />
      <rect x="58" y="70" width="34" height="30" rx="3" fill="#F1E2B8" />
      <rect x="98" y="70" width="34" height="30" rx="3" fill="#F1E2B8" />
      <rect x="12" y="110" width="126" height="14" rx="3" fill="#F8EFD6" />
      <path d="M4 128 h142 l-8 18 h-126 Z" fill={roof} />
      <path d="M22 128 l-4 18 M44 128 l-2 18 M66 128 v18 M88 128 v18 M110 128 l2 18 M130 128 l4 18" stroke="#fff" strokeOpacity=".45" strokeWidth="6" />
      <rect x="16" y="150" width="118" height="54" fill={door} />
      <path d="M16 160 h118 M16 170 h118 M16 180 h118 M16 190 h118" stroke="#fff" strokeOpacity=".35" strokeWidth="2" />
    </g>
  )
}

export function ShopfrontIllustration({ className = '' }: { className?: string }) {
  return (
    <svg className={className} viewBox="0 0 640 220" preserveAspectRatio="xMaxYMax meet" aria-hidden="true" focusable="false">
      <circle cx="560" cy="40" r="26" fill="#fff" fillOpacity=".7" />
      <path d="M20 212 Q90 156 180 166 T360 158 T540 150 T640 156 V220 H0 Z" fill="#E3D0A0" />
      <Shophouse x={150} roof="#A5631F" door="#E0B94F" />
      <Shophouse x={304} roof="#793C05" door="#D3A52C" />
      <Shophouse x={458} roof="#A5631F" door="#E0B94F" />
      <rect x="20" y="204" width="620" height="16" rx="8" fill="#D3BC86" />
      <g transform="translate(206 150)">
        <path d="M-40 0 H60 M-36 0 V58 M56 0 V58 M-46 58 h16 M50 58 h16" stroke="#5E2D00" strokeWidth="3" strokeLinecap="round" fill="none" />
        <g transform="translate(0 6)">
          <Garment x={-20} color="#793C05" />
          <Garment x={8} color="#D9A514" sleeve={false} length={44} />
          <Garment x={36} color="#C98A3C" />
        </g>
      </g>
      <g>
        <Box x={372} y={176} w={44} h={30} tone="#C98A3C" />
        <Box x={420} y={180} w={36} h={26} tone="#A5631F" />
        <Box x={384} y={150} w={34} h={26} tone="#E0B94F" />
      </g>
      <g transform="translate(600 168)">
        <rect x="-6" y="22" width="12" height="16" rx="2" fill="#5E2D00" />
        <circle cx="0" cy="10" r="16" fill="#4F7F45" />
        <circle cx="-8" cy="2" r="9" fill="#6E9A5C" />
      </g>
    </svg>
  )
}
