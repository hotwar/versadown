import { t } from './index';

const fallbackKey = 'download.xunlei.incompatibleFallback';

export function xunleiFallbackMessage(message?: string): string | undefined {
  return message === fallbackKey ? xunleiDownloadMessage(message) : undefined;
}

/** Native status and error keys are stored with the task and translated when displayed. */
export function xunleiDownloadMessage(message: string): string {
  switch (message) {
    case 'download.mega.accountQuota':
    case fallbackKey:
    case 'download.xunlei.incompatibleCheckpoint':
    case 'download.xunlei.native':
    case 'download.xunlei.accelerating':
    case 'download.xunlei.proxyCheckpoint':
    case 'download.xunlei.submitFailed':
      return t(message);
    default:
      return message;
  }
}
