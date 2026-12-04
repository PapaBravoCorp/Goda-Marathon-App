# G5 Foundation website

Static one-page site for G5 Foundation, live at https://g5-foundation.pages.dev (Cloudflare Pages project `g5-foundation`).

This branch holds only the site, separate from the GODA app on `main`.

- `index.html`: the whole page (markup, styles, script)
- `img/`: photos from the October 2025 race, as WebP

No build step. The project was created by Direct Upload, so a push here does not redeploy by itself.
To publish a change: zip `index.html` and `img/` (files at the zip's root) and upload it as a new deployment
in Cloudflare → Workers & Pages → g5-foundation → Create deployment.
`vercel.json` stops Vercel from trying to build this branch.
