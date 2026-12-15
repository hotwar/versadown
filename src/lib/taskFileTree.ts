import type { BtFileIntent, DownloadFile, QueueTask, TaskStatus } from './types';

export type TaskFileTreeNode = {
  readonly sourceTask?: QueueTask;
  readonly status: TaskStatus;
  readonly progress: number;
  readonly completedBytes: number;
  readonly included: boolean;
} & (
  | { readonly kind: 'file'; readonly key: string; readonly name: string; readonly file: DownloadFile; readonly bytes: number; readonly count: 1 }
  | { readonly kind: 'folder'; readonly key: string; readonly name: string; readonly children: readonly TaskFileTreeNode[]; readonly bytes: number; readonly count: number });

type TaskFileTreeInput = Pick<QueueTask, 'name' | 'children' | 'files'> & Partial<Pick<QueueTask, 'status'>>;

export function taskFileIntent(file: DownloadFile): BtFileIntent {
  return file.intent ?? (file.selected ? 'included' : 'excluded');
}

export function taskFileStatus(file: DownloadFile, parentStatus: TaskStatus): TaskStatus {
  const intent = taskFileIntent(file);
  if ((file.length > 0 && file.completed_length >= file.length)
    || (file.length === 0 && parentStatus === 'completed' && intent !== 'excluded')) return 'completed';
  if (intent === 'excluded') return 'cancelled';
  if (intent === 'paused') return 'paused';
  // A completed parent describes its selected transfer scope, never every leaf.
  return parentStatus === 'completed' ? 'paused' : parentStatus;
}

function progressFor(bytes: number, completedBytes: number, status: TaskStatus): number {
  return status === 'completed' ? 100 : bytes > 0 ? Math.min(100, Math.floor(completedBytes * 100 / bytes)) : 0;
}

function folderStatus(children: readonly TaskFileTreeNode[]): TaskStatus {
  const included = children.filter(child => child.included);
  if (!included.length) return 'cancelled';
  if (included.every(child => child.status === 'completed')) return 'completed';
  const precedence: TaskStatus[] = ['downloading', 'queued', 'failed', 'processing', 'parsing', 'awaiting_user', 'draft', 'paused', 'cancelled', 'recycled'];
  return precedence.find(status => included.some(child => child.status === status)) ?? 'paused';
}

function resourcePathParts(file: DownloadFile): string[] {
  const relative = file.resource_relative_path;
  if (relative && !/^(?:[/\\]|[a-z]:)/i.test(relative)) {
    const parts = relative.split('/');
    if (parts.every(part => part && part !== '.' && part !== '..' && !part.includes('\\'))) return parts;
  }
  // Without an authoritative resource path, show the filename without guessing
  // which local directories or repeated task names belong to the resource.
  return [file.path.replace(/\\/g, '/').split('/').filter(Boolean).at(-1) ?? ''];
}

/** Display path shared by persisted file trees and confirmation previews. */
export function taskFileResourcePath(file: DownloadFile): string {
  return resourcePathParts(file).join('/');
}

function fromFiles(files: readonly DownloadFile[], parentStatus: TaskStatus): readonly TaskFileTreeNode[] {
  const entries = files.map(file => ({ file, parts: resourcePathParts(file) }));
  const build = (current: readonly typeof entries[number][], parentKey: string): TaskFileTreeNode[] => {
    const directories = new Map<string, typeof entries>();
    const leaves: TaskFileTreeNode[] = [];
    current.forEach(entry => {
      if (entry.parts.length <= 1) {
        const file = entry.file;
        const status = taskFileStatus(file, parentStatus);
        leaves.push({ kind: 'file', key: `${parentKey}/file:${file.index}`, name: entry.parts[0], file, bytes: file.length, count: 1,
          status, completedBytes: file.completed_length, included: taskFileIntent(file) !== 'excluded', progress: progressFor(file.length, file.completed_length, status) });
        return;
      }
      const [directory, ...rest] = entry.parts;
      const children = directories.get(directory) ?? [];
      children.push({ file: entry.file, parts: rest });
      directories.set(directory, children);
    });
    return [
      ...Array.from(directories, ([name, children]) => {
        const key = `${parentKey}/${name}`;
        const descendants = build(children, key);
        const included = descendants.filter(node => node.included);
        const bytes = included.reduce((total, node) => total + node.bytes, 0);
        const completedBytes = included.reduce((total, node) => total + node.completedBytes, 0);
        const status = folderStatus(descendants);
        return { kind: 'folder' as const, key, name, children: descendants, bytes, completedBytes, status, progress: progressFor(bytes, completedBytes, status), included: included.length > 0, count: descendants.reduce((total, node) => total + node.count, 0) };
      }),
      ...leaves,
    ];
  };
  return build(entries, 'root');
}

function fromChildren(children: readonly QueueTask[], parentKey: string): readonly TaskFileTreeNode[] {
  return children.map((child, position) => {
    const key = `${parentKey}/${child.id || position}`;
    const nested = child.children;
    if (child.kind === 'folder' || Boolean(nested?.length)) {
      const descendants = fromChildren(nested ?? [], key);
      return { kind: 'folder' as const, key, name: child.name, sourceTask: child, children: descendants, bytes: descendants.reduce<number>((total, node) => total + node.bytes, 0), count: descendants.reduce<number>((total, node) => total + node.count, 0),
        status: child.status, progress: child.progress, completedBytes: descendants.reduce((total, node) => total + node.completedBytes, 0), included: child.selected !== false };
    }
    const file: DownloadFile = {
      index: child.file_index ?? position,
      path: child.name,
      length: child.total_length ?? 0,
      completed_length: child.completed_length ?? 0,
      selected: child.selected ?? true,
    };
    return { kind: 'file' as const, key, name: child.name, sourceTask: child, file, bytes: file.length, count: 1,
      status: child.status, progress: child.progress, completedBytes: file.completed_length, included: child.selected !== false };
  });
}

export function buildTaskFileTree(task: TaskFileTreeInput): readonly TaskFileTreeNode[] {
  return task.children?.length ? fromChildren(task.children, 'root') : fromFiles(task.files ?? [], task.status ?? 'queued');
}

/** Project the shared tree into queue rows without replacing persisted task identities. */
export function taskFileTreeRows(task: QueueTask, nodes = buildTaskFileTree(task)): readonly QueueTask[] {
  return nodes.map(node => {
    if (node.sourceTask) return node.sourceTask;
    if (node.kind === 'file') {
      const file = node.file;
      return {
        id: `${task.id}-file-${file.index}`, name: node.name, kind: 'file', status: node.status,
        progress: node.progress,
        total_length: file.length, completed_length: file.completed_length,
        file_index: file.index, selected: node.included, files: [file],
      };
    }
    const children = taskFileTreeRows(task, node.children);
    return {
      id: `${task.id}-directory-${node.key}`, name: node.name, kind: 'folder', status: node.status,
      progress: node.progress,
      total_length: node.bytes, completed_length: node.completedBytes, selected: node.included, children,
    };
  });
}
