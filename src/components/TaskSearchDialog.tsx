import { useEffect, useRef, useState } from 'react';
import { Dialog, Icon } from '../ui';
import { useTranslation } from '../i18n';
import { displayTaskName, taskStateLabel } from './DownloadQueue';
import type { QueueTask } from '../lib/types';

export function TaskSearchDialog({ open, query, tasks, onQuery, onSelect, onClose }: {
  open: boolean; query: string; tasks: readonly QueueTask[];
  onQuery(value: string): void; onSelect(task: QueueTask): void; onClose(): void;
}) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const [active, setActive] = useState(0);
  useEffect(() => setActive(0), [query, open]);
  return <Dialog open={open} title={t('ui.workspace.search')} onClose={onClose} initialFocusRef={input} className="task-search-dialog">
    <div className="task-spotlight-field"><Icon name="search" size={22} /><input ref={input} type="search" className="task-search-input" aria-label={t('ui.workspace.search')} aria-controls="task-search-results" placeholder={t('ui.workspace.searchHint')} value={query}
      onChange={event => onQuery(event.target.value)} onKeyDown={event => {
        if (event.nativeEvent.isComposing) return;
        if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
          event.preventDefault(); setActive(index => Math.max(0, Math.min(tasks.length - 1, index + (event.key === 'ArrowDown' ? 1 : -1))));
        } else if (event.key === 'Enter' && tasks[active]) { event.preventDefault(); onSelect(tasks[active]); }
      }} /><button type="button" className="task-search-close" aria-label={t('ui.close')} onClick={onClose}>Esc</button></div>
    {query.trim() && <div id="task-search-results" className="task-search-results" aria-label={t('search.results')}>
      {tasks.length ? tasks.map((task, index) => <button type="button" className={active === index ? 'is-active' : ''} key={task.id} onFocus={() => setActive(index)} onClick={() => onSelect(task)}>
        <Icon name={task.kind === 'folder' ? 'folder' : 'file'} size={15} /><strong>{displayTaskName(task)}</strong><span className={`search-task-state ${task.status}`}>{taskStateLabel(task)}</span>
      </button>) : <p>{t('search.noMatches')}</p>}
    </div>}
  </Dialog>;
}
