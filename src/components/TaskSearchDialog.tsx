import { useEffect, useLayoutEffect, useRef, useState } from 'react';
import { Dialog, Icon } from '../ui';
import { useTranslation } from '../i18n';
import { cloudProviderLabel } from '../i18n/cloudProviderLabel';
import { displayTaskName, taskStateLabel } from './DownloadQueue';
import { formatBytes } from '../lib/downloadEvents';
import { searchDrives, type CloudHit, type SearchDrive, type SearchGroup } from '../lib/cloudSearch';
import type { CloudProvider } from '../lib/cloudTypes';
import type { CloudManagerClient } from './CloudManager';
import type { QueueTask } from '../lib/types';

interface SearchProps {
  open: boolean;
  initialCloud?: boolean;
  returning: boolean;
  query: string;
  tasks: readonly QueueTask[];
  drives: readonly SearchDrive[];
  searchNames?: CloudManagerClient['searchCloudNames'];
  onQuery(value: string): void;
  onSelect(task: QueueTask): void;
  onReveal(hit: CloudHit): void;
  onManage(): void;
  onClose(): void;
}

export function TaskSearchDialog(props: SearchProps) {
  // Retain the query session only while visiting a result and returning to it.
  return props.open || props.returning ? <SearchPanel {...props} /> : null;
}

type Filter = CloudProvider | 'all';
const pageSize = 50;

