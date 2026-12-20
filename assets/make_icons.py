"""Draws the app icon and splash art into assets/ (source files for @capacitor/assets).

Two adaptive-icon layers:
  background  - diagonal blue gradient with a soft top highlight
  foreground  - two stacked white cards (accounts) with a gradient rupee on the front card,
                kept inside the 66% safe zone so any launcher mask shape works
Everything is drawn at 4x and downsampled for smooth edges.

Usage: python assets/make_icons.py assets
"""
import sys
from PIL import Image, ImageDraw, ImageFilter, ImageFont, ImageChops

OUT = sys.argv[1] if len(sys.argv) > 1 else "assets"
S = 1024           # output size
K = 4              # supersampling
W = S * K
FONT = "C:/Windows/Fonts/seguisb.ttf"   # Segoe UI Semibold has a clean rupee sign

TOP = (92, 164, 255)      # gradient start (top-left)
BOTTOM = (36, 84, 224)    # gradient end (bottom-right)
INK_A = (64, 132, 255)    # rupee gradient
INK_B = (30, 74, 214)
LIGHT_BG = (244, 245, 247)
DARK_BG = (15, 17, 21)


def lerp(a, b, t):
    return tuple(round(x + (y - x) * t) for x, y in zip(a, b))


def diagonal_gradient(size, c1, c2):
    """Top-left c1 to bottom-right c2."""
    small = Image.new("RGB", (256, 256))
    px = small.load()
    for y in range(256):
        for x in range(256):
            px[x, y] = lerp(c1, c2, (x + y) / 510)
    return small.resize((size, size), Image.BICUBIC)


def background():
    bg = diagonal_gradient(W, TOP, BOTTOM).convert("RGBA")
    # soft highlight near the top, like light falling on glass
    glow = Image.new("L", (W, W), 0)
    ImageDraw.Draw(glow).ellipse((-W * 0.2, -W * 0.75, W * 1.2, W * 0.45), fill=38)
    glow = glow.filter(ImageFilter.GaussianBlur(W * 0.08))
    white = Image.new("RGBA", (W, W), (255, 255, 255, 255))
    bg = Image.composite(white, bg, glow)
    return bg


def rounded(box, r, fill, size=W):
    layer = Image.new("RGBA", (size, size), (0, 0, 0, 0))
    ImageDraw.Draw(layer).rounded_rectangle(box, r, fill=fill)
    return layer


def shadow(box, r, alpha, blur, dy):
    m = Image.new("L", (W, W), 0)
    x0, y0, x1, y1 = box
    ImageDraw.Draw(m).rounded_rectangle((x0, y0 + dy, x1, y1 + dy), r, fill=alpha)
    m = m.filter(ImageFilter.GaussianBlur(blur))
    sh = Image.new("RGBA", (W, W), (10, 30, 90, 255))
    sh.putalpha(m)
    return sh


def foreground():
    fg = Image.new("RGBA", (W, W), (0, 0, 0, 0))
    c = W / 2
    # Card geometry (in 1024 units, scaled by K). Safe zone is the central ~676px circle.
    cw, ch, r = 490 * K, 340 * K, 68 * K
    front = (c - cw / 2, c - ch / 2 + 34 * K, c + cw / 2, c + ch / 2 + 34 * K)
    back = (front[0] + 40 * K, front[1] - 70 * K, front[2] - 40 * K, front[3] - 70 * K)

    # back card: translucent white, smaller, peeking out above
    fg.alpha_composite(shadow(back, r, 60, 18 * K, 10 * K))
    fg.alpha_composite(rounded(back, r, (226, 236, 255, 215)))

    # front card: solid white with soft shadow
    fg.alpha_composite(shadow(front, r, 110, 26 * K, 18 * K))
    fg.alpha_composite(rounded(front, r, (255, 255, 255, 255)))

    # gradient rupee inside the front card
    mask = Image.new("L", (W, W), 0)
    f = ImageFont.truetype(FONT, 285 * K)
    fx = (front[0] + front[2]) / 2
    fy = (front[1] + front[3]) / 2
    ImageDraw.Draw(mask).text((fx, fy), "₹", font=f, fill=255, anchor="mm")
    # nudge to optical centre using the actual ink bounds
    bx0, by0, bx1, by1 = mask.getbbox()
    mask = ImageChops.offset(mask, round(fx - (bx0 + bx1) / 2), round(fy - (by0 + by1) / 2))
    ink = diagonal_gradient(W, INK_A, INK_B).convert("RGBA")
    ink.putalpha(mask)
    fg.alpha_composite(ink)
    return fg


def down(img):
    return img.resize((S, S), Image.LANCZOS)


bg = background()
fg = foreground()
down(bg).convert("RGB").save(f"{OUT}/icon-background.png")
down(fg).save(f"{OUT}/icon-foreground.png")

full = bg.copy()
full.alpha_composite(fg)
icon = down(full)
icon.convert("RGB").save(f"{OUT}/icon-only.png")

# Splash: the icon as a rounded tile on the app background
for name, page in (("splash.png", LIGHT_BG), ("splash-dark.png", DARK_BG)):
    P, T = 2732, 440
    sp = Image.new("RGB", (P, P), page)
    tile = icon.resize((T, T), Image.LANCZOS)
    m = Image.new("L", (T * 4, T * 4), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, T * 4 - 1, T * 4 - 1), round(T * 4 * 0.225), fill=255)
    sp.paste(tile, ((P - T) // 2, (P - T) // 2), m.resize((T, T), Image.LANCZOS))
    sp.save(f"{OUT}/{name}")

# Preview of how a launcher shows it (circle and squircle masks), for review only
prev = Image.new("RGB", (S * 2 + 60, S), (236, 238, 242))
for i, rad in enumerate((S // 2, round(S * 0.225))):
    m = Image.new("L", (S, S), 0)
    ImageDraw.Draw(m).rounded_rectangle((0, 0, S - 1, S - 1), rad, fill=255)
    prev.paste(icon.convert("RGB"), (i * (S + 60), 0), m)
if len(sys.argv) > 2:
    prev.save(sys.argv[2])
print("ok")
