import { georgiaIsCountry, namesGeorgia } from './georgia.util';

describe('namesGeorgia', () => {
  it.each([
    ['Georgia', true],
    [' GEORGIA ', true],
    ['georgia.', true],
    ['Georgian', false],
    ['GE', false],
    ['GA', false],
  ])('reads %p as Georgia: %p', (place, expected) => {
    expect(namesGeorgia(place)).toBe(expected);
  });
});

describe('georgiaIsCountry', () => {
  it.each<[string, string | undefined]>([
    ['Georgia', undefined],
    ['Remote - Georgia', undefined],
    ['Tbilisi, Georgia', 'Tbilisi'],
    ['Batumi, Georgia', 'Batumi'],
    ['Armenia, Georgia', 'Armenia'],
    ['EMEA, Georgia', 'EMEA'],
  ])('reads %p as the country', (text, previous) => {
    expect(georgiaIsCountry(text, previous)).toBe(true);
  });

  it.each<[string, string | undefined]>([
    ['Atlanta, Georgia, United States', 'Atlanta'],
    ['Atlanta, Georgia, USA', 'Atlanta'],
    ['Georgia, US', undefined],
    ['Savannah, Georgia (U.S.)', 'Savannah'],
    ['Georgia; United States of America', undefined],
  ])('reads %p as the US state', (text, previous) => {
    expect(georgiaIsCountry(text, previous)).toBe(false);
  });

  it.each<[string, string]>([
    ['Atlanta, Georgia', 'Atlanta'],
    ['Savannah, Georgia', 'Savannah'],
    ['GA, Georgia', 'GA'],
  ])(
    'reads %p, a city then Georgia with no country named, as neither',
    (text, previous) => {
      expect(georgiaIsCountry(text, previous)).toBe(false);
    },
  );

  it('does not take the word "us" for the United States', () => {
    expect(georgiaIsCountry('Join us in Georgia', undefined)).toBe(true);
  });
});
