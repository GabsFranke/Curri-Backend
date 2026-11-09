# Layout patterns for 3D pictures

The snippets are simplified from the seeded templates Cosmos, Hologrid and Horizon. Read their files for the full versions.

All three set the four `layout.page` margins to `0mm` and give their columns their own padding, so a picture can reach the page edge. All three keep their shared numbers in `layout.grid` (Horizon: `layout.sizing`), so the CSS and `scene.js` read the same values:

```json
"layout": {
  "grid": {
    "page_width": "210mm",
    "page_height": "297mm",
    "foot_height": "28mm"
  }
}
```

## The mm camera: lining up the 3D with the CSS

Draw in millimetres of the A4 page, so a shape at x 9 to 138 mm sits exactly under an HTML box at the same place.

- An orthographic camera, one unit = 1 mm, looking straight at the page, with the frustum equal to the picture's area:
  - a full page, y up: `new THREE.OrthographicCamera(0, 210, 297, 0, 1, 700)`, `camera.position.set(0, 0, 200)` (Cosmos);
  - the top `H` mm of a page, with page y counted from the top (world y = `297 - y`): `new THREE.OrthographicCamera(0, 210, 297, 297 - H, 1, 700)`, `camera.position.set(0, 0, 100)` (Horizon).
- Read the numbers the HTML boxes use (a rail width, an inset, a header height) from `variables.layout.grid` with `parseFloat`, and fall back to the shipped value:

```js
const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};
const g = variables.layout?.grid ?? {};
const railW = num(g.rail_width, 60); // the same variable the CSS reads
```

- `width` and `height` in `draw` are pixels (declared size times `scale`). Page-wide pictures: pick pixels per mm (6 to 8 is enough, about 150 to 200 dpi) and declare `210 * ppm` by `297 * ppm`. Cosmos covers are 1240 by 1754, which is 150 dpi for A4. Anything sized in pixels multiplies by `scale`.
- Let settings change what is drawn inside a picture. Do not let a setting change the size of a picture's box.

## The page, in the editor and the PDF

- The PDF prints the layout inside `layout.page` margins. With margins `0mm`, `.cv-container` is the sheet.
- The editor stretches `.cv-container` over all the sheets and puts a gap of `--curri-page-gap` (60px) between sheets. The variable is `0px` when page breaks are hidden, and not defined at all in the PDF. Write `var(--curri-page-gap, 0px)`: it is 0 in the PDF.
- `--cv-fill-last-page: 1` on `.cv-container` makes the PDF stretch the container to the bottom of its last sheet. The editor does the same. So an element at `bottom: 0` sits at the bottom of the last sheet.
- On a dark design, put the page color on `.cv-container` and on `html`. In the PDF the container sits directly in `body`:

```css
html:has(body > .cv-container) {
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

html:has(body > .cv-container) .cv-container {
    background: none;
}

.cv-container {
    position: relative;
    box-sizing: border-box;
    min-height: calc(var(--layout-grid-page-height) - 0.6mm);
    --cv-fill-last-page: 1;
    background-color: var(--colors-background-page);
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}
```

The container is 0.6 mm shorter than a sheet. The cover is cut there, and the strip starts there, so no hairline shows between them.

## Full-page pattern (Cosmos): cover, strip, foot

Page 1 is a cover picture. Later pages are a strip. The last page ends in a foot.

Spots in `scene.js`: `cover` (1240 by 1754, `jpeg`, `img`), `strip` (1240 by 1754, `jpeg`, `background`), `foot` (840 by 112, `png`, `img`, transparent). The foot's 112 px at 4 px per mm is the 28 mm of `foot_height`.

Markup: the three pictures come first in `.cv-container`, before the text.

```handlebars
<div class="cv-container">
    <div class="cover" data-scene="cover"></div>
    <div class="strip" data-scene="strip"></div>
    <div class="foot" data-scene="foot"></div>
    <header class="hero"> ... </header>
    ...
</div>
```

Cover: page 1 in full.

```css
.cover {
    position: absolute;
    z-index: 0;
    top: 0;
    left: 0;
    width: var(--layout-grid-page-width);
    height: calc(var(--layout-grid-page-height) - 0.6mm);
    overflow: hidden;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}

.cover .cv-scene {
    display: block;
    /* keep the picture's full height; the cover is cut 0.6mm short by the box */
    height: var(--layout-grid-page-height) !important;
}
```

Strip: a full-width background from just under the cover to the bottom. It starts at the second sheet (one gap lower in the editor), 0.6 mm above it.

