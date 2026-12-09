import { useMemo, useState } from 'react';
import type { QueueTask } from '../lib/types';
import { resolveTreeRowActions } from '../lib/taskActions';
import { TaskDetails, detailFileRows } from './TaskDetails';
import { useTranslation } from '../i18n';
import { Dialog } from '../ui';

interface TaskDetailsDialogProps {
  task: QueueTask;
  disabled?: boolean;
  onApplyFileSelection?(taskId: string, include: readonly number[], exclude: readonly number[]): Promise<void>;
  onClose(): void;
}

export function TaskDetailsDialog({ task, disabled, onApplyFileSelection, onClose }: TaskDetailsDialogProps) {
  const { t } = useTranslation();
  const files = useMemo(() => detailFileRows(task), [task]);
  const [edits, setEdits] = useState<Record<string, boolean>>({});
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string>();
  const selected = new Set<string>();
  const eligible = new Set<string>();
  const include: number[] = [];
  const exclude: number[] = [];

  for (const file of files) {
    const included = file.selected !== false;
    const commands = file.file_index !== undefined && onApplyFileSelection && !disabled
      ? resolveTreeRowActions(task, file, { privacyEnabled: false, manualProxyAvailable: false }).menu : [];
    const index = file.file_index;
    if (index !== undefined && commands.some(action => action.enabled && action.command === (included ? 'exclude_files' : 'resume'))) {
      eligible.add(file.id);
      const edited = edits[file.id];
      if (edited === true && !included) include.push(index);
      if (edited === false && included) exclude.push(index);
      if (edited ?? included) selected.add(file.id);
    } else if (included) selected.add(file.id);
  }

  async function apply() {
    if (!onApplyFileSelection || busy) return;
    setBusy(true);
    setError(undefined);
    try {
      await onApplyFileSelection(task.id, include, exclude);
      onClose();
    } catch (reason) {
      setError(reason instanceof Error ? reason.message : String(reason));
    } finally {
      setBusy(false);
    }
  }

  return <Dialog open title={t('details.title')} closeLabel={t('details.close')} onClose={onClose} closeDisabled={busy}
    focusContainerOnOpen closeOnBackdrop className="task-details-dialog" footer={eligible.size > 0 ? <>
      <button type="button" className="vd-secondary" disabled={busy} onClick={onClose}>{t('dialog.cancel')}</button>
      <button type="button" className="vd-primary" disabled={busy || selected.size === 0 || (!include.length && !exclude.length)}
        onClick={() => void apply()}>{t('details.applyFiles')}</button>
    </> : undefined}>
    <TaskDetails task={task} files={files} eligible={eligible} selected={selected} busy={busy} error={error}
      onSelect={(id, value) => setEdits(current => ({ ...current, [id]: value }))}
      onSelectAll={value => setEdits(current => ({ ...current, ...Object.fromEntries([...eligible].map(id => [id, value])) }))} />
  </Dialog>;
}
