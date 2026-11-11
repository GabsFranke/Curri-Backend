---
name: template-3d
description: How to add, change or remove 3D pictures in a CV template by writing its scene.js (three.js), the markup that places the pictures, the 3D settings in variables.json, the limits, and the PDF pitfalls of 3D designs. Read before writing or editing a template's scene.js, adding data-scene markup, or changing a 3D template's scene settings.
---

This builds on the `template` skill: read /skills/template/SKILL.md first. For the look, read /skills/template-design/SKILL.md too.

# 3D pictures in a template

A template can have a `scene.js`: a three.js module that the server runs in a sandboxed Chrome (software WebGL) and turns into PNG or JPEG pictures. The pictures are placed in the page where an element has a `data-scene` attribute. You write `scene.js` only for the user's own templates.

## When to use it

- Only when the user asks for 3D, or for a design that clearly needs it (a landscape, a planet, a glowing HUD). A plain, traditional or ATS-first CV gets none.
- To change the look of an existing 3D template ("a bigger planet", "a warmer glow"), change a setting first (see Settings). Edit `scene.js` only when no setting can do it.

## Workflow

1. Read `/skills/template-3d/references/scene-contract.md` before your first write of a `scene.js`, and `/skills/template-3d/references/layout-patterns.md` when a picture covers a page or a header.
2. Start from a seed when one is close. Three public templates have a `scene.js`, and you can read all their files:
   - **Horizon**: a picture across the top of page 1 (header band), about 12 KB. The smallest.
   - **Cosmos**: a full-page cover, a strip for later pages, a foot. About 30 KB.
   - **Hologrid**: glowing panels as a full page cover, strip and foot. About 19 KB.

   Public templates are read-only. Make the user's template with create_template, then copy and adapt the files, `scene.js` included. A small scene is fine to write from scratch.
3. Write `variables.json` first (page margins `0mm` for full-bleed pictures, a `scene` group, any numbers the markup and the scene share). Then `layout.hbs` and the CSS with the `data-scene` elements. Then `scene.js`.
4. Writing `scene.js` runs a **scene check**: one real bake at full size with the current `variables.json`. A failed check refuses the write with a message starting "Scene check failed." that says what went wrong. Fix it and write again. You have about 30 checks an hour, so write the whole scene with care and fix with edit_file. Do not write trial variations.
5. After a successful write, read `preview.png` (it shows the 3D), the later pages, and `check.md`, like for any template change. Fix what they show and repeat.
6. To remove the 3D, write an empty `scene.js`, and delete the `data-scene` elements and their CSS.

The user sees the template live. The 3D re-renders when they change settings in the Design tab, in about a second. Rejections and failed checks are routine: do not mention them to the user, and do not paste code into the chat.

## The contract in brief

- `scene.js` is an ES module: `export default { <spot>: { width, height, format, as, draw } }`. 1 to 4 spots.
- `width` and `height` are whole pixels from 16 to 2400, or a function `({ variables, colors })` that returns them. `format` is `'png'` (default, keeps transparency) or `'jpeg'`. `as` is `'img'` (default) or `'background'`.
- `draw({ THREE, renderer, colors, variables, width, height, scale })` builds and returns `{ scene, camera }`. It may be async. The server renders it. Use the `THREE` you are given.
- Everything else (exact shape, a working example, errors) is in scene-contract.md.

## Markup rules

- One element with `data-scene="<name>"` per spot, written with double quotes. Names are lowercase letters, digits and hyphens and match the spot names in `scene.js`. Put them in `layout.hbs`, as the seeds do.
- An `img` spot: an `<img class="cv-scene" alt="">` is inserted as the first child of the element, `width:100%; height:100%; object-fit:contain`. Give the element a definite width and height in CSS (usually `position: absolute`). The picture is fitted in with `contain`, so the box must keep the picture's proportions (`width` : `height`), or empty bands show.
- A `background` spot: the element gets `style="--scene:url(...)"`. So it must have no `style` attribute of its own. In your CSS declare `--scene: none;` on it and paint with `background-image: var(--scene)`.
- A `data-scene` element with no matching spot shows nothing. Keep these elements and their classes when you edit a 3D template's markup.
- Never put text in a picture. All text stays HTML, so ATS parsers and the editor see it.
- Give the pictures `pointer-events: none` and `z-index: 0`; the text above them sits in elements with `position: relative; z-index: 1`.
- Page layout patterns (cover, strip, foot, header band, page gaps) are in layout-patterns.md.

