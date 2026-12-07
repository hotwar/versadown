export interface DownloadDirectorySettings {
  downloadDirectory: string;
  lastDownloadDirectory?: string;
  useLastDownloadDirectory?: boolean;
}

/** Default shared by every UI entry; a task's explicit selection still wins. */
export function effectiveDownloadDirectory(settings: DownloadDirectorySettings): string {
  return (settings.useLastDownloadDirectory && settings.lastDownloadDirectory?.trim())
    || settings.downloadDirectory.trim();
}

/** Only remember successfully submitted destinations, preserving the fixed default. */
export function settingsWithRememberedDirectory<T extends DownloadDirectorySettings>(
  settings: T,
  usedDirectory?: string,
): T | null {
  const directory = usedDirectory?.trim();
  if (!directory || directory === settings.lastDownloadDirectory?.trim()) return null;
  return { ...settings, lastDownloadDirectory: directory };
}
