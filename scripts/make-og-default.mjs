// Renders public/og-default.jpg (1200×630): the site-wide share image used when a ride has no cover.
import { writeFileSync } from 'node:fs'
import jpeg from 'jpeg-js'

const W = 1200, H = 630
const buf = Buffer.alloc(W * H * 4)
const mix = (a, b, t) => a.map((v, i) => v + (b[i] - v) * t)
const INK = [7, 8, 13], IND = [124, 108, 255], MID = [91, 140, 255], CYAN = [34, 211, 238]
// a winding road from bottom-left to top-right
const road = (x) => H * 0.78 - (x / W) * H * 0.5 + Math.sin(x / 120) * 40
for (let y = 0; y < H; y++)
  for (let x = 0; x < W; x++) {
    let c = INK
    const gx = (x % 48 === 0 || y % 48 === 0) ? 0.05 : 0
    c = mix(c, [238, 240, 248], gx * (1 - y / H))
    const g1 = Math.exp(-(((x - 260) / 420) ** 2 + ((y - 120) / 260) ** 2))
    const g2 = Math.exp(-(((x - 980) / 380) ** 2 + ((y - 60) / 240) ** 2))
    c = mix(c, IND, g1 * 0.35)
    c = mix(c, CYAN, g2 * 0.22)
    const d = Math.abs(y - road(x))
    if (d < 9) {
      const t = x / W
      const col = t < 0.5 ? mix(IND, MID, t * 2) : mix(MID, CYAN, (t - 0.5) * 2)
      c = mix(c, col, d < 5 ? 1 : (9 - d) / 4)
    } else if (d < 40) c = mix(c, MID, ((40 - d) / 40) ** 2 * 0.25)
    const o = (y * W + x) * 4
    buf[o] = c[0]; buf[o + 1] = c[1]; buf[o + 2] = c[2]; buf[o + 3] = 255
  }
writeFileSync(new URL('../public/og-default.jpg', import.meta.url), jpeg.encode({ data: buf, width: W, height: H }, 88).data)
console.log('public/og-default.jpg')
