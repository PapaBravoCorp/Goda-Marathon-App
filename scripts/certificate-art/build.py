#!/usr/bin/env python3
"""
Background art for the finisher certificates.

    pip install numpy opencv-python-headless pillow playwright
    python3 scripts/certificate-art/build.py [font-url]

Needs Chrome. The summit label is set in Barlow Condensed Bold: have it
installed, or pass a URL (or data: URL) of its .woff2 as the argument.

Writes public/images/certificate/<distance>.jpg (A4 landscape at 300 dpi) and
<distance>-preview.jpg (what the certificate page shows). The runner's name,
time and ranks are NOT in these files: src/utils/certificate.js draws them in
the browser.

The picture is the poster's idea: the GODA wordmark standing on the runner's
own course. The ridge is the real elevation profile of that distance
(profiles.json, 240 evenly spaced heights in metres, read off the course map
on /event). Above it the letters are solid land; below it they are outlines
under the backwaters. Distances with no measured course use the calm
"shoreline" version, which carries no summit label.
"""
import json
import pathlib
import sys

import cv2
import numpy as np
from PIL import Image
from playwright.sync_api import sync_playwright

HERE = pathlib.Path(__file__).parent
OUT = HERE.parent.parent / 'public' / 'images' / 'certificate'
W, H = 1754, 1240

PAPER, INK = '#F6EFE0', '#14231B'
FOREST, DEEP, WATER = '#2F5D33', '#12301F', '#0B1D22'
MARIGOLD, ORANGE = '#F0A63A', '#C8622A'

# The wordmark, redrawn as geometry from the 331 px logo so it prints sharp.
# Units are the logo at 1242 x 900. Drawn with fill-rule evenodd.
LETTERS = ' '.join([
    # G
    'M277 326V118A118 118 0 0 0 159 0H118A118 118 0 0 0 0 118V782A118 118 0 0 0 118 900H159'
    'A118 118 0 0 0 277 782V424H143V521H172V772A28 28 0 0 1 116 772V128A28 28 0 0 1 172 128V326Z',
    # O
    'M304 120A120 120 0 0 1 424 0H457A120 120 0 0 1 577 120V774A120 120 0 0 1 457 894H424A120 120 0 0 1 304 774Z'
    'M405 137V758A34.5 34.5 0 0 0 474 758V137A34.5 34.5 0 0 0 405 137Z',
    # D
    'M608 7H750A111 111 0 0 1 861 118V778A111 111 0 0 1 750 889H608Z'
    'M710 108V789H732A26 26 0 0 0 758 763V134A26 26 0 0 0 732 108Z',
    # A, the sky inside it down to the ridge, and the gap under its crossbar
    'M943 7H1122L1242 889H1096L1075 739H988L971 889H863Z'
    'M1032 186L971 593L941 611L916 641L884 676L911 661L946 621L961 631L986 593L1003 579L1017 571'
    'L1029 566H1047L1056 581L1061 603H1079L1118 653L1141 641L1166 671L1181 678L1213 698L1171 656L1139 624L1121 633L1103 601Z',
])
# The walker on the summit. Kept apart so the orange misprint behind the
# letters leaves the small figure clean.
WALKER = ' '.join([
    'M1042 472A7.5 7.5 0 1 1 1027 472A7.5 7.5 0 1 1 1042 472Z'
    'M1029 481L1043 479L1051 482L1061 484L1062 516L1055 522L1057 533L1052 539L1055 567H1046L1041 541L1036 537L1029 567H1016'
    'L1019 541L1025 526L1031 516L1032 498L1021 504L1005 506L992 503V497L1007 499L1021 491Z',
    'M992 498L1004 572L1001 573L989 499Z',
])
WORDMARK = f'{LETTERS} {WALKER}'
# The sky seen through the A, which stays paper.
WINDOW = 'M1032 186L971 593L884 676V760H1213V698L1103 601Z'


def ridge(profile, base, height):
    """The profile as page points, `height` px from its lowest to its highest."""
    p = np.array(profile)
    x = np.linspace(-4, W + 4, len(p))
    y = base - (p - p.min()) / (p.max() - p.min()) * height
    return np.stack([x, y], 1)


def shoreline():
    """Low swells for the distances whose course has no measured profile."""
    t = np.linspace(0, 1, 240)
    return 10 * np.sin(t * 7 + .6) + 5 * np.sin(t * 17 + 2) + 26 * np.exp(-((t - .34) / .13) ** 2)


def path(pts, close=False):
    return 'M' + 'L'.join(f'{x:.1f} {y:.1f}' for x, y in pts) + ('Z' if close else '')