```css
.strip {
    position: absolute;
    z-index: 0;
    top: calc(var(--layout-grid-page-height) + var(--curri-page-gap, 0px) - 0.6mm);
    bottom: 0;
    left: 0;
    width: var(--layout-grid-page-width);
    --scene: none;
    pointer-events: none;
    -webkit-print-color-adjust: exact;
    print-color-adjust: exact;
}
```

Foot: pinned to the bottom of the last sheet.

```css
.foot {
    position: absolute;
    z-index: 0;
    left: 0;
    right: 0;
    bottom: 0;
    height: var(--layout-grid-foot-height);
    overflow: hidden;
    pointer-events: none;
}

.foot .cv-scene {
    display: block;
}
```

Keep the text clear of the foot with bottom padding on the columns (repeated on every page).

### How the strip repeats

- A strip that is **uniform, or random in y** (stars, rain, a texture) with a tile that meets itself top to bottom can use a plain `repeat-y`. Hologrid does: the strip's background is a 108 mm tile (`strip_height`), periodic in y, and the CSS is `background-repeat: repeat-y; background-size: var(--layout-grid-page-width) var(--layout-grid-strip-height)`, ending a hair under the foot, which is painted over it (`bottom: calc(var(--layout-grid-foot-height) - 0.4mm)`). Every tile is alike, so this needs no gap handling.
- A strip with **drawn frames that must line up with each sheet** (Cosmos: panels, one tile per sheet) uses two layers. In the PDF and when the gap is 0, a plain repeat of 297 mm tiles is exact. With a gap, the tiles must be one gap apart so each tile is one sheet. Plain `space` repeat alone rasterized the PDF and doubled its size, so the strip uses both layers and lets the gap pick one, by making the other layer zero tall. A height or max-height of `gap * 20000` is clamped to the strip, and `100%` minus that is clamped to nothing.

```css
.strip::after,
.strip::before {
    content: "";
    position: absolute;
    left: 0;
    right: 0;
    background-image: var(--scene);
    background-size: var(--layout-grid-page-width) var(--layout-grid-page-height);
}

/* The PDF layer, and the editor's with no gap: one tile per page, shifted down 0.6mm
   so it lines up with the cover across the join. */
.strip::after {
    top: 0;
    height: calc(100% - var(--curri-page-gap, 0px) * 20000);
    background-repeat: repeat-y;
    background-position: 0 0.6mm;
}

/* The editor with a gap: whole 297mm tiles spread one gap apart ("space" repeat),
   so each tile is exactly one sheet. */
.strip::before {
    top: 0.6mm;
    bottom: -0.5mm;
    max-height: calc(var(--curri-page-gap, 0px) * 20000);
    background-repeat: no-repeat space;
}
```

In the PDF the gap is undefined, so `::after` is the whole strip height and `::before` is 0 tall. With a 60px gap it is the other way round. The element declares `--scene: none;`, and the server's inline `--scene:url(...)` replaces it.

## Header band (Horizon)

One `img` spot across the top of page 1 holds the picture and the header text sits on its calm part. The picture ends in the page color (the scene fades into `colors.background.page`), so the rest of the page is plain paper and no edge shows.

Spot: `cover`, 1654 by 914, `jpeg`, `img`: a 210 by 116 mm band at about 7.9 px per mm, with the camera `OrthographicCamera(0, 210, 297, 297 - 116, 1, 700)`.

```handlebars
<div class="cv-container">
    <div class="scene-cover" data-scene="cover"></div>
    <header class="hero">
        <h1 class="applicant-name">{{about_me.full_name}}</h1>
        ...
    </header>
    ...
</div>
```

```css
.scene-cover {
    position: absolute;
    top: 0;
    left: 0;
    z-index: 0;
    width: 210mm;
    height: 116mm;
    pointer-events: none;
}

.hero {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    height: 116mm;
    padding: 16mm 16mm 0 16mm;
    color: var(--colors-text-on-sky);
}
```

The hero is as tall as the picture, so the sections start below it. Name and contacts stay HTML text on top. Keep the band's width and height fixed as a pair that matches the picture's proportions, and put the band color or paper color in `colors` so the scene and the CSS read the same value.

## Panels drawn in the picture (Hologrid)

Hologrid draws glowing panels in the picture and puts the text in HTML boxes at the same millimetres: the header panel, a wide main panel and a narrow rail, all from `layout.grid` (`inset`, `gap`, `header_top`, `header_height`, `rail_width`, `panel_padding`). The CSS boxes use those variables for their size and padding, and `scene.js` reads the same variables for the panel rectangles. Change a number once and both move. The text boxes get padding `panel_padding` so text never touches a drawn edge.
