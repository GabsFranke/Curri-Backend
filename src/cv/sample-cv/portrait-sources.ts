/**
 * Where each persona's photo comes from: an Unsplash photo, free to use
 * commercially without credit under the Unsplash License
 * (https://unsplash.com/license). `npm run personas:photos` downloads them
 * from Unsplash's image CDN (no key needed) and writes
 * cv/assets/personas/<persona>.webp. To change a photo, change its entry here
 * and run it with `--only <persona> --force`.
 */
export interface PortraitSource {
  /** The persona's id. */
  persona: string;
  /** The photo's page on Unsplash. */
  page: string;
  /** The photo on Unsplash's CDN (its `urls.raw`). */
  image: string;
  /** Who took it, for the record; the licence asks for no credit. */
  photographer: string;
  /**
   * Where the 480 by 600 crop sits in the photo, as fractions of its width
   * and height: the crop's centre (x, y) and its height (h). Without it the
   * crop is the largest 4:5 area around what sharp finds most salient.
   */
  crop?: { x: number; y: number; h: number };
}

export const PORTRAIT_SOURCES: readonly PortraitSource[] = [
  {
    persona: 'maya-chen',
    page: 'https://unsplash.com/photos/a-woman-standing-in-front-of-a-gray-background-qZAcEkDWvcc',
    image:
      'https://images.unsplash.com/photo-1731335213287-d902c76d0ec1?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTV8fGFzaWFuJTIwd29tYW4lMjBoZWFkc2hvdCUyMGJsYXplcnxlbnwxfDF8fHwxNzk0MDg0MzMzfDA',
    photographer: 'TRAN NHU TUAN',
    crop: { x: 0.5, y: 0.27, h: 0.55 },
  },
  {
    persona: 'amara-nwosu',
    page: 'https://unsplash.com/photos/a-woman-wearing-a-white-coat-and-a-stethoscope-TPT4pevJEmQ',
    image:
      'https://images.unsplash.com/photo-1678695972687-033fa0bdbac9?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MXx8YmxhY2slMjB3b21hbiUyMG51cnNlJTIwcG9ydHJhaXR8ZW58MXwxfHx8MTc5NDA4NDM2NXww',
    photographer: 'Ato Aikins',
    crop: { x: 0.45, y: 0.27, h: 0.52 },
  },
  {
    persona: 'chloe-dubois',
    page: 'https://unsplash.com/photos/a-woman-with-long-brown-hair-and-blue-eyes-DAVi-fYTsXM',
    image:
      'https://images.unsplash.com/photo-1767611033966-f5f7b9b348d7?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTB8fHlvdW5nJTIwd29tYW4lMjBoZWFkc2hvdCUyMGJyb3duJTIwaGFpcnxlbnwxfDF8fHwxNzk0MDg0MzgzfDA',
    photographer: 'Margaret Young',
  },
  {
    persona: 'daniel-okafor',
    page: 'https://unsplash.com/photos/a-man-with-a-smile-on-his-face-hlv9wD0yT5Q',
    image:
      'https://images.unsplash.com/photo-1679476819592-3e233227fd83?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTd8fGJsYWNrJTIwbWFuJTIwaGVhZHNob3QlMjBzbWlsaW5nfGVufDF8MXx8fDE3OTQwODQ0MDR8MA',
    photographer: '150 Billi',
  },
  {
    persona: 'james-whitfield',
    page: 'https://unsplash.com/photos/a-smiling-man-in-a-blue-sweatshirt-stands-in-front-of-a-door--XJJY5s3jek',
    image:
      'https://images.unsplash.com/photo-1731341870326-20f596a0966c?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTJ8fG1pZGRsZSUyMGFnZWQlMjBtYW4lMjBoZWFkc2hvdCUyMHN3ZWF0ZXJ8ZW58MXwxfHx8MTc5NDA4NDQyNnww',
    photographer: 'Samuel Yongbo Kwon',
  },
  {
    persona: 'ahmed-hassan',
    page: 'https://unsplash.com/photos/man-wearing-gray-blazer-G3ZAhAJ2ojc',
    image:
      'https://images.unsplash.com/photo-1559718062-361155fad299?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MXx8bWlkZGxlJTIwZWFzdGVybiUyMG1hbiUyMHN1aXQlMjBzbWlsaW5nfGVufDF8MXx8fDE3OTQwODUwMjR8MA',
    photographer: 'itay verchik',
    crop: { x: 0.45, y: 0.28, h: 0.5 },
  },
  {
    persona: 'sofia-martinez',
    page: 'https://unsplash.com/photos/a-woman-sitting-at-a-desk-with-a-laptop-computer-5SAUtrUsuBs',
    image:
      'https://images.unsplash.com/photo-1734456611474-13245d164868?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8NHx8bGF0aW5hJTIwd29tYW4lMjBoZWFkc2hvdCUyMGJsYXplcnxlbnwxfDF8fHwxNzk0MDg0NDcyfDA',
    photographer: 'Dana Hatch',
  },
  {
    persona: 'isabella-rossi',
    page: 'https://unsplash.com/photos/smiling-woman-in-a-blazer-and-glasses-Ea0drQ9iU94',
    image:
      'https://images.unsplash.com/photo-1750390200217-628bdc2d7651?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Mnx8d29tYW4lMjBnbGFzc2VzJTIwaGVhZHNob3QlMjBibGF6ZXJ8ZW58MXwxfHx8MTc5NDA4NDQ4OXww',
    photographer: 'ZEELOOL Glasses',
    crop: { x: 0.52, y: 0.43, h: 0.55 },
  },
  {
    persona: 'rachel-goldberg',
    page: 'https://unsplash.com/photos/mature-woman-in-denim-suit-sitting-in-a-wicker-chair-WpY9Bh0vTDU',
    image:
      'https://images.unsplash.com/photo-1780733058439-b8952315e59c?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8NHx8d29tYW4lMjBnbGFzc2VzJTIwaGVhZHNob3QlMjBibGF6ZXJ8ZW58MXwxfHx8MTc5NDA4NDQ4OXww',
    photographer: 'Md Ishak Rahman',
    crop: { x: 0.45, y: 0.34, h: 0.42 },
  },
  {
    persona: 'arjun-mehta',
    page: 'https://unsplash.com/photos/a-man-with-a-beard-wearing-a-blue-shirt-iwcsryOv4TQ',
    image:
      'https://images.unsplash.com/photo-1639616239698-07bf54351e5d?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTJ8fGluZGlhbiUyMG1hbiUyMGhlYWRzaG90JTIwYmVhcmR8ZW58MXwxfHx8MTc5NDA4NDUyNXww',
    photographer: 'Levi Meir Clancy',
  },
  {
    persona: 'kenji-watanabe',
    page: 'https://unsplash.com/photos/a-man-in-a-black-shirt-is-posing-for-a-picture-GVXtwzW_9lg',
    image:
      'https://images.unsplash.com/photo-1723516138229-e9e9904d67ac?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8NHx8YXNpYW4lMjBtYW4lMjBoZWFkc2hvdCUyMHByb2Zlc3Npb25hbCUyMHNtaWxpbmd8ZW58MXwxfHx8MTc5NDA4NTcwOXww',
    photographer: 'Dani Firdaus',
  },
  {
    persona: 'mateo-silva',
    page: 'https://unsplash.com/photos/man-wearing-henley-top-portrait-7YVZYZeITc8',
    image:
      'https://images.unsplash.com/photo-1500648767791-00dcc994a43e?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8M3x8bGF0aW5vJTIwbWFuJTIwaGVhZHNob3QlMjBzbWlsaW5nfGVufDF8MXx8fDE3OTQwODQ1Njd8MA',
    photographer: 'Jurica Koletić',
  },
  {
    persona: 'emily-johansson',
    page: 'https://unsplash.com/photos/a-young-woman-with-blonde-hair-smiles-ij6JGuYzCd4',
    image:
      'https://images.unsplash.com/photo-1764971591006-b6eb67a8f0cb?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8M3x8YmxvbmRlJTIwd29tYW4lMjBoZWFkc2hvdCUyMHByb2Zlc3Npb25hbHxlbnwxfDF8fHwxNzk0MDg0NTg2fDA',
    photographer: 'Devin Santiago',
  },
  {
    persona: 'fatima-al-sayed',
    page: 'https://unsplash.com/photos/woman-wearing-white-dress-and-white-hijab-scarf-7ncPcGL60-s',
    image:
      'https://images.unsplash.com/photo-1545266241-3516e2a6e016?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Mnx8aGlqYWIlMjB3b21hbiUyMGhlYWRzaG90JTIwcHJvZmVzc2lvbmFsfGVufDF8MXx8fDE3OTQwODQ2MDZ8MA',
    photographer: 'Damon Zaidmus',
  },
  {
    persona: 'aisha-bello',
    page: 'https://unsplash.com/photos/smiling-woman-in-black-and-white-checkered-dress-shirt-GGaEKGbhjpM',
    image:
      'https://images.unsplash.com/photo-1581341038810-5a2fa5b18f6e?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTh8fGJsYWNrJTIwd29tYW4lMjBoZWFkc2hvdCUyMGJsYXplciUyMGN1cmx5JTIwaGFpcnxlbnwxfDF8fHwxNzk0MDg0NjI0fDA',
    photographer: 'Justin Essah',
  },
  {
    persona: 'marcus-reed',
    page: 'https://unsplash.com/photos/man-in-black-suit-jacket-0OczC2-oFsA',
    image:
      'https://images.unsplash.com/photo-1588178454780-441fa5b99fa5?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Mnx8YmxhY2slMjBidXNpbmVzc21hbiUyMGhlYWRzaG90JTIwc3VpdHxlbnwxfDF8fHwxNzk0MDg0NjQ1fDA',
    photographer: 'tekimax',
  },
  {
    persona: 'noah-bennett',
    page: 'https://unsplash.com/photos/man-in-gray-polo-shirt-smiling-QuwQYDBI6sI',
    image:
      'https://images.unsplash.com/photo-1611608822772-43a28a830759?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTR8fHlvdW5nJTIwbWFuJTIwaGVhZHNob3QlMjBibG9uZCUyMGNhc3VhbHxlbnwxfDF8fHwxNzk0MDg0NjY0fDA',
    photographer: 'Derick McKinney',
  },
  {
    persona: 'liam-oconnor',
    page: 'https://unsplash.com/photos/a-smiling-man-with-a-beard-poses-for-a-photo-qqHh6go1i4s',
    image:
      'https://images.unsplash.com/photo-1586446470790-c09159825ab6?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTl8fGhpc3BhbmljJTIwbWFuJTIwaGVhZHNob3QlMjBiZWFyZHxlbnwxfDF8fHwxNzk0MDg0NzU5fDA',
    photographer: 'Lucas Almeida',
  },
  {
    persona: 'hana-sato',
    page: 'https://unsplash.com/photos/a-man-in-a-suit-WKzmQwMxrN8',
    image:
      'https://images.unsplash.com/photo-1665224751641-8ea911ca2267?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTV8fGphcGFuZXNlJTIwd29tYW4lMjBoZWFkc2hvdCUyMHByb2Zlc3Npb25hbHxlbnwxfDF8fHwxNzk0MDg0NzA4fDA',
    photographer: 'Ky Nang',
    crop: { x: 0.46, y: 0.28, h: 0.42 },
  },
  {
    persona: 'grace-kim',
    page: 'https://unsplash.com/photos/smiling-woman-in-white-striped-shirt-_HQKuU5qxA4',
    image:
      'https://images.unsplash.com/photo-1791011708723-0a044276ec5a?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MjR8fGtvcmVhbiUyMHdvbWFuJTIwaGVhZHNob3QlMjBzbWlsaW5nfGVufDF8MXx8fDE3OTQwODQ3MjJ8MA',
    photographer: 'Nguyen Phuc Hau',
  },
  {
    persona: 'mei-lin-wong',
    page: 'https://unsplash.com/photos/a-woman-in-a-red-dress-and-a-black-jacket-zG2-oTsMyo8',
    image:
      'https://images.unsplash.com/photo-1650546320700-f19f2d9c23c8?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTJ8fG1hdHVyZSUyMGFzaWFuJTIwYnVzaW5lc3N3b21hbiUyMGhlYWRzaG90fGVufDF8MXx8fDE3OTQwODQ3MzR8MA',
    photographer: 'SYLE STUDIO',
    crop: { x: 0.52, y: 0.26, h: 0.5 },
  },
  {
    persona: 'lucas-oliveira',
    page: 'https://unsplash.com/photos/a-man-with-a-goatee-smiles-at-the-camera-72TE8cWKXRY',
    image:
      'https://images.unsplash.com/photo-1695927621677-ec96e048dce2?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Mnx8YnJhemlsaWFuJTIwbWFuJTIwaGVhZHNob3QlMjBzbWlsaW5nfGVufDF8MXx8fDE3OTQwODQ3NDB8MA',
    photographer: 'Wellington Ferreira',
  },
  {
    persona: 'diego-hernandez',
    page: 'https://unsplash.com/photos/smiling-man-in-black-suit-MV9bnEf7n-M',
    image:
      'https://images.unsplash.com/photo-1793059669142-dc1076039819?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTR8fGhpc3BhbmljJTIwbWFuJTIwaGVhZHNob3QlMjBiZWFyZHxlbnwxfDF8fHwxNzk0MDg0NzU5fDA',
    photographer: 'Ernest Flowers',
  },
  {
    persona: 'ethan-brooks',
    page: 'https://unsplash.com/photos/man-in-blue-denim-button-up-jacket-wearing-black-framed-eyeglasses-IVXoVHXqVCY',
    image:
      'https://images.unsplash.com/photo-1591258739299-5b65d5cbb235?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8OHx8bWFuJTIwZ2xhc3NlcyUyMGhlYWRzaG90fGVufDF8MXx8fDE3OTQwODQ3NzN8MA',
    photographer: 'LOGAN WEAVER | @LGNWVR',
  },
  {
    persona: 'priya-nair',
    page: 'https://unsplash.com/photos/smiling-woman-wearing-black-cardigan-N_HzomQQ6bc',
    image:
      'https://images.unsplash.com/photo-1573497019707-1c04de26e58c?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8NHx8aW5kaWFuJTIwd29tYW4lMjBoZWFkc2hvdCUyMHByb2Zlc3Npb25hbHxlbnwxfDF8fHwxNzk0MDg0NzkyfDA',
    photographer: 'Christina @ wocintechchat.com M',
  },
  {
    persona: 'olivia-thompson',
    page: 'https://unsplash.com/photos/a-woman-in-a-red-shirt-and-black-jacket-OswNOXPNU1k',
    image:
      'https://images.unsplash.com/photo-1652471949169-9c587e8898cd?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8NXx8YnVzaW5lc3N3b21hbiUyMGhlYWRzaG90JTIwYmxhY2slMjBibGF6ZXJ8ZW58MXwxfHx8MTc5NDA4NDgwOXww',
    photographer: 'Tony Luginsland',
    crop: { x: 0.42, y: 0.32, h: 0.55 },
  },
  {
    persona: 'zara-ahmed',
    page: 'https://unsplash.com/photos/a-woman-with-a-smile-on-her-face-_AnaameC3ko',
    image:
      'https://images.unsplash.com/photo-1637457511475-dbd940671c69?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MjR8fHNvdXRoJTIwYXNpYW4lMjB3b21hbiUyMGhlYWRzaG90JTIwc21pbGluZ3xlbnwxfDF8fHwxNzk0MDg0ODIyfDA',
    photographer: 'Jabari Timothy',
  },
  {
    persona: 'thomas-weber',
    page: 'https://unsplash.com/photos/smiling-man-in-black-t-shirt-0pDEAsCT0Oo',
    image:
      'https://images.unsplash.com/photo-1791573454554-97062d350ab0?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Nnx8bWFuJTIwaGVhZHNob3QlMjBwcm9mZXNzaW9uYWx8ZW58MXwxfHx8MTc5NDA4NDgzNHww',
    photographer: 'Ernest Flowers',
  },
  {
    persona: 'samuel-mensah',
    page: 'https://unsplash.com/photos/man-in-gray-crew-neck-shirt-wearing-black-framed-eyeglasses-0Cn6etRC7mg',
    image:
      'https://images.unsplash.com/photo-1600630242764-41cf7d951ac4?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8MTB8fGFmcmljYW4lMjBtYW4lMjBoZWFkc2hvdCUyMGdsYXNzZXN8ZW58MXwxfHx8MTc5NDA4NDg0N3ww',
    photographer: 'Serge kalala',
  },
  {
    persona: 'robert-hayes',
    page: 'https://unsplash.com/photos/a-man-sitting-in-a-chair-with-his-hand-on-his-chin-JsGZQvd_jkQ',
    image:
      'https://images.unsplash.com/photo-1686434538579-4723a0cf2890?ixid=M3wxMTI2NjE1fDB8MXxzZWFyY2h8Nnx8c2VuaW9yJTIwbWFuJTIwaGVhZHNob3QlMjBncmV5JTIwaGFpciUyMHN1aXR8ZW58MXwxfHx8MTc5NDA4NDg2NXww',
    photographer: 'Humberto Chávez',
    crop: { x: 0.52, y: 0.37, h: 0.6 },
  },
];
