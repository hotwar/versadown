import type { DownloadFile, QueueTask } from './types';

export type TaskFileTreeNode = { readonly sourceTask?: QueueTask } & (
  | { readonly kind: 'file'; readonly key: string; readonly name: string; readonly file: DownloadFile; readonly bytes: number; readonly count: 1 }
  | { readonly kind: 'folder'; readonly key: string; readonly name: string; readonly children: readonly TaskFileTreeNode[]; readonly bytes: number; readonly count: number });

type TaskFileTreeInput = Pick<QueueTask, 'name' | 'children' | 'files'>;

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

function fromFiles(files: readonly DownloadFile[]): readonly TaskFileTreeNode[] {
  const entries = files.map(file => ({ file, parts: resourcePathParts(file) }));
  const build = (current: readonly typeof entries[number][], parentKey: string): TaskFileTreeNode[] => {
    const directories = new Map<string, typeof entries>();
    const leaves: TaskFileTreeNode[] = [];
    current.forEach(entry => {
      if (entry.parts.length <= 1) {
        leaves.push({ kind: 'file', key: `${parentKey}/file:${entry.file.index}`, name: entry.parts[0], file: entry.file, bytes: entry.file.length, count: 1 });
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
        return { kind: 'folder' as const, key, name, children: descendants, bytes: descendants.reduce((total, node) => total + node.bytes, 0), count: descendants.reduce((total, node) => total + node.count, 0) };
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
      return { kind: 'folder' as const, key, name: child.name, sourceTask: child, children: descendants, bytes: descendants.reduce<number>((total, node) => total + node.bytes, 0), count: descendants.reduce<number>((total, node) => total + node.count, 0) };
    }
    const file: DownloadFile = {
      index: child.file_index ?? position,
      path: child.name,
      length: child.total_length ?? 0,
      completed_length: child.completed_length ?? 0,
      selected: child.selected ?? true,
    };
    return { kind: 'file' as const, key, name: child.name, sourceTask: child, file, bytes: file.length, count: 1 };
  });
}

export function buildTaskFileTree(task: TaskFileTreeInput): readonly TaskFileTreeNode[] {
  return task.children?.length ? fromChildren(task.children, 'root') : fromFiles(task.files ?? []);
}

/** Project the shared tree into queue rows without replacing persisted task identities. */
export function taskFileTreeRows(task: QueueTask, nodes = buildTaskFileTree(task)): readonly QueueTask[] {
  return nodes.map(node => {
    if (node.sourceTask) return node.sourceTask;
    if (node.kind === 'file') {
      const file = node.file;
      return {
        id: `${task.id}-file-${file.index}`, name: node.name, kind: 'file', status: task.status,
        progress: file.length > 0 ? Math.min(100, Math.floor(file.completed_length * 100 / file.length)) : 0,
        total_length: file.length, completed_length: file.completed_length,
        file_index: file.index, selected: file.selected,
      };
    }
    const children = taskFileTreeRows(task, node.children);
    const completedLength = children.reduce((total, child) => total + (child.completed_length ?? 0), 0);
    return {
      id: `${task.id}-directory-${node.key}`, name: node.name, kind: 'folder', status: task.status,
      progress: node.bytes > 0 ? Math.min(100, Math.floor(completedLength * 100 / node.bytes)) : 0,
      total_length: node.bytes, completed_length: completedLength, children,
    };
  });
}
