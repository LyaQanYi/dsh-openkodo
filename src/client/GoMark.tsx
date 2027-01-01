import type { ReactElement } from 'react'

export const GO_ROW_GEOMETRY = {
  viewBox: 24,
  strokeWidth: 2.47,
  path: 'M4.22 4.47V20.27M13.07 4.47L4.22 12.81M4.22 12.81L14.06 20.27',
  dot: { cx: 18.53, cy: 4.97, r: 2.47 },
} as const

export function GoRowIcon(owner: { size?: number; active?: boolean; className?: string }): ReactElement {
  const size = owner.size ?? 16
  const glyph = GO_ROW_GEOMETRY
  return (
    <svg
      viewBox={'0 0 ' + glyph.viewBox + ' ' + glyph.viewBox}
      width={size}
      height={size}
      className={owner.className}
      fill="none"
      aria-hidden="true"
      style={{ display: 'block' }}
    >
      <path
        d={glyph.path}
        stroke="currentColor"
        strokeWidth={glyph.strokeWidth}
        strokeLinecap="round"
        strokeLinejoin="round"
      />
      <circle cx={glyph.dot.cx} cy={glyph.dot.cy} r={glyph.dot.r} fill="currentColor" />
    </svg>
  )
}
