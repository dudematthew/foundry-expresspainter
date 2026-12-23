"""Generates the seamless terrain textures in public/materials.
Everything is periodic (FFT-shaped noise, wrapped Voronoi), so tiles never show a seam.
Run: python scripts/make-materials.py   (needs numpy, scipy, pillow)
"""
from pathlib import Path
import numpy as np
from PIL import Image
from scipy.ndimage import gaussian_filter
from scipy.spatial import cKDTree

N = 512
OUT = Path(__file__).resolve().parent.parent / "public" / "materials"
OUT.mkdir(parents=True, exist_ok=True)
fx, fy = np.meshgrid(np.fft.fftfreq(N) * N, np.fft.fftfreq(N) * N)
YY, XX = np.mgrid[0:N, 0:N].astype(float)


def norm(a, lo=1, hi=99):
    a0, a1 = np.percentile(a, [lo, hi])
    return np.clip((a - a0) / (a1 - a0), 0, 1)


def noise(seed, beta=2.0, lo=1.0, hi=200.0, sx=1.0, sy=1.0):
    """Periodic 1/f^beta noise, band-limited to [lo, hi] cycles per tile, optionally stretched."""
    r = np.hypot(fx * sx, fy * sy)
    amp = np.where((r >= lo) & (r <= hi), 1 / np.maximum(r, 1e-6) ** (beta / 2), 0)
    spec = np.fft.fft2(np.random.default_rng(seed).normal(size=(N, N))) * amp
    return norm(np.real(np.fft.ifft2(spec)))


def ramp(t, *stops):
    pos = np.array([s[0] for s in stops])
    col = np.array([[int(s[1][i:i + 2], 16) for i in (1, 3, 5)] for s in stops], float)
    return np.stack([np.interp(t, pos, col[:, c]) for c in range(3)], -1)


def voronoi(pts, warp=0.0, seed=0):
    x, y = XX, YY
    if warp:
        x = x + (noise(seed, 2.4, 2, 40) - .5) * warp
        y = y + (noise(seed + 1, 2.4, 2, 40) - .5) * warp
    tiled = np.concatenate([pts + [dx * N, dy * N] for dx in (-1, 0, 1) for dy in (-1, 0, 1)])
    d, i = cKDTree(tiled).query(np.stack([x.ravel(), y.ravel()], -1), k=2)
    return d[:, 0].reshape(N, N), d[:, 1].reshape(N, N), (i[:, 0] % len(pts)).reshape(N, N)


def jitter_grid(n, amount, seed):
    rng = np.random.default_rng(seed)
    c = (np.arange(n) + .5) * N / n
    gx, gy = np.meshgrid(c, c)
    gx = gx + (np.arange(n)[:, None] % 2) * N / n / 2
    return np.stack([gx.ravel(), gy.ravel()], -1) + rng.uniform(-amount, amount, (n * n, 2)) * N / n


def light(h, strength):
    """Soft top-left light on a height map."""
    gx = (np.roll(h, -1, 1) - np.roll(h, 1, 1)) / 2
    gy = (np.roll(h, -1, 0) - np.roll(h, 1, 0)) / 2
    return 1 - strength * (gx + gy)


def save(name, rgb):
    Image.fromarray(np.clip(rgb, 0, 255).astype(np.uint8)).save(OUT / f"{name}.webp", quality=86, method=6)


def shade(rgb, m):
    return rgb * m[..., None]


# --- grass: clumps + short blades in several directions
blades = np.max([noise(20 + k, 1.2, 14, 120, *s) for k, s in enumerate([(1, .28), (.9, .4), (.4, .9)])], 0)
g = .5 * noise(1, 2.6, 1, 24) + .5 * norm(blades)
save("grass", shade(ramp(g, (0, "#34501f"), (.45, "#4f7330"), (.8, "#6b8f3f"), (1, "#8fae55")), light(gaussian_filter(blades, .7, mode="wrap"), 1.1)))

# --- dirt: loam with pebbles
d = noise(2, 2.2, 1, 160)
p1, p2, pid = voronoi(np.random.default_rng(5).uniform(0, N, (260, 2)), 8, 60)
size = np.random.default_rng(6).uniform(-2, 5.5, 260)[pid]
peb = np.clip((size - p1) / 1.5, 0, 1)
rgb = shade(ramp(d, (0, "#4b3521"), (.5, "#6d5033"), (1, "#8d6d49")), light(gaussian_filter(d, 1, mode="wrap"), 3.2))
save("dirt", rgb * (1 - peb[..., None]) + shade(ramp(d, (0, "#7d6b55"), (1, "#a8977d")), light(gaussian_filter(peb, 1, mode="wrap"), 1.4)) * peb[..., None])

# --- sand: wind ripples
w = noise(3, 2.8, 1, 8)
rip = .5 + .5 * np.sin(2 * np.pi * (YY * 14 / N + 1.5 * (w - .5) + .7 * (noise(33, 2.8, 1, 6) - .5)))
s = .55 * w + .2 * rip + .25 * noise(4, .6, 30, 250)
save("sand", shade(ramp(norm(s), (0, "#b8985f"), (.5, "#cfb27a"), (1, "#e6cf9e")), light(gaussian_filter(rip, 1.5, mode="wrap"), .8)))

