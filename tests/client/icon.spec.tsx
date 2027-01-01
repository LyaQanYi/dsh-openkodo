import { readFileSync } from 'node:fs'
import { resolve } from 'node:path'
import { inflateSync } from 'node:zlib'
import { cleanup, render } from '@testing-library/react'
import { afterEach, describe, expect, it } from 'vitest'
import { GoRowIcon } from '../../src/client/GoMark.tsx'

afterEach(() => { cleanup() })

const OPENKODO_ROW_PATH = 'M4.22 4.47V20.27M13.07 4.47L4.22 12.81M4.22 12.81L14.06 20.27'

function decodeRgbaPng(bytes: Buffer): { width: number; height: number; pixels: Buffer } {
  let offset = 8
  let width = 0
  let height = 0
  let colorType = 0
  let bitDepth = 0
  const data: Buffer[] = []
  while (offset + 8 <= bytes.length) {
    const length = bytes.readUInt32BE(offset)
    const type = bytes.toString('ascii', offset + 4, offset + 8)
    if (type === 'IHDR') {
      width = bytes.readUInt32BE(offset + 8)
      height = bytes.readUInt32BE(offset + 12)
      bitDepth = bytes[offset + 16]!
      colorType = bytes[offset + 17]!
      if (bytes[offset + 20] !== 0) throw new Error('unsupported PNG interlace method')
    } else if (type === 'IDAT') {
      data.push(bytes.subarray(offset + 8, offset + 8 + length))
    } else if (type === 'IEND') break
    offset += 12 + length
  }
  if (bitDepth !== 8) throw new Error(`unsupported PNG bit depth ${bitDepth}`)
  if (colorType !== 6) throw new Error(`unsupported PNG colour type ${colorType}`)
  const channels = 4
  const stride = width * channels
  const raw = inflateSync(Buffer.concat(data))
  if (raw.length !== height * (stride + 1)) throw new Error('unexpected PNG scanline data length')
  const pixels = Buffer.alloc(height * stride)
  let cursor = 0
  for (let y = 0; y < height; y += 1) {
    const filter = raw[cursor]!
    if (filter > 4) throw new Error(`unsupported PNG filter ${filter}`)
    cursor += 1
    const source = raw.subarray(cursor, cursor + stride)
    cursor += stride
    const row = pixels.subarray(y * stride, (y + 1) * stride)
    const previous = y === 0 ? Buffer.alloc(stride) : pixels.subarray((y - 1) * stride, y * stride)
    for (let x = 0; x < stride; x += 1) {
      const left = x >= channels ? row[x - channels]! : 0
      const above = previous[x]!
      const upperLeft = x >= channels ? previous[x - channels]! : 0
      const value = source[x]!
      if (filter === 0) row[x] = value
      else if (filter === 1) row[x] = (value + left) & 0xff
      else if (filter === 2) row[x] = (value + above) & 0xff
      else if (filter === 3) row[x] = (value + ((left + above) >> 1)) & 0xff
      else {
        const estimate = left + above - upperLeft
        const toLeft = Math.abs(estimate - left)
        const toAbove = Math.abs(estimate - above)
        const toUpperLeft = Math.abs(estimate - upperLeft)
        const predictor = toLeft <= toAbove && toLeft <= toUpperLeft ? left : toAbove <= toUpperLeft ? above : upperLeft
        row[x] = (value + predictor) & 0xff
      }
    }
  }
  return { width, height, pixels }
}

