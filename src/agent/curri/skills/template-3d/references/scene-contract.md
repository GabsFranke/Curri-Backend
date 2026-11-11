# The scene.js contract

Read this before the first write of a `scene.js`.

## Module shape

`/templates/<id>/scene.js` is an ES module with one default export: an object whose keys are spot names.

```js
export default {
  band: {
    width: 1680,
    height: 480,
    format: 'jpeg',
    as: 'img',
    draw({ THREE, renderer, colors, variables, width, height, scale }) {
      // build a scene and a camera
      return { scene, camera };
    },
  },
};
```

| Field | Type | Default | Rule |
|---|---|---|---|
| key (spot name) | string | | lowercase letters, digits and hyphens only. 1 to 4 spots in all |
| `width`, `height` | whole number, or a function | none | pixels, 16 to 2400. A function gets `{ variables, colors }` and returns the pixels: use it when a setting resizes the picture's box (see below) |
| `format` | `'png'` or `'jpeg'` | `'png'` | jpeg for big or opaque pictures, png for small ones with transparency |
| `as` | `'img'` or `'background'` | `'img'` | how the picture is put in the page (see below) |
| `draw` | function | none | required. May be async |

### A size that follows a setting

If a setting changes the height of the box a picture fills (a header band, a foot), compute the pixel height from the same setting, at the same pixels per mm as the width, and frame the camera on the same height. Horizon's cover, 1654 px for 210 mm:

```js
cover: {
  width: 1654,
  height: ({ variables }) =>
    clamp(Math.round((settings(variables).landscapeH * 1654) / PAGE_W), 16, 2400),
  // draw frames an orthographic camera on PAGE_W by landscapeH mm
}
```

Read the setting with the same fallback in the size function and in `draw`, so both always agree.

## What draw receives and returns

`draw` gets one object:

- `THREE`: the three.js module. Use it. It is the only library there is.
- `renderer`: a `WebGLRenderer` the server made for this spot (antialias on, transparent background, pixel ratio 1). You may set `renderer.outputColorSpace` or `renderer.toneMapping`, or render to a target. You do not need to call `renderer.render`.
- `colors`: the template's `variables.colors`, so the 3D can follow the palette.
- `variables`: the whole current `variables.json` (`typography`, `colors`, `layout`, `scene`).
- `width`, `height`: the canvas size in pixels. This is the declared size times `scale` (at least 16). `scale` is 1 for the PDF and 0.64 for the editor view. Anything sized in pixels (line widths, point sizes, blur radii) must multiply by `scale`, or the view will not match the PDF. Compute the camera from the picture's proportions, not from the pixel size.
- `scale`: the factor above.

`draw` returns `{ scene, camera }`. The server then renders that scene once with that camera and saves the canvas. Nothing is animated: it is one still frame per spot.

- A **jpeg** has no transparency: transparent pixels become black. Set `scene.background = new THREE.Color(...)` or cover the frame with an opaque plane.
- A **png** keeps transparency when the scene has no background. A custom `ShaderMaterial` that writes its own alpha must write the color premultiplied by the alpha (the Cosmos foot ends with `gl_FragColor = vec4(rgb * A, A)`).
- A `ShaderMaterial` that sets its own color must end with `#include <colorspace_fragment>` after it writes `gl_FragColor`, or the colors come out too dark (Horizon and Cosmos do this).
- The camera's proportions must equal the canvas's, or the picture is stretched. An orthographic camera at 1 unit = 1 mm: `new THREE.OrthographicCamera(0, 210, 60, 0, 1, 100)` for a 210 by 60 mm picture, y up, placed at `z = 10` looking down the z axis.
- Use a seeded random and fixed numbers only. The same settings must always give the same picture.

## How pictures are put in the page

The server scans the composed template for opening tags with `data-scene="<name>"` and, for each baked spot of that name:

- `as: 'img'`: inserts `<img class="cv-scene" alt="" src="data:..." style="display:block;width:100%;height:100%;object-fit:contain">` as the first child of the element. The element needs a definite width and height. `object-fit: contain` keeps the picture's proportions: if the box has other proportions, there are empty bands. Your CSS can override with `!important` (Cosmos sets the cover's height that way to cut it 0.6 mm short).
- `as: 'background'`: adds `style="--scene:url(data:...)"` to the element itself. If the element already has a `style` attribute, nothing is added. Declare `--scene: none;` in your CSS for the element (a `var()` must be defined) and use `background-image: var(--scene)`, with your own `background-size` and `background-repeat`.
- A `data-scene` element with no spot of that name is left as it is and shows nothing. A spot with no element is baked but not shown.

## A small working example

A band of soft discs across the top of page 1, 210 by 60 mm, at 8 pixels per mm (1680 by 480). The settings: the background color, the disc color and how many discs.

`variables.json` (parts):

```json
{
  "colors": { "text": { "on_band": "#FFFFFF" } },
  "layout": {
    "page": {
      "margin_top": "0mm", "margin_bottom": "0mm", "margin_left": "0mm", "margin_right": "0mm",
      "allow_section_breaks": true, "allow_item_breaks": false
    }
  },
  "scene": {
    "band": { "background": "#0F1B2D", "disc_color": "#4FB3FF", "discs": 40 }
  }
}
```

`scene.js`:

