import { File, Paths } from 'expo-file-system';
import * as Sharing from 'expo-sharing';

import { buildXlsx, type Sheet } from './xlsx';

const XLSX_MIME =
  'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';

/** Arma un libro `.xlsx`, lo escribe en la caché y abre el share sheet nativo. */
export async function exportToExcel(filename: string, sheets: Sheet[]): Promise<void> {
  const file = new File(Paths.cache, filename);
  if (file.exists) {
    // Reexportar el mismo día pisaría un archivo previo con el mismo nombre.
    file.delete();
  }
  await file.write(buildXlsx(sheets));

  const canShare = await Sharing.isAvailableAsync();
  if (!canShare) {
    throw new Error('Compartir archivos no está disponible en este dispositivo.');
  }
  await Sharing.shareAsync(file.uri, {
    mimeType: XLSX_MIME,
    dialogTitle: 'Compartir reporte',
  });
}
