import { useId, type ReactNode } from 'react';
import { useTranslation } from '../i18n';
import { formatBytes } from '../lib/downloadEvents';
import { downloadErrorMessage, isPrivateTask } from '../lib/queueTask';
import { taskFileTreeRows, taskFileResourcePath } from '../lib/taskFileTree';
import { taskTransferBytes } from '../lib/taskMetrics';
import type { QueueTask } from '../lib/types';
import { Icon, StatusRegion } from '../ui';
import { displayTaskName, TaskKindIcon, TaskProgress, taskSourceLabel } from './DownloadQueue';

export function detailFileRows(task: QueueTask): QueueTask[] {
  const flatten = (rows: readonly QueueTask[], prefix: string): QueueTask[] => rows.flatMap(row => {
    const name = prefix ? `${prefix}/${row.name}` : row.name;
    return row.children?.length ? flatten(row.children, name) : row.kind === 'folder' ? []
      : [{ ...row, name: row.file_index !== undefined && row.files?.[0]?.resource_relative_path
        ? taskFileResourcePath(row.files[0]) : name }];
  });
  return task.kind === 'folder' || ['torrent', 'magnet'].includes(task.kind) || task.children?.length || (task.files?.length ?? 0) > 1
    ? flatten(taskFileTreeRows(task), '') : [];
}

function FileLine({ task }: { task: QueueTask }) {
  const { t } = useTranslation();
  const { total } = taskTransferBytes(task);
  const name = displayTaskName(task);
  return <div className="task-detail-file-body">
    <span className="task-detail-file-line"><span title={name}>{name}</span><span>{total === undefined ? '–' : formatBytes(total)}</span></span>
    <TaskProgress task={task} inline status={task.selected === false && task.status !== 'completed' ? t('details.notDownloading') : undefined}
      tooltip={task.error || task.statusMessage ? downloadErrorMessage(task.error ?? task.statusMessage!) : undefined} />
  </div>;
}

export function TaskDetails({ task, files = task ? detailFileRows(task) : [], eligible, selected, onSelect, onSelectAll, busy = false, error }: {
  task: QueueTask | undefined;
  files?: readonly QueueTask[];
  eligible?: ReadonlySet<string>;
  selected?: ReadonlySet<string>;
  onSelect?(id: string, value: boolean): void;
  onSelectAll?(value: boolean): void;
  busy?: boolean;
  error?: string;
}) {
  const { t } = useTranslation();
  const listId = useId();
  if (!task) return null;

  const privateTask = isPrivateTask(task);
  const directory = files.length > 0 || task.kind === 'folder' || task.kind === 'magnet' || task.kind === 'torrent';
  const selectedCount = files.filter(file => selected ? selected.has(file.id) : file.selected !== false).length;
  const eligibleFiles = files.filter(file => eligible?.has(file.id));
  const eligibleSelected = eligibleFiles.filter(file => selected?.has(file.id)).length;
  const fields: [string, ReactNode][] = [
    [t('details.source'), taskSourceLabel(task)],
    [t('composer.destination'), task.output_directory],
    [t('details.originalLink'), task.source],
    [t('details.statusMessage'), task.error || task.statusMessage ? downloadErrorMessage(task.error ?? task.statusMessage!) : null],
    [t('details.visibility'), privateTask ? <><Icon name="eyeOff" size={13} /> {t('details.private')}</> : null],
    [t('details.postProcessing'), task.post_processing_note],
  ];
  return <div className="task-details-content" data-private={privateTask || undefined}>
    <div className="task-detail-file"><span className="task-detail-mark"><TaskKindIcon task={task} /></span><FileLine task={task} /></div>
    <dl className="task-detail-fields">{fields.filter(([, value]) => Boolean(value)).map(([label, value]) =>
      <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}</dl>
    {error && <StatusRegion scope="dialog" kind="error" message={error} />}
    {directory && <section className="task-directory-files" aria-labelledby={listId}>
      <header><h3 id={listId}>{t('details.downloadFiles')}</h3>{eligibleFiles.length > 0 && <span>{t('details.fileSelection', { count: selectedCount, total: files.length })}</span>}</header>
      {eligibleFiles.length > 0 && <label className="task-directory-all"><input type="checkbox"
        checked={eligibleSelected === eligibleFiles.length}
        ref={element => { if (element) element.indeterminate = eligibleSelected > 0 && eligibleSelected < eligibleFiles.length; }}
        disabled={busy} onChange={event => onSelectAll?.(event.target.checked)} />{t('batch.selectAll')}</label>}
      {files.length > 0 ? <ul className="task-directory-list" aria-labelledby={listId}>{files.map(file => <li key={file.id}>
        {eligibleFiles.length > 0 && <input type="checkbox" aria-label={file.name} checked={selected?.has(file.id) ?? file.selected !== false}
          disabled={busy || !eligible?.has(file.id)} onChange={event => onSelect?.(file.id, event.target.checked)} />}
        <FileLine task={file} />
      </li>)}</ul> : <p>{t('details.noFiles')}</p>}
    </section>}
  </div>;
}
