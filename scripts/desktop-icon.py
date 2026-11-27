"""Draw Heard's original waveform mark for the Windows bundle."""
from pathlib import Path
from PIL import Image, ImageDraw

folder = Path(__file__).resolve().parents[1] / 'src-tauri' / 'icons'
folder.mkdir(exist_ok=True)
image = Image.new('RGBA', (256, 256))
draw = ImageDraw.Draw(image)
draw.rounded_rectangle((3, 3, 252, 252), radius=56, fill='#ab214d')
for x, height in zip((48, 83, 118, 153, 188), (45, 92, 142, 82, 52)):
    draw.rounded_rectangle((x, 128-height//2, x+18, 128+height//2), radius=9, fill='#fff6fa')
image.save(folder / 'icon.ico', sizes=[(16,16),(32,32),(48,48),(64,64),(128,128),(256,256)])
image.resize((32,32), Image.Resampling.LANCZOS).save(folder / '32x32.png')
android = folder.parent / 'gen' / 'android' / 'app' / 'src' / 'main' / 'res'
if android.is_dir():
    import xml.etree.ElementTree as ET
    mark = Image.new('RGBA', (256, 256))
    icon_draw = ImageDraw.Draw(mark)
    for x, height in zip((48, 83, 118, 153, 188), (100, 174, 216, 152, 92)):
        icon_draw.rounded_rectangle((x, 128-height//2, x+20, 128+height//2), radius=10, fill='#fff6fa')
    background = ET.parse(android / 'drawable' / 'ic_launcher_background.xml').getroot()
    color = next((element.attrib['{http://schemas.android.com/apk/res/android}fillColor'] for element in background.iter() if '{http://schemas.android.com/apk/res/android}fillColor' in element.attrib), '#20212A')
    rgb = tuple(int(color.removeprefix('#')[i:i+2], 16) for i in (0, 2, 4))
    backdrop = Image.new('RGBA', mark.size, (*rgb, 255))
    backdrop.alpha_composite(mark)
    round_icon = Image.new('RGBA', mark.size)
    ImageDraw.Draw(round_icon).ellipse((0, 0, 255, 255), fill=(*rgb, 255))
    round_icon.alpha_composite(mark)
    for density, size in [('mdpi',48),('hdpi',72),('xhdpi',96),('xxhdpi',144),('xxxhdpi',192)]:
        folder = android / f'mipmap-{density}'
        backdrop.resize((size,size), Image.Resampling.LANCZOS).save(folder / 'ic_launcher.png')
        mark.resize((size,size), Image.Resampling.LANCZOS).save(folder / 'ic_launcher_foreground.png')
        round_icon.resize((size,size), Image.Resampling.LANCZOS).save(folder / 'ic_launcher_round.png')
