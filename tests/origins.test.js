import { describe, expect, it } from 'vitest';
import { parseOrigins } from '../src/config.js';

describe('parseOrigins', () => {
  it('normaliza barras finales, rutas, mayúsculas y espacios', () => {
    expect(parseOrigins('https://Gentree-24g.pages.dev/')).toEqual(['https://gentree-24g.pages.dev']);
    expect(parseOrigins(' https://gentree-24g.pages.dev/login , http://localhost:5173 ')).toEqual([
      'https://gentree-24g.pages.dev',
      'http://localhost:5173',
    ]);
    expect(parseOrigins('"https://gentree-24g.pages.dev"')).toEqual(['https://gentree-24g.pages.dev']);
  });
});
