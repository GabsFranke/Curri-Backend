# Bundled fonts

These are latin-subset `woff2` files for the Google Fonts families listed in
`src/common/config/fonts.ts`, fetched by `scripts/download-fonts.ts` and
recorded in `manifest.json`.

## Why they are bundled

CV rendering previously injected a remote `@import` pointing at
`fonts.googleapis.com`, and the renderer waits for the network to go idle
before printing. That made PDF export depend on reaching Google at render
time: a slow fetch pushed export past its timeout, and with no network the
document silently fell back to default faces. Bundling the files removes the
dependency and guarantees the browser preview and the server-side export use
byte-identical fonts.

## Licensing

Every family here is published on Google Fonts and is marked open source in
the Google Fonts catalogue, which permits redistribution. In practice these
families are released under either the SIL Open Font License 1.1 or the
Apache License 2.0.

This file records the provenance rather than restating the licence texts. The
authoritative licence for each family ships alongside it upstream, in that
family's directory in <https://github.com/google/fonts>, and the catalogue
entry is at `https://fonts.google.com/specimen/<Family+Name>`.

If a family is added to `AVAILABLE_FONTS`, confirm it is open source before
bundling it, then re-run `npx ts-node scripts/download-fonts.ts`.

## Families

Roboto, Open Sans, Lato, Montserrat, Merriweather, Playfair Display, Raleway,
Source Sans Pro, Noto Sans, PT Serif, Inter, IBM Plex Sans, IBM Plex Serif,
Crimson Text, Source Serif Pro, Work Sans, Libre Baskerville, Karla,
Cormorant Garamond, Fira Sans, Nunito Sans.

21 families, 86 weight files, latin subset only.