def contours(seed, levels, smooth, size=(W + 160, H + 160)):
    """Map contours: level lines of smooth noise, on a sheet 80 px larger than
    the page all round so no closed line runs along the paper's edge."""
    rng = np.random.default_rng(seed)
    w, h = size[0] // 4, size[1] // 4
    n = cv2.GaussianBlur(rng.standard_normal((h, w)).astype(np.float32), (0, 0), smooth)
    n += .35 * cv2.GaussianBlur(rng.standard_normal((h, w)).astype(np.float32), (0, 0), smooth / 2.4) / 2.4
    n = (n - n.min()) / (n.max() - n.min())
    out = []
    for lv in np.linspace(.12, .9, levels):
        found, _ = cv2.findContours((n > lv).astype(np.uint8), cv2.RETR_LIST, cv2.CHAIN_APPROX_NONE)
        for c in found:
            c = c[:, 0, :].astype(float)
            if len(c) < 40:
                continue
            k = np.ones(9) / 9
            xs, ys = (np.convolve(np.r_[v[-8:], v, v[:8]], k, 'same')[8:-8] for v in (c[:, 0], c[:, 1]))
            out.append(path(np.stack([xs, ys], 1)[::3] * 4 - 80, True))
    return ''.join(out)


def page(name, pts, summit):
    land = path(np.vstack([pts, [[W + 4, H + 10], [-4, H + 10]]]), True)
    sky = path(np.vstack([pts, [[W + 4, -10], [-4, -10]]]), True)
    line = path(pts)

    scale = .655
    wx, wy = W - 1242 * scale - 62, 452
    mark = f'transform="translate({wx} {wy}) scale({scale})"'

    ripples = ''
    for i in range(26):
        y = 905 + i * 13.5
        xs = np.linspace(-4, W + 4, 90)
        ripples += (f'<path d="{path(np.stack([xs, y + (3.2 - i * .06) * np.sin(xs / (46 + i * 3) + i * 1.7)], 1))}" '
                    f'stroke-opacity="{.30 - i * .009:.3f}"/>')

    peak = ''
    if summit:
        i = int(np.argmin(pts[:, 1]))
        x, y = pts[i]
        # Beside the summit where the wordmark stands behind it, above it otherwise.
        beside = x > wx - 60
        tx, ty, anchor = (x - 22, y - 12, 'end') if beside else (x, y - 43, 'middle')
        peak = ('' if beside else f'<line x1="{x}" x2="{x}" y1="{y - 12}" y2="{y - 34}" stroke="{ORANGE}" stroke-width="2"/>') + (
            f'<circle cx="{x}" cy="{y}" r="8" fill="{ORANGE}" stroke="{PAPER}" stroke-width="3"/>'
            f'<text x="{tx}" y="{ty}" text-anchor="{anchor}" font-family="Barlow Condensed" font-weight="700" '
            f'font-size="23" letter-spacing="1" fill="{ORANGE}">{summit} m</text>')

    return f'''<!doctype html><html><head><style>
      @font-face{{font-family:"Barlow Condensed";font-weight:700;src:url("{FONT}")}}
      body{{margin:0}} svg{{display:block}}</style></head><body>
    <svg width="{W}" height="{H}" viewBox="0 0 {W} {H}" xmlns="http://www.w3.org/2000/svg">
      <defs>
        <clipPath id="sky"><path d="{sky}"/></clipPath>
        <clipPath id="land"><path d="{land}"/></clipPath>
        <clipPath id="mark"><path d="{WORDMARK}" clip-rule="evenodd" {mark}/></clipPath>
        <linearGradient id="deep" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="640" y2="{H}">
          <stop offset="0" stop-color="{FOREST}"/><stop offset=".36" stop-color="{DEEP}"/><stop offset="1" stop-color="{WATER}"/>
        </linearGradient>
        <linearGradient id="leaf" gradientUnits="userSpaceOnUse" x1="0" x2="0" y1="{wy}" y2="900">
          <stop offset="0" stop-color="{DEEP}"/><stop offset="1" stop-color="{FOREST}"/>
        </linearGradient>
        <radialGradient id="sun" cx=".8" cy=".36" r=".62">
          <stop offset="0" stop-color="{MARIGOLD}" stop-opacity=".42"/><stop offset=".5" stop-color="{MARIGOLD}" stop-opacity=".12"/>
          <stop offset="1" stop-color="{MARIGOLD}" stop-opacity="0"/>
        </radialGradient>
        <pattern id="dots" width="11" height="11" patternUnits="userSpaceOnUse" patternTransform="rotate(28)">
          <circle cx="5.5" cy="5.5" r="2.1" fill="{ORANGE}"/></pattern>
        <radialGradient id="fade" gradientUnits="userSpaceOnUse" cx="{W}" cy="120" r="900"><stop offset="0" stop-color="#fff"/><stop offset="1" stop-color="#000"/></radialGradient>
        <mask id="window" maskUnits="userSpaceOnUse" x="-40" y="-40" width="1400" height="1000">
          <rect x="-40" y="-40" width="1400" height="1000" fill="#fff"/><path d="{WINDOW}" fill="#000" transform="translate({-11 / scale} {9 / scale})"/></mask>
        <mask id="dotfade"><rect width="{W}" height="{H}" fill="url(#fade)"/></mask>
        <filter id="grain" x="0" y="0" width="100%" height="100%">
          <feTurbulence type="fractalNoise" baseFrequency=".8" numOctaves="2" seed="4"/>
          <feColorMatrix values="0 0 0 0 .08  0 0 0 0 .14  0 0 0 0 .1  0 0 0 -1.1 .62"/></filter>
      </defs>

      <rect width="{W}" height="{H}" fill="{PAPER}"/>
      <rect width="{W}" height="{H}" fill="url(#sun)"/>
      <path d="{contours(11, 13, 26)}" fill="none" stroke="{FOREST}" stroke-opacity=".13" stroke-width="1.3"/>
      <g mask="url(#dotfade)" opacity=".26"><rect width="{W}" height="{H}" fill="url(#dots)"/></g>

      <g clip-path="url(#sky)">
        <path d="{LETTERS}" fill-rule="evenodd" fill="{ORANGE}" mask="url(#window)" transform="translate({wx + 11} {wy - 9}) scale({scale})"/>
        <g clip-path="url(#mark)">
          <rect width="{W}" height="{H}" fill="url(#leaf)"/>
          <path d="{contours(5, 22, 13)}" fill="none" stroke="#A9C77A" stroke-opacity=".42" stroke-width="1.6"/>
        </g>
      </g>

      <path d="{land}" fill="url(#deep)"/>
      <g clip-path="url(#land)">
        <path d="{contours(5, 22, 13)}" fill="none" stroke="#A9C77A" stroke-opacity=".10" stroke-width="1.4"/>
        <g fill="none" stroke="#8FC3C6" stroke-width="1.5">{ripples}</g>
        <path d="{WORDMARK}" fill-rule="evenodd" fill="{WATER}" fill-opacity=".28" stroke="{PAPER}" stroke-opacity=".78"
              stroke-width="{2.6 / scale}" stroke-linejoin="round" {mark}/>
      </g>

      <path d="{line}" fill="none" stroke="{PAPER}" stroke-width="11" stroke-linejoin="round"/>
      <path d="{line}" fill="none" stroke="{ORANGE}" stroke-width="5" stroke-linejoin="round"/>
      {peak}
      <rect width="{W}" height="{H}" filter="url(#grain)" opacity=".10"/>
    </svg></body></html>'''


