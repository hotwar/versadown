import { useRef } from 'react';
import type { DuplicateDownloadState, QueueTask } from '../lib/types';
import { t, useTranslation } from '../i18n';
import { Dialog, Icon, StatusRegion } from '../ui';

interface DuplicateDownloadDialogProps {
  task: QueueTask;
  state: DuplicateDownloadState;
  error?: string;
  busy?: boolean;
  onShowExisting(): void;
  onOpenDirectory(): void;
  onResolve(action: 'resume' | 'overwrite'): void;
  onRestartMissing(): void;
  onClose(): void;
}

const content: Record<DuplicateDownloadState, { text: string; action: string }> = {
  existing_active: {
    text: 'duplicate.active.text',
    action: 'duplicate.active.action',
  },
  resume_available: {
    text: 'duplicate.resume.text',
    action: 'duplicate.resume.action',
  },
  completed_files_present: {
    text: 'duplicate.present.text',
    action: 'duplicate.present.action',
  },
  completed_files_missing: {
    text: 'duplicate.missing.text',
    action: 'duplicate.missing.action',
  },
  overwrite_required: {
    text: 'duplicate.overwrite.text',
    action: 'duplicate.overwrite.action',
  },
} satisfies Record<DuplicateDownloadState, { text: string; action: string }>;

export function DuplicateDownloadDialog({ task, state, error, busy = false, onShowExisting, onOpenDirectory, onResolve, onRestartMissing, onClose }: DuplicateDownloadDialogProps) {
  const { t } = useTranslation();
  const closeRef = useRef<HTMLButtonElement>(null);
  const details = content[state];
  const performAction = () => {
    if (busy) return;
    if (state === 'existing_active') onShowExisting();
    else if (state === 'completed_files_present') onOpenDirectory();
    else if (state === 'completed_files_missing') onRestartMissing();
    else onResolve(state === 'resume_available' ? 'resume' : 'overwrite');
  };

  return <Dialog open title={t('duplicate.title')} onClose={onClose} closeDisabled={busy} initialFocusRef={closeRef} className="duplicate-download-dialog vd-task-confirm-dialog"
    footer={<><button ref={closeRef} className="vd-secondary" onClick={onClose} disabled={busy}>{t('dialog.cancel')}</button><button className={state === 'overwrite_required' ? 'vd-danger' : 'vd-primary'} onClick={performAction} disabled={busy}>{busy && <Icon name="loading" size={15}/>} {t(details.action as Parameters<typeof t>[0])}</button></>}>
    <div className="vd-confirm-copy"><Icon name="info" size={25}/><div><p>“{task.name}”</p><small>{t(details.text as Parameters<typeof t>[0])}</small></div></div>
    <StatusRegion scope="dialog" message={error} kind="error"/>
  </Dialog>;
}
