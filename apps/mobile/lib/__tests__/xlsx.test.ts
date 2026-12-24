import { strFromU8, unzipSync } from 'fflate';

import { buildXlsx } from '../xlsx';

const open = (...args: Parameters<typeof buildXlsx>) => {
  const files = unzipSync(buildXlsx(...args));
  return (path: string) => strFromU8(files[path]!);
};

it('writes one worksheet per sheet, with numbers as numbers and text as text', () => {
  const read = open([
    { name: 'Ventas', rows: [['Producto', 'Total'], ['Café', 12.5]] },
    { name: 'Inventario', rows: [['Arroz', -3]] },
  ]);
  expect(read('xl/workbook.xml')).toContain('<sheet name="Ventas" sheetId="1" r:id="rId1"/><sheet name="Inventario" sheetId="2" r:id="rId2"/>');
  expect(read('xl/worksheets/sheet1.xml')).toContain(
    '<row r="2"><c r="A2" t="inlineStr"><is><t xml:space="preserve">Café</t></is></c><c r="B2"><v>12.5</v></c></row>',
  );
  expect(read('xl/worksheets/sheet2.xml')).toContain('<c r="B1"><v>-3</v></c>');
  expect(read('[Content_Types].xml')).toContain('/xl/worksheets/sheet2.xml');
});

it('keeps a text that looks like markup or a formula as plain text', () => {
  const sheet = open([{ name: 'A', rows: [['<b>&"x"</b>', '=1+1', 'a\u0000b']] }])('xl/worksheets/sheet1.xml');
  expect(sheet).toContain('&lt;b&gt;&amp;&quot;x&quot;&lt;/b&gt;');
  expect(sheet).toContain('<t xml:space="preserve">=1+1</t>');
  expect(sheet).not.toContain('<f>');
  expect(sheet).toContain('>ab<');
});

it('names the columns after Z and leaves a number that is not finite empty', () => {
  const sheet = open([{ name: 'A', rows: [[...Array.from({ length: 27 }, (_, i) => i), NaN]] }])('xl/worksheets/sheet1.xml');
  expect(sheet).toContain('<c r="Z1"><v>25</v></c><c r="AA1"><v>26</v></c></row>');
});

it('makes a sheet name that Excel accepts', () => {
  expect(open([{ name: 'Entradas: 1/12 [una descripción muy larga]', rows: [] }])('xl/workbook.xml')).toContain('name="Entradas  1 12  una descripción"');
});
