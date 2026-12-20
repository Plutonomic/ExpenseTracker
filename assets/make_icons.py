import sys
from PIL import Image, ImageDraw, ImageFont
out = sys.argv[1]
BLUE = (79, 140, 255); DARK = (15, 17, 21); LIGHT = (244, 245, 247); WHITE = (255, 255, 255)
FONT = "C:/Windows/Fonts/seguisb.ttf"

def glyph(draw, size, cx, cy, color):
    f = ImageFont.truetype(FONT, size)
    draw.text((cx, cy), "₹", font=f, fill=color, anchor="mm")

def card(img, box, r, color):
    ImageDraw.Draw(img).rounded_rectangle(box, r, fill=color)

# Full icon (legacy / Play store): blue rounded square, white rupee, small ledger lines
S = 1024
icon = Image.new("RGBA", (S, S), BLUE + (255,))
d = ImageDraw.Draw(icon)
glyph(d, 600, S/2, 400, WHITE)
for i, w in enumerate((360, 260)):
    y = 720 + i * 66
    d.rounded_rectangle((S/2 - w/2, y, S/2 + w/2, y + 28), 14, fill=(255, 255, 255, 170))
icon.convert("RGB").save(f"{out}/icon-only.png")

# Adaptive icon: content within the central 66% safe zone
fg = Image.new("RGBA", (S, S), (0, 0, 0, 0))
d = ImageDraw.Draw(fg)
glyph(d, 450, S/2, 430, WHITE)
for i, w in enumerate((270, 190)):
    y = 660 + i * 48
    d.rounded_rectangle((S/2 - w/2, y, S/2 + w/2, y + 22), 11, fill=(255, 255, 255, 170))
fg.save(f"{out}/icon-foreground.png")
Image.new("RGB", (S, S), BLUE).save(f"{out}/icon-background.png")

# Splash: centred icon tile on the app background
for name, bg in (("splash.png", LIGHT), ("splash-dark.png", DARK)):
    P = 2732
    sp = Image.new("RGB", (P, P), bg)
    tile = icon.resize((420, 420), Image.LANCZOS)
    mask = Image.new("L", (420, 420), 0)
    ImageDraw.Draw(mask).rounded_rectangle((0, 0, 419, 419), 96, fill=255)
    sp.paste(tile, ((P - 420)//2, (P - 420)//2), mask)
    sp.save(f"{out}/{name}")
print("ok")
