const PLACEHOLDER_SVG =
  '<svg xmlns="http://www.w3.org/2000/svg" width="400" height="500" viewBox="0 0 400 500">' +
  '<rect width="400" height="500" fill="#e5e7eb"/>' +
  '<circle cx="200" cy="190" r="85" fill="#9ca3af"/>' +
  '<path d="M40 500 C40 380 110 320 200 320 C290 320 360 380 360 500 Z" fill="#9ca3af"/>' +
  '</svg>';

/**
 * The picture a template shows in its photo spot when the user has none: a
 * neutral portrait silhouette. A PDF export is refused while it would print.
 */
export const PLACEHOLDER_PHOTO = `data:image/svg+xml;base64,${Buffer.from(
  PLACEHOLDER_SVG,
).toString('base64')}`;

/**
 * The portrait the gallery images (card and page images of a template) show in
 * a photo spot. For now the silhouette; a real image is a one-line change here.
 * Only gallery renders read it: the export refusal looks for PLACEHOLDER_PHOTO.
 */
export const SAMPLE_PORTRAIT = PLACEHOLDER_PHOTO;
