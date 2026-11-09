import type { BakedScenes } from './scene-bake-result.util';

// A full match, so nothing but a clean data URL is ever written into an attribute
const DATA_IMAGE = /^data:image\/(png|jpeg);base64,[A-Za-z0-9+/]+={0,2}$/;

/**
 * Puts each baked picture into the element marked data-scene="<name>". An
 * `img` spot gets an <img> right after the element's opening tag. A
 * `background` spot gets style="--scene:url(...)" on the opening tag itself and
 * no <img>; if that tag already has a style attribute it is left alone, since
 * a spot element must not carry its own inline style. This runs on the
 * composed Handlebars source, so it is a plain scan of opening tags (their
 * attributes hold no `<` or `>`), not an HTML parse. A name with no picture, or
 * a picture that is not a PNG or JPEG data URL, leaves the element as it was.
 */
export function injectScenes(html: string, images: BakedScenes): string {
  return html.replace(
    /<[a-zA-Z][^<>]*?\sdata-scene="([^"]*)"[^<>]*>/g,
    (tag, name: string) => {
      const scene = Object.hasOwn(images, name) ? images[name] : undefined;
      if (!scene || !DATA_IMAGE.test(scene.url)) return tag;
      if (scene.as === 'background') {
        if (/\sstyle\s*=/i.test(tag)) return tag;
        const end = /\s*\/?>$/.exec(tag)!;
        return `${tag.slice(0, end.index)} style="--scene:url(${scene.url})"${end[0]}`;
      }
      return `${tag}<img class="cv-scene" alt="" src="${scene.url}" style="display:block;width:100%;height:100%;object-fit:contain">`;
    },
  );
}
