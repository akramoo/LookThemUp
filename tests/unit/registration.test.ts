import { describe, expect, it } from 'vitest';
import { sirenOf } from '../../src/normalization/registration.js';

describe('sirenOf', () => {
  it.each([
    ['900000001', '900000001'],
    ['900 000 001', '900000001'],
    ['90000000100012', '900000001'], // SIRET
    ['9000000', undefined],
    ['Exemple Logiciel', undefined],
    ['', undefined],
  ])('%j is %j', (reference, expected) => {
    expect(sirenOf(reference)).toBe(expected);
  });
});