function SearchPanel({ open, initialCloud = false, query, tasks, drives, searchNames, onQuery, onSelect, onReveal, onClose, onManage }: SearchProps) {
  const { t } = useTranslation();
  const input = useRef<HTMLInputElement>(null);
  const results = useRef<HTMLDivElement>(null);
  const [active, setActive] = useState(0);
  const [cloud, setCloud] = useState(initialCloud);
  const [submitted, setSubmitted] = useState<{ keyword: string; drives: readonly SearchDrive[] } | null>(null);
  const [filter, setFilter] = useState<Filter>('all');
  const [groups, setGroups] = useState<readonly SearchGroup[]>([]);
  const [limits, setLimits] = useState<Partial<Record<Filter, number>>>({});
  const [selection, setSelection] = useState<Partial<Record<Filter, CloudHit>>>({});
  const offsets = useRef<Partial<Record<Filter, number>>>({});
  const session = useRef<ReturnType<typeof searchDrives>>();
  const keyword = query.trim();
  const ready = submitted?.drives === drives && submitted.keyword === keyword;
  const title = t(cloud ? 'search.drives' : 'ui.workspace.search');

  useEffect(() => setActive(0), [query, open]);
  useEffect(() => {
    setGroups([]);
    setFilter('all');
    setSelection({});
    setLimits({});
    offsets.current = {};
    if (submitted?.drives !== drives) return;
    const job = searchDrives(drives, submitted.keyword, setGroups, searchNames);
    session.current = job;
    return () => { job.stop(); session.current = undefined; };
  }, [submitted, drives, searchNames]);

  useEffect(() => {
    session.current?.pause(!open || !cloud);
  }, [open, cloud, drives, submitted, searchNames]);

  useLayoutEffect(() => {
    if (results.current) results.current.scrollTop = offsets.current[filter] ?? 0;
  }, [filter, open, cloud, submitted]);

  const current = groups.filter(group => drives.includes(group.drive));
  const filters = [...current].sort((a, b) => drives.indexOf(a.drive) - drives.indexOf(b.drive));
  const displayed = current.filter(group => filter === 'all' || group.drive.descriptor.provider === filter);
  const count = current.reduce((total, group) => total + group.hits.length, 0);
  const working = current.some(group => group.state === 'searching');
  const stopped = current.some(group => group.state === 'stopped');
  const limit = filter === 'all' && current.length > 1 ? 3 : limits[filter] ?? pageSize;
  const visible = displayed.flatMap(group => group.hits.slice(0, limit));
  const selected = selection[filter];
  const highlighted = selected && visible.includes(selected) ? selected : visible[0];

  function switchScope(next: boolean) {
    setCloud(next);
    // A local task query can contain a private download URL or access code.
    // Do not broadcast it just because the user switched scopes.
    const needsSubmit = !cloud && /:\/\/|magnet:\?|提取码|(?:token|password|pwd|access_code|signature)\s*[:=]|\bbearer\s+/i.test(keyword);
    if (next && !needsSubmit && keyword && drives.length && (!ready || stopped)) setSubmitted({ keyword, drives });
    input.current?.focus();
  }

  function choose(next: Filter) {
    setFilter(next);
    input.current?.focus();
  }

  function manage() { onClose(); onManage(); }

  function move(delta: number) {
    if (!cloud) {
      setActive(index => Math.max(0, Math.min(tasks.length - 1, index + delta)));
      return;
    }
    if (!highlighted) return;
    const index = Math.max(0, Math.min(visible.length - 1, visible.indexOf(highlighted) + delta));
    setSelection(prev => ({ ...prev, [filter]: visible[index] }));
    results.current?.querySelectorAll('[data-search-hit]')[index]?.scrollIntoView?.({ block: 'nearest' });
  }

  return <Dialog open={open} title={title} onClose={onClose} initialFocusRef={input}
    className={'task-search-dialog' + (cloud ? ' is-cloud-search' : '')}>
    <div className="task-spotlight-field">
      <div className="search-scope" role="group" aria-label={t('search.scope')}>
        <button type="button" aria-pressed={!cloud} onClick={() => switchScope(false)}>{t('ui.workspace.tasks')}</button>
        <button type="button" aria-pressed={cloud} onClick={() => switchScope(true)}>{t('cloud.myDrives')}</button>
      </div>
      <Icon name="search" size={18} />
      <input ref={input} type="search" className="task-search-input" aria-label={title}
        aria-controls="task-search-results" placeholder={t(cloud ? 'search.names' : 'ui.workspace.searchHint')} value={query}
        onChange={event => { setSubmitted(null); onQuery(event.target.value); }}
        onKeyDown={event => {
          if (event.nativeEvent.isComposing) return;
          if (event.key === 'ArrowDown' || event.key === 'ArrowUp') {
            event.preventDefault();
            move(event.key === 'ArrowDown' ? 1 : -1);
          } else if (event.key === 'Enter') {
            event.preventDefault();
            if (!cloud) { if (tasks[active]) onSelect(tasks[active]); }
            else if (!ready) switchScope(true);
            else if (highlighted) onReveal(highlighted);
          }
        }} />
      {cloud && keyword && drives.length > 0 && !ready && <button type="button" className="search-go"
        onClick={() => switchScope(true)}>{t('search.submit')}</button>}
      <button type="button" className="task-search-close" aria-label={t('ui.close')} onClick={onClose}>Esc</button>
    </div>
    {!cloud && keyword && <div id="task-search-results" className="task-search-results" aria-label={t('search.results')}>
      {tasks.length ? tasks.map((task, index) => <button type="button" className={active === index ? 'is-active' : ''} key={task.id} onFocus={() => setActive(index)} onClick={() => onSelect(task)}>
        <Icon name={task.kind === 'folder' ? 'folder' : 'file'} size={15} /><strong>{displayTaskName(task)}</strong><span className={`search-task-state ${task.status}`}>{taskStateLabel(task)}</span>
      </button>) : <p>{t('search.noMatches')}</p>}
    </div>}
    {cloud && !drives.length && <div className="task-search-results drive-search-empty">
      {t('search.noDrives')}<button type="button" onClick={manage}>{t('cloud.management')}</button>
    </div>}
    {cloud && ready && !!current.length && <div className="task-search-results drive-search">
      <div className="drive-search-head">
        <div className="drive-filters" role="group" aria-label={t('cloud.authorizedDrives')}>
          <button type="button" aria-pressed={filter === 'all'} onClick={() => choose('all')}>{t('search.allDrives')} <span>{count}</span></button>
          {filters.map(({ drive: { descriptor: { provider } }, hits, state }) =>
            <button type="button" key={provider} aria-pressed={filter === provider} onClick={() => choose(provider)}>
              {cloudProviderLabel(provider, t)} <span>{hits.length || state === 'done' ? hits.length : state === 'unavailable' ? '–' : state === 'failed' || state === 'auth' ? '!' : '…'}</span>
            </button>)}
        </div>
        {working && <button type="button" className="search-link" onClick={() => session.current?.stop(true)}>{t('search.stop')}</button>}
        {!working && stopped && <button type="button" className="search-link" onClick={() => switchScope(true)}>{t('search.restart')}</button>}
      </div>
      <div id="task-search-results" ref={results} className="drive-search-list" aria-label={t('search.results')}
        onScroll={event => { offsets.current[filter] = event.currentTarget.scrollTop; }}>
        {displayed.map(({ drive: { descriptor: { provider } }, hits, state, scanned, indexed }) => {
          const label = cloudProviderLabel(provider, t);
          return <section key={provider} aria-label={label}>
            <div className="drive-group">
              <strong>{label}</strong>
              <span role="status">
                {state === 'searching' && (indexed ? t('search.scanning', { count: scanned }) : t('search.running'))}
                {state === 'done' && !hits.length && t('search.empty')}
                {state === 'failed' && t('search.failed')}
                {state === 'unavailable' && t('search.unavailable')}
                {state === 'partial' && t('search.partial')}
                {state === 'stopped' && t('search.stopped')}
              </span>
              {indexed && state === 'done' && <button type="button" className="search-link"
                onClick={() => void session.current?.refresh(provider)}>{t('search.refreshIndex')}</button>}
              {state === 'auth' && <button className="search-link" onClick={manage}>{t('search.auth')}</button>}
              {state === 'failed' && <button className="search-link"
                onClick={() => session.current?.retry(provider)}>{t('ui.workspace.retry')}</button>}
              {hits.length > limit && filter === 'all' && current.length > 1 &&
                <button className="search-link" onClick={() => choose(provider)}>{t('search.viewAll', { count: hits.length })}</button>}
            </div>
            {hits.slice(0, limit).map(hit => {
              const { file, parents } = hit;
              const path = [t('cloud.root'), ...parents.map(folder => folder.name)].join(' / ');
              return <button type="button" key={file.id} data-search-hit className={highlighted === hit ? 'is-active' : ''}
                onFocus={() => setSelection(prev => ({ ...prev, [filter]: hit }))} onClick={() => onReveal(hit)}>
                <Icon name={file.kind === 'folder' ? 'folder' : 'file'} size={17} />
                <span><strong title={file.name}>{file.name}</strong><small title={path}>{path}</small></span>
                {file.kind === 'file' && file.size != null && <small>{formatBytes(file.size)}</small>}
                <Icon name="chevronRight" size={14} />
              </button>;
            })}
            {hits.length > limit && (filter !== 'all' || current.length === 1) && <button className="search-link show-more"
              onClick={() => setLimits(prev => ({ ...prev, [filter]: limit + pageSize }))}>{t('search.showMore')}</button>}
          </section>;
        })}
      </div>
    </div>}
  </Dialog>;
}
