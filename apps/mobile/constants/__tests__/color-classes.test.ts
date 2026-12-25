import { readdirSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

const ROOT = join(__dirname, '../..');
const TOKENS = new Set(
  [...readFileSync(join(ROOT, 'global.css'), 'utf8').matchAll(/--color-([a-z-]+):/g)].map((match) => match[1]),
);
/** Utilities of Tailwind that share the prefix of a colour, and its own colours. */
const BUILT_IN = /^(center|left|right|white|black|transparent|[lrtbxy](-\d+)?|(slate|gray|red|green|amber)(-\d+)?)$/;

function sources(folder: string): string[] {
  return readdirSync(join(ROOT, folder), { recursive: true, encoding: 'utf8' })
    .filter((file) => file.endsWith('.tsx'))
    .map((file) => join(folder, file));
}

// Tailwind 4 ignores a class without a token: the element just loses its colour, with no error.
it('every colour class has a token in global.css', () => {
  const unknown = [...sources('app'), ...sources('components')].flatMap((file) =>
    [...readFileSync(join(ROOT, file), 'utf8').matchAll(/(?<=[\s"'`:])(?:bg|text|border(?:-[lrtbxy])?)-([a-z]+(?:-[a-z0-9]+)*)(?=[\s"'`/])/g)]
      .filter(([, name]) => !TOKENS.has(name!) && !BUILT_IN.test(name!))
      .map(([className]) => `${file}: ${className}`),
  );

  expect(unknown).toEqual([]);
});