# --- cobblestone
pts = jitter_grid(10, .22, 7)
a, b, cid = voronoi(pts, 10, 70)
h = np.clip((b - a) / 11, 0, 1) ** .55
tone = np.random.default_rng(8).uniform(.82, 1.14, len(pts))[cid]
tex = noise(9, 1.6, 4, 200)
rgb = shade(ramp(.6 * tex + .2, (0, "#5d5a55"), (1, "#a29d93")), tone * light(gaussian_filter(h, 2.2, mode="wrap"), 4.0))
save("cobblestone", rgb * h[..., None] + np.array([44, 40, 35]) * (1 - h[..., None]))

# --- flagstone: squared dungeon floor, 4 slabs per tile so slabs land near one grid square
cell = N / 4
wx, wy = (noise(80, 2, 2, 60) - .5) * 7, (noise(81, 2, 2, 60) - .5) * 7
u, v = (XX + wx) / cell, (YY + wy) / cell
iu, iv = np.floor(u).astype(int) % 4, np.floor(v).astype(int) % 4
edge = np.minimum(np.minimum(u % 1, 1 - u % 1), np.minimum(v % 1, 1 - v % 1)) * cell
h = np.clip((edge - 1.6) / 4.5, 0, 1)
tone = np.random.default_rng(12).uniform(.86, 1.1, (4, 4))[iv, iu]
c1, c2, _ = voronoi(np.random.default_rng(14).uniform(0, N, (16, 2)), 60, 90)
crack = np.clip(1 - (c2 - c1) / 1.8, 0, 1) * (noise(91, 2.5, 1, 8) > .62)
t = noise(13, 1.7, 2, 220)
rgb = shade(ramp(t, (0, "#6c6a68"), (.5, "#86837e"), (1, "#a3a099")), tone * light(gaussian_filter(h, 1.2, mode="wrap") + .25 * t, 1.6) * (1 - .45 * crack))
save("flagstone", rgb * h[..., None] + np.array([48, 45, 42]) * (1 - h[..., None]))

# --- planks: 8 boards with staggered joints
bw = N / 8
row = (YY // bw).astype(int)
off = np.random.default_rng(15).integers(0, N, 8)[row]
xx = (XX + off) % N
grain = norm(.65 * noise(16, 1.5, 1, 250, 1, .1) + .35 * noise(17, 1, 8, 250, 1, .06))
grain = grain[(YY).astype(int), xx.astype(int)]
e = np.minimum(np.minimum(YY % bw, bw - YY % bw), np.minimum(xx % (N / 2), N / 2 - xx % (N / 2)))
half = (xx // (N / 2)).astype(int)
tone = np.random.default_rng(18).uniform(.8, 1.12, (8, 2))[row, half]
gap = np.clip(e / 2.4, 0, 1)
nail = np.zeros((N, N))
nx = np.minimum(xx % (N / 2), N / 2 - xx % (N / 2))
for ny in (14, bw - 14):
    nail = np.maximum(nail, np.clip(3.2 - np.hypot(nx - 11, YY % bw - ny), 0, 1))
save("planks", shade(ramp(grain, (0, "#553820"), (.5, "#7d5733"), (1, "#a37a4d")), tone * (.28 + .72 * gap) * (1 - .6 * nail)))

# --- water: caustic web on slow swells
def web(seed, n, warp, width):
    a, b, _ = voronoi(np.random.default_rng(seed).uniform(0, N, (n, 2)), warp, seed + 100)
    return np.clip(1 - (b - a) / width, 0, 1) ** 2
c = gaussian_filter(.65 * web(21, 46, 70, 16) + .4 * web(22, 80, 60, 11), 1.4, mode="wrap")
base = ramp(noise(23, 3, 1, 10), (0, "#1d5570"), (.5, "#2a6d88"), (1, "#3a86a0"))
save("water", base + c[..., None] * np.array([95, 120, 118]))

# --- lava: dark crust, glowing cracks
a, b, cid = voronoi(np.random.default_rng(24).uniform(0, N, (34, 2)), 60, 200)
gl = np.clip(1 - (b - a) / 26, 0, 1)
crust = shade(ramp(noise(25, 1.8, 2, 200), (0, "#1f1412"), (1, "#4a2f28")), light(noise(25, 1.8, 2, 200), 1.6))
hot = ramp(np.clip(gl * 1.05 + .18 * (noise(26, 2.4, 2, 40) - .5), 0, 1), (0, "#3a130c"), (.35, "#a32a0c"), (.65, "#f0661a"), (1, "#ffd75e"))
m = np.clip(gl * 1.9, 0, 1)[..., None]
save("lava", crust * (1 - m) + hot * m)

# --- snow
s = noise(27, 2.8, 1, 60)
save("snow", shade(ramp(.8 * s + .2 * noise(28, .3, 60, 250), (0, "#c3d3e2"), (.5, "#e2eaf1"), (1, "#fafcfd")), light(gaussian_filter(s, 2, mode="wrap"), 2.2)))

names = sorted(p.stem for p in OUT.glob("*.webp"))
print(names)
