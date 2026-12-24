import { describe, expect, it } from 'vitest';
import { fuzzyMatch, searchCommands } from '../command-search';

const items = [
  { href: '/', label: 'Inicio', group: 'Ir a' },
  { href: '/auditoria', label: 'Auditoría', group: 'Ir a' },
  { href: '/inventario', label: 'Inventario', group: 'Ir a' },
  { href: '/inventario/entradas/nueva', label: 'Registrar entrada', group: 'Acciones' },
];

describe('fuzzyMatch', () => {
  it('ignores accents and case, and reports the positions in the original text', () => {
    expect(fuzzyMatch('AUDITORIA', 'Auditoría')?.hits).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8]);
  });

  it('matches a subsequence in order and rejects anything else', () => {
    expect(fuzzyMatch('ren', 'Registrar entrada')).not.toBeNull();
    expect(fuzzyMatch('xyz', 'Registrar entrada')).toBeNull();
  });

  it('prefers the whole query at a word start over the same letters elsewhere', () => {
    expect(fuzzyMatch('ent', 'Registrar entrada')!.hits).toEqual([10, 11, 12]);
    expect(fuzzyMatch('ent', 'Registrar entrada')!.score).toBeGreaterThan(fuzzyMatch('ent', 'Inventario')!.score);
  });
});

describe('searchCommands', () => {
  it('keeps the given order and groups without a query, numbering the rows in keyboard order', () => {
    const groups = searchCommands(items, '');
    expect(groups.map((g) => g.name)).toEqual(['Ir a', 'Acciones']);
    expect(groups.flatMap((g) => g.rows.map((r) => r.index))).toEqual([0, 1, 2, 3]);
    expect(groups[0]!.rows[0]!.item.label).toBe('Inicio');
  });

  it('returns only the matching commands', () => {
    expect(searchCommands(items, 'audi').flatMap((g) => g.rows.map((r) => r.item.href))).toEqual(['/auditoria']);
    expect(searchCommands(items, 'zzz')).toEqual([]);
  });
});
