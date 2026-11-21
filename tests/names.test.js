import { describe, expect, it } from 'vitest';
import { fullName, splitFullName, suggestSurnames } from '../src/utils/names.js';

describe('splitFullName', () => {
  it.each([
    ['Ana', ['Ana', '', '']],
    ['Ana García', ['Ana', 'García', '']],
    ['Ana García López', ['Ana', 'García', 'López']],
    ['María José García López', ['María José', 'García', 'López']],
    ['Juan de la Fuente', ['Juan', 'de la Fuente', '']],
    ['Juan de la Fuente Ruiz', ['Juan', 'de la Fuente', 'Ruiz']],
    ['Pedro García del Río', ['Pedro', 'García', 'del Río']],
    ['  Luis   Martín  ', ['Luis', 'Martín', '']],
  ])('%s', (input, [name, s1, s2]) => {
    expect(splitFullName(input)).toEqual({ name, firstSurname: s1, secondSurname: s2 });
  });
});

describe('suggestSurnames', () => {
  const ana = { firstSurname: 'García', secondSurname: 'López' };
  it('hijo: primer apellido de cada progenitor', () => {
    expect(suggestSurnames({ relation: 'child', relative: ana, otherParent: { firstSurname: 'Ruiz' } })).toEqual({ firstSurname: 'García', secondSurname: 'Ruiz' });
    expect(suggestSurnames({ relation: 'child', relative: ana })).toEqual({ firstSurname: 'García', secondSurname: '' });
  });
  it('hermano: los mismos apellidos', () => {
    expect(suggestSurnames({ relation: 'sibling', relative: ana })).toEqual(ana);
  });
  it('progenitor: el apellido que aún no aporta nadie', () => {
    expect(suggestSurnames({ relation: 'parent', relative: ana, parents: [] }).firstSurname).toBe('García');
    expect(suggestSurnames({ relation: 'parent', relative: ana, parents: [{ firstSurname: 'García' }] }).firstSurname).toBe('López');
    expect(suggestSurnames({ relation: 'parent', relative: ana, parents: [{ firstSurname: 'garcía' }, { firstSurname: 'López' }] }).firstSurname).toBe('');
  });
  it('pareja: sin herencia', () => {
    expect(suggestSurnames({ relation: 'partner', relative: ana })).toEqual({ firstSurname: '', secondSurname: '' });
  });
  it('fullName', () => {
    expect(fullName({ name: 'Ana', first_surname: 'García', second_surname: '' })).toBe('Ana García');
  });
});

describe('suggestSurnames con sexo', () => {
  const ana = { firstSurname: 'García', secondSurname: 'López', sex: 'female' };
  it('progenitor: padre → primer apellido, madre → segundo', () => {
    expect(suggestSurnames({ relation: 'parent', relative: ana, sex: 'male' }).firstSurname).toBe('García');
    expect(suggestSurnames({ relation: 'parent', relative: ana, sex: 'female' }).firstSurname).toBe('López');
    expect(suggestSurnames({ relation: 'parent', relative: ana, sex: 'other', parents: [{ firstSurname: 'García' }] }).firstSurname).toBe('López');
  });
  it('hijo: primero el apellido del padre aunque se añada desde la madre', () => {
    expect(suggestSurnames({ relation: 'child', relative: ana, otherParent: { firstSurname: 'Ruiz', sex: 'male' } })).toEqual({ firstSurname: 'Ruiz', secondSurname: 'García' });
    expect(suggestSurnames({ relation: 'child', relative: { ...ana, sex: null }, otherParent: { firstSurname: 'Ruiz' } })).toEqual({ firstSurname: 'García', secondSurname: 'Ruiz' });
  });
});
