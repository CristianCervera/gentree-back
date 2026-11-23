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
  it('progenitor sin sexo: no se sugiere ningún apellido', () => {
    expect(suggestSurnames({ relation: 'parent', relative: ana })).toEqual({ firstSurname: '', secondSurname: '' });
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
    // La persona sin segundo apellido: la madre queda sin apellido sugerido
    expect(suggestSurnames({ relation: 'parent', relative: { firstSurname: 'García', secondSurname: '' }, sex: 'female' }).firstSurname).toBe('');
  });
  it('hijo: primero el apellido del padre aunque se añada desde la madre', () => {
    expect(suggestSurnames({ relation: 'child', relative: ana, otherParent: { firstSurname: 'Ruiz', sex: 'male' } })).toEqual({ firstSurname: 'Ruiz', secondSurname: 'García' });
    expect(suggestSurnames({ relation: 'child', relative: { ...ana, sex: null }, otherParent: { firstSurname: 'Ruiz' } })).toEqual({ firstSurname: 'García', secondSurname: 'Ruiz' });
  });
});

describe('apellidos de un hijo: primero el del padre y después el de la madre', () => {
  const pedro = { firstSurname: 'García', secondSurname: 'Martín', sex: 'male' };
  const ana = { firstSurname: 'López', secondSurname: 'Vidal', sex: 'female' };
  const child = (relative, otherParent) => suggestSurnames({ relation: 'child', relative, otherParent });
  it('da igual desde quién se cree', () => {
    expect(child(pedro, ana)).toEqual({ firstSurname: 'García', secondSurname: 'López' });
    expect(child(ana, pedro)).toEqual({ firstSurname: 'García', secondSurname: 'López' });
  });
  it('con un solo progenitor, su apellido va en su lugar', () => {
    expect(child(pedro)).toEqual({ firstSurname: 'García', secondSurname: '' });
    expect(child(ana)).toEqual({ firstSurname: '', secondSurname: 'López' });
  });
});
