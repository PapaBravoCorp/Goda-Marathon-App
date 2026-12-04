# G5 Foundation website

Static one-page site for G5 Foundation, hosted on Cloudflare Pages.

This branch holds only the site, separate from the GODA app on `main`.

- `index.html`: the whole page (markup, styles, script)
- `img/`: photos from the October 2025 race, as WebP

No build step. Cloudflare Pages settings: production branch `g5-site`, build command empty, output directory `/`.
Every push to this branch redeploys. `vercel.json` stops Vercel from trying to build this branch.
