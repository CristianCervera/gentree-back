import { describe, expect, it } from 'vitest';
import { parseCloudinaryUrl } from '../src/utils/cloudinaryUrl.js';

const GOOD = 'cloudinary://123456789012345:AbC-dEf_123@micloud';

describe('parseCloudinaryUrl', () => {
  it('acepta el valor correcto y vacío', () => {
    expect(parseCloudinaryUrl(GOOD)).toEqual({ url: GOOD });
    expect(parseCloudinaryUrl('')).toEqual({ url: '' });
    expect(parseCloudinaryUrl(undefined)).toEqual({ url: '' });
  });

  it('corrige prefijo, comillas, espacios e invisibles copiados del panel', () => {
    expect(parseCloudinaryUrl(`CLOUDINARY_URL=${GOOD}`).url).toBe(GOOD);
    expect(parseCloudinaryUrl(`  CLOUDINARY_URL = "${GOOD}"  `).url).toBe(GOOD);
    expect(parseCloudinaryUrl(`export CLOUDINARY_URL='${GOOD}'`).url).toBe(GOOD);
    expect(parseCloudinaryUrl('cloudinary://123456789012345:​AbC-dEf_123@micloud﻿').url).toBe(GOOD);
    expect(parseCloudinaryUrl('cloudinary://123456789012345 : AbC-dEf_123\n@micloud/').url).toBe(GOOD);
    expect(parseCloudinaryUrl('Cloudinary://123456789012345:AbC-dEf_123@micloud').url).toBe(GOOD);
  });

  it('explica qué parte falla sin mostrar el secreto', () => {
    expect(parseCloudinaryUrl('https://cloudinary.com').error).toMatch(/cloudinary:\/\//);
    expect(parseCloudinaryUrl('cloudinary://<your_api_key>:<your_api_secret>@micloud').error).toMatch(/marcadores/);
    expect(parseCloudinaryUrl('cloudinary://123:secreto').error).toMatch(/@<cloud_name>/);
    expect(parseCloudinaryUrl('cloudinary://123@micloud').error).toMatch(/api_secret/);
    expect(parseCloudinaryUrl('cloudinary://abc:secreto@micloud').error).toMatch(/solo números/);
    const err = parseCloudinaryUrl('cloudinary://abc:SECRETO-NO-MOSTRAR@micloud').error;
    expect(err).not.toContain('SECRETO');
  });
});