def main():
    global FONT
    FONT = sys.argv[1] if len(sys.argv) > 1 else ''
    profiles = json.loads((HERE / 'profiles.json').read_text())
    OUT.mkdir(parents=True, exist_ok=True)

    sheets = {
        '10': (ridge(profiles['10'], 905, 170), 673),
        '15': (ridge(profiles['15'], 905, 228), 770),
        '21': (ridge(profiles['21'], 905, 228), 767),
        'shoreline': (ridge(shoreline(), 890, 62), None),
    }
    with sync_playwright() as p:
        browser = p.chromium.launch(channel='chrome')
        tab = browser.new_page(viewport={'width': W, 'height': H}, device_scale_factor=2)
        for name, (pts, summit) in sheets.items():
            tab.set_content(page(name, pts, summit))
            tab.evaluate('document.fonts.ready')
            tab.wait_for_timeout(200)
            png = HERE / f'.{name}.png'
            tab.screenshot(path=str(png))
            img = Image.open(png).convert('RGB')
            img.save(OUT / f'{name}.jpg', quality=84, progressive=True, dpi=(300, 300))
            img.resize((W, H), Image.LANCZOS).save(OUT / f'{name}-preview.jpg', quality=80, progressive=True)
            png.unlink()
            print(name, *[(f.name, f.stat().st_size // 1024) for f in OUT.glob(f'{name}*.jpg')])
        browser.close()


if __name__ == '__main__':
    main()