describe('sidebar row mark', () => {
  it('renders the OpenKodo K mark in a 24-unit box', () => {
    const { container } = render(<GoRowIcon size={16} />)
    const svg = container.querySelector('svg') as SVGElement
    expect(svg).not.toBeNull()
    expect(svg.getAttribute('viewBox')).toBe('0 0 24 24')
    expect(svg.getAttribute('width')).toBe('16')
    expect(svg.getAttribute('height')).toBe('16')
    expect(svg.getAttribute('fill')).toBe('none')
    expect(svg.getAttribute('aria-hidden')).toBe('true')
    expect(svg.style.display).toBe('block')

    const path = container.querySelector('path') as SVGPathElement
    expect(path.getAttribute('d')).toBe(OPENKODO_ROW_PATH)
    expect(path.getAttribute('stroke')).toBe('currentColor')
    expect(path.getAttribute('stroke-width')).toBe('2.47')
    expect(path.getAttribute('stroke-linecap')).toBe('round')
    expect(path.getAttribute('stroke-linejoin')).toBe('round')

    const circles = [...container.querySelectorAll('circle')]
    expect(circles).toHaveLength(1)
    const dot = circles[0] as SVGElement
    expect(dot.getAttribute('cx')).toBe('18.53')
    expect(dot.getAttribute('cy')).toBe('4.97')
    expect(dot.getAttribute('r')).toBe('2.47')
    expect(dot.getAttribute('fill')).toBe('currentColor')
    expect(dot.getAttribute('stroke')).toBeNull()
  })

  it('honours the expanded, collapsed and default host sizes', () => {
    const renderAt = (size?: number) => {
      const { container, unmount } = render(size === undefined ? <GoRowIcon /> : <GoRowIcon size={size} />)
      const svg = container.querySelector('svg') as SVGElement
      const size_ = [svg.getAttribute('width'), svg.getAttribute('height')]
      unmount()
      return size_
    }
    expect(renderAt()).toEqual(['16', '16'])
    expect(renderAt(16)).toEqual(['16', '16'])
    expect(renderAt(18)).toEqual(['18', '18'])
    expect(renderAt(24)).toEqual(['24', '24'])
  })

  it('inherits the host colour and never bakes one in', () => {
    const { container } = render(<GoRowIcon size={18} />)
    expect(container.innerHTML).not.toMatch(/#[0-9a-fA-F]{3,8}\b|rgb\(|hsl\(/)
    expect(container.innerHTML).toContain('currentColor')
  })

  it('keeps the same geometry when the host marks the row active', () => {
    const idle = render(<GoRowIcon size={16} />)
    const idleHtml = idle.container.innerHTML
    idle.unmount()
    const active = render(<GoRowIcon size={16} active />)
    expect(active.container.innerHTML).toBe(idleHtml)
  })
})

describe('package icon', () => {
  const png = readFileSync(resolve('assets/icon.png'))
  const source = readFileSync(resolve('assets/icon.svg'), 'utf8')
  const root = new DOMParser().parseFromString(source, 'image/svg+xml').documentElement
  const attrs = (element: Element | null) =>
    Object.fromEntries([...(element?.attributes ?? [])].map(({ name, value }) => [name, value]))
  const tile = root.querySelector('rect')
  const mark = root.querySelector('path')
  const dot = root.querySelector('circle')

  it('is the manifest icon, ships in the package and stays under the Host size cap', () => {
    const pkg = JSON.parse(readFileSync(resolve('package.json'), 'utf8'))
    expect(pkg.icon).toBe('assets/icon.png')
    expect(pkg.files).toContain('assets/icon.png')
    expect(pkg.files).toContain('assets/icon.svg')
    expect(png.subarray(0, 8).toString('hex')).toBe('89504e470d0a1a0a')
    expect(Buffer.byteLength(png)).toBeLessThanOrEqual(256 * 1024)
  })

  it('keeps the OpenKodo palette on a transparent canvas for both icon surfaces', () => {
    const decoded = decodeRgbaPng(png)
    expect(decoded.width).toBe(512)
    expect(decoded.height).toBe(512)
    const pixel = (x: number, y: number): number[] => {
      const index = (y * decoded.width + x) * 4
      return [
        decoded.pixels[index]!,
        decoded.pixels[index + 1]!,
        decoded.pixels[index + 2]!,
        decoded.pixels[index + 3]!,
      ]
    }
    expect(pixel(0, 0)[3]).toBe(0)
    expect(pixel(decoded.width - 1, 0)[3]).toBe(0)
    expect(pixel(0, decoded.height - 1)[3]).toBe(0)
    expect(pixel(decoded.width - 1, decoded.height - 1)[3]).toBe(0)
    expect(pixel(256, 256)).toEqual([8, 9, 10, 255])
    expect(pixel(144, 200)).toEqual([244, 241, 234, 255])
    expect(pixel(376, 136)).toEqual([255, 106, 61, 255])
    expect(pixel(220, 196)).toEqual([244, 241, 234, 255])
    let opaque = 0
    let tilePixels = 0
    let creamPixels = 0
    let orangePixels = 0
    for (let index = 0; index < decoded.pixels.length; index += 4) {
      const red = decoded.pixels[index]!
      const green = decoded.pixels[index + 1]!
      const blue = decoded.pixels[index + 2]!
      if (decoded.pixels[index + 3]! <= 16) continue
      opaque += 1
      if (Math.abs(red - 8) <= 6 && Math.abs(green - 9) <= 6 && Math.abs(blue - 10) <= 6) tilePixels += 1
      if (Math.abs(red - 244) <= 8 && Math.abs(green - 241) <= 8 && Math.abs(blue - 234) <= 8) creamPixels += 1
      if (Math.abs(red - 255) <= 8 && Math.abs(green - 106) <= 8 && Math.abs(blue - 61) <= 8) orangePixels += 1
    }
    expect(opaque).toBeGreaterThan(0)
    expect(tilePixels / opaque).toBeGreaterThan(0.8)
    expect(creamPixels / opaque).toBeGreaterThan(0.07)
    expect(orangePixels / opaque).toBeGreaterThan(0.01)
  })

  it('draws the rounded-square tile, cream K and orange dot on the 1024-unit canvas', () => {
    expect(root.getAttribute('viewBox')).toBe('0 0 1024 1024')
    expect(attrs(tile)).toMatchObject({ width: '1024', height: '1024', rx: '254', fill: '#08090A' })
    expect(attrs(mark)).toMatchObject({
      d: 'M288 256V768M575 256L288 526.5M288 526.5L607 768',
      fill: 'none', stroke: '#F4F1EA', 'stroke-width': '80',
      'stroke-linecap': 'round', 'stroke-linejoin': 'round',
    })
    expect(attrs(dot)).toMatchObject({ cx: '752', cy: '272', r: '80', fill: '#FF6A3D' })
  })

  it('renders as a standalone image: no inherited colour, script, style or external reference', () => {
    expect(source).not.toMatch(/currentColor|<script\b|<style\b|<foreignObject\b|\bhref\s*=|@import|url\(\s*['"]?https?:/i)
    expect(root.querySelector('parsererror')).toBeNull()
  })
})