## Settings

- Put the look in a top-level `scene` group of `variables.json`, next to `typography`, `colors` and `layout`. The Design tab shows it as "3D". Nest it one level: `scene.<group>.<key>`, for example `scene.planet.size`.
- Values: hex colors (`"#5B2A9E"`), numbers, text with a unit (`"35mm"`, `"80%"`) and booleans. Name groups and keys for people: the keys become the labels.
- In `scene.js` read them as `variables.scene?.group?.key ?? default`. Every read has a fallback, and text values go through `parseFloat`. A missing setting must never break the picture.
- Every setting must visibly change the picture. No dead settings.
- `colors` (the template's palette) is passed to `draw` too, so the 3D can follow it, for example the page color as the background.
- Numbers the markup and the scene both need (a sidebar width, a header height in mm) go in `layout.grid` (as the seeds do), and `scene.js` reads them from `variables.layout`. The CSS reads the same variables, so drawn shapes line up with HTML boxes.
- When a setting changes the size of a box that holds a picture (a header height, a foot height), the picture must follow it, or `contain` leaves empty bands. Give that spot's `width` or `height` as a function of the settings, at the same pixels per mm, as Horizon's cover does: `height: ({ variables }) => ...`. See scene-contract.md.

## Budgets

- `scene.js` at most 64 KB. The whole bake (every spot) must finish in 20 seconds; aim for under 2. A seed's scene copied unchanged keeps the seeds' longer limit (30 seconds); once you change it, it has 20 seconds, so an edited copy of a heavy seed (Hologrid) may need simplifying (smaller pictures, fewer loop steps in a shader, less noise).
- All pictures together at most 700 KB at save. The CV prints without its 3D if a later settings change pushes the total over 900 KB.
- Use `jpeg` for big or full-page pictures and `png` only for small ones that need transparency. Smooth gradients compress well; noise and grain do not.
- Only `three` is available (the `THREE` passed to `draw`). No network, no image files, no fonts. In the editor the user's browser draws `scene.js` inside a Web Worker, so it must not use `document`, `window` or other DOM APIs (for a canvas texture use `new OffscreenCanvas(w, h)`). The seeds draw only with geometry and shaders; do the same.
- Memory is limited too: a scene that takes too much is stopped.
- Keep geometry modest: software rendering is slow. The seeds put detail in a fragment shader on one or a few planes, or in meshes of some hundreds of triangles per layer.
- Never use `Math.random`, `Date.now` or the clock. Use a seeded random (a small function from a fixed seed, as Horizon does), so the same settings always give the same picture and the editor view matches the PDF.

## PDF pitfalls of 3D designs

These are about the HTML around the 3D.

- No stacked `text-shadow`: it duplicates the text in the PDF. A glow comes from the picture, not from the text.
- Heading `letter-spacing` at most `0.02em`: wider extracts as "S K I L L S".
- Give the name and the main text stacking contexts (`position: relative; z-index`), in reading order, so the name extracts first.
- Narrow columns must wrap between words, not inside them.
- On dark designs, put the page color on `.cv-container` and on `html`, so the last page and its edges match.
- No `box-shadow` on images: PDF viewers draw it as a gray frame.
- Keep contrast: text sits on the calm part of the picture. Check the preview in grayscale terms, as in template-design.

## References

- `/skills/template-3d/references/scene-contract.md`: the exact module shape, a small working scene with its markup and CSS, the spot fields, how pictures are injected, the limits, and each check failure with its fix.
- `/skills/template-3d/references/layout-patterns.md`: full-page cover, strip and foot (Cosmos), the editor's page gap, `--cv-fill-last-page`, the mm camera, and the header band (Horizon).