```js
const num = (value, fallback) => {
  const n = parseFloat(value);
  return Number.isFinite(n) ? n : fallback;
};

// A seeded random: the same numbers every time
const rng = (seed) => {
  let a = seed >>> 0;
  return () => {
    a = (a + 0x6d2b79f5) >>> 0;
    let t = a;
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  };
};

export default {
  band: {
    width: 1680,
    height: 480,
    format: 'jpeg',
    as: 'img',
    draw({ THREE, variables }) {
      const s = variables.scene?.band ?? {};
      const count = Math.round(Math.min(120, Math.max(0, num(s.discs, 40))));
      const scene = new THREE.Scene();
      scene.background = new THREE.Color(s.background ?? '#0F1B2D');
      const rand = rng(7);
      for (let i = 0; i < count; i++) {
        const disc = new THREE.Mesh(
          new THREE.CircleGeometry(3 + rand() * 9, 48),
          new THREE.MeshBasicMaterial({
            color: new THREE.Color(s.disc_color ?? '#4FB3FF'),
            transparent: true,
            opacity: 0.08 + rand() * 0.25,
            depthWrite: false,
          }),
        );
        disc.position.set(rand() * 210, rand() * 60, 0);
        scene.add(disc);
      }
      const camera = new THREE.OrthographicCamera(0, 210, 60, 0, 1, 100);
      camera.position.z = 10;
      return { scene, camera };
    },
  },
};
```

Markup in `layout.hbs` (the rest of the layout, with its section placeholders, follows the template skill):

```handlebars
<div class="cv-container">
    <div class="band" data-scene="band"></div>
    <header class="hero">
        <h1 class="applicant-name">{{about_me.full_name}}</h1>
    </header>
    ...
</div>
```

CSS in `styles.css`:

```css
.cv-container {
    --band-width: 210mm;
    --band-height: 60mm;
    position: relative;
}

.band {
    position: absolute;
    z-index: 0;
    top: 0;
    left: 0;
    width: var(--band-width);
    height: var(--band-height);
    pointer-events: none;
}

.hero {
    position: relative;
    z-index: 1;
    box-sizing: border-box;
    height: var(--band-height);
    padding: 18mm 15mm 0;
    color: var(--colors-text-on-band);
}
```

The picture is 1680 by 480, the same 7 : 2 proportion as 210 by 60 mm, so `contain` leaves no band. The three settings each change the picture.

## Limits

- `scene.js` at most 64 KB.
- The whole bake, every spot together, must finish in 20 seconds. Aim for under 2. A bigger picture and a heavier shader both cost time.
- 1 to 4 spots, each 16 to 2400 px wide and high.
- All pictures together at most 700 KB at save. The CV prints without its 3D if a later settings change pushes it over 900 KB.
- About 30 scene checks per hour per user. The scene is run with no network, so any import other than `three`, any `fetch` and any image or font load fails.
- In the editor the user's browser draws `scene.js` inside a Web Worker on an `OffscreenCanvas`, so it must not use `document`, `window` or other DOM APIs. For a canvas texture use `new OffscreenCanvas(w, h)`, not `document.createElement('canvas')`. The seeds use neither.

## When the check fails

The write is refused with "Scene check failed." and a reason. Fix the cause and write again.

| Message or symptom | Cause and fix |
|---|---|
| `scene.js must export default an object of spots` | Add `export default { name: { ... } }`. |
| `scene.js must have 1 to 4 spots` | The object is empty or has more than 4 keys. |
| `bad spot name ...` | Use lowercase letters, digits and hyphens only (`cover`, `page-foot`). |
| `<name>: width and height must be whole numbers from 16 to 2400` | Declare whole pixel sizes inside the range. A decimal, a string or a size over 2400 fails. |
| `<name>: draw must be a function` | Give the spot a `draw` function. |
| `<name>: format must be png or jpeg` / `as must be img or background` | Fix the value; note the spelling `'jpeg'`. |
| `Cannot destructure property 'scene' of ... as it is undefined`, or "the scene returned a result the bake cannot use" | `draw` did not return `{ scene, camera }`. Check that every path returns it, and that an async `draw` is not missing an `await`. |
| A JavaScript error such as `foo is not defined`, or a syntax error such as `Unexpected identifier 'height'` | The message names the problem. Fix that name or line. |
| `The scene took longer than 20 seconds to draw` | An endless loop, a `draw` that never resolves, or too much work. Make the pictures smaller, use fewer meshes and fewer loop steps in shaders, and avoid heavy work at the top of the file. |
| `The pictures add up to N KB, over the 700 KB limit for a saved scene` (with each spot's size), or `The scene's pictures are too large` | Use `format: 'jpeg'` for big spots, draw them smaller, remove grain or fine noise, or drop a spot. |
| `The scene used too much memory` | Large arrays, huge geometries or many big render targets. Draw with fewer vertices and smaller pictures, and drop arrays once used. |
| `The scene bake is busy` | Many pictures were waiting to be drawn. Wait a moment and write `scene.js` again, unchanged. |
| `Failed to fetch dynamically imported module` | An `import` of something other than `three`. Remove it and draw with geometry and shaders. |

A GLSL error in a custom shader usually does not fail the check: three logs it and that mesh does not appear. If a part of the picture is missing from `preview.png`, check the shader code first.

Seeds run with a longer time limit (30 seconds against 20), and so does a seed's scene copied unchanged. Once you edit a copied scene it has 20 seconds: if an edited Hologrid or Cosmos times out, lower the picture sizes or simplify its shaders.
