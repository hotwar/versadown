import { describe, expect, it } from 'vitest';
import { effectiveDownloadDirectory, settingsWithRememberedDirectory } from './downloadDirectory';
const settings = { downloadDirectory: '/home/user/Downloads', lastDownloadDirectory: '/data/last', useLastDownloadDirectory: false, cloudUploadLimit: 3 };
describe('download directory policy', () => {
  it('keeps the fixed default when remembering a successfully submitted location', () => {
    expect(settingsWithRememberedDirectory(settings, ' /data/videos ')).toEqual({ ...settings, lastDownloadDirectory: '/data/videos' });
    expect(settings.downloadDirectory).toBe('/home/user/Downloads');
  });
  it('does not create an update for absent or unchanged recent locations', () => {
    expect(settingsWithRememberedDirectory(settings)).toBeNull();
    expect(settingsWithRememberedDirectory(settings, '  ')).toBeNull();
    expect(settingsWithRememberedDirectory(settings, ' /data/last ')).toBeNull();
  });
  it('selects the fixed or last location according to the explicit policy', () => {
    expect(effectiveDownloadDirectory(settings)).toBe('/home/user/Downloads');
    expect(effectiveDownloadDirectory({ ...settings, useLastDownloadDirectory: true })).toBe('/data/last');
    expect(effectiveDownloadDirectory({ ...settings, useLastDownloadDirectory: true, lastDownloadDirectory: '' })).toBe('/home/user/Downloads');
  });
});
