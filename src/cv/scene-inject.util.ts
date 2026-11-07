const DATA_PNG = 'data:image/png;base64,';

/**
 * Puts each baked picture into the element marked data-scene="<name>": an
 * <img> right after that element's opening tag. This runs on the composed
 * Handlebars source, so it is a plain scan of opening tags (their attributes
 * hold no `<` or `>`), not an HTML parse. A name with no picture, or a picture
 * that is not a PNG data URL, leaves the element as it was.
 */
export function injectScenes(
  html: string,
  images: Record<string, string>,
): string {
  return html.replace(
    /<[a-zA-Z][^<>]*?\sdata-scene="([^"]*)"[^<>]*>/g,
    (tag, name: string) => {
      const url = Object.hasOwn(images, name) ? images[name] : undefined;
      if (typeof url !== 'string' || !url.startsWith(DATA_PNG)) return tag;
      return `${tag}<img class="cv-scene" alt="" src="${url}" style="display:block;width:100%;height:100%;object-fit:contain">`;
    },
  );
}
