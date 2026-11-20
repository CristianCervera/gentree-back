import { describe, expect, it } from 'vitest';
import { parseCloudinaryUrl } from '../src/utils/cloudinaryUrl.js';

const GOOD = 'cloudinary://123456789012345:AbC-dEf_123@micloud';

describe('parseCloudinaryUrl', () => {
  it('acepta el valor correcto y vacío', () => {
    expect(parseCloudinaryUrl(GOOD)).toEqual({ url: GOOD });
    expect(parseCloudinaryUrl('')).toEqual({ url: '' });
    expect(parseCloudinaryUrl(undefined)).toEqual({ url: '' });
  });

  it('corrige prefijo, comillas y espacios copiados del panel', () => {
    expect(parseCloudinaryUrl(`CLOUDINARY_URL=${GOOD}`).url).toBe(GOOD);
    expect(parseCloudinaryUrl(`  CLOUDINARY_URL = "${GOOD}"  `).url).toBe(GOOD);
    expect(parseCloudinaryUrl(`export CLOUDINARY_URL='${GOOD}'`).url).toBe(GOOD);
  });

  it('explica los errores que no tienen arreglo', () => {
    expect(parseCloudinaryUrl('https://cloudinary.com').error).toMatch(/cloudinary:\/\//);
    expect(parseCloudinaryUrl('CLOUDINARY_URL=cloudinary://<your_api_key>:<your_api_secret>@micloud').error).toMatch(/marcadores/);
    expect(parseCloudinaryUrl('cloudinary://solo-key@micloud').error).toMatch(/formato/);
  });
});
