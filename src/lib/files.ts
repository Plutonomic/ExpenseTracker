import { Capacitor } from '@capacitor/core';

export interface SavedFile {
  /** Where it was saved, for showing to the user. */
  location: string;
  /** Native file URI (Android) for sharing / opening. */
  uri?: string;
}

const XLSX_MIME = 'application/vnd.openxmlformats-officedocument.spreadsheetml.sheet';
export const mimeFor = (name: string) => (name.endsWith('.csv') ? 'text/csv' : XLSX_MIME);

function blobToBase64(blob: Blob): Promise<string> {
  return new Promise((resolve, reject) => {
    const r = new FileReader();
    r.onload = () => resolve(String(r.result).split(',')[1] ?? '');
    r.onerror = () => reject(r.error);
    r.readAsDataURL(blob);
  });
}

/**
 * Save a file. Android: Documents/ExpenseTracker (falls back to app storage);
 * browser: a normal download.
 */
export async function saveFile(blob: Blob, name: string): Promise<SavedFile> {
  if (!Capacitor.isNativePlatform()) {
    const url = URL.createObjectURL(blob);
    const a = Object.assign(document.createElement('a'), { href: url, download: name });
    document.body.append(a);
    a.click();
    a.remove();
    setTimeout(() => URL.revokeObjectURL(url), 10_000);
    return { location: 'Downloads' };
  }
  const { Filesystem, Directory } = await import('@capacitor/filesystem');
  const data = await blobToBase64(blob);
  const path = `ExpenseTracker/${name}`;
  try {
    const r = await Filesystem.writeFile({ path, data, directory: Directory.Documents, recursive: true });
    return { location: `Documents/${path}`, uri: r.uri };
  } catch {
    // Some Android versions block public Documents: keep a private copy; sharing still works.
    const r = await Filesystem.writeFile({ path, data, directory: Directory.Data, recursive: true });
    return { location: 'app storage (use Share to send it)', uri: r.uri };
  }
}

/** Open the Android share sheet (Excel, Sheets, Drive, WhatsApp, …). */
export async function shareFile(file: SavedFile, title: string): Promise<void> {
  if (!Capacitor.isNativePlatform() || !file.uri) return;
  const { Share } = await import('@capacitor/share');
  await Share.share({ title, files: [file.uri], dialogTitle: title });
}

export const canShare = () => Capacitor.isNativePlatform();
