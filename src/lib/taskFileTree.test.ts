import { describe, expect, it } from 'vitest';
import { buildTaskFileTree, taskFileTreeRows } from './taskFileTree';
import type { DownloadFile, QueueTask } from './types';

describe('buildTaskFileTree', () => {
  it('uses child tasks before files and preserves folder aggregates', () => {
    const task: QueueTask = {
      id: 'cloud-root', kind: 'folder', status: 'downloading', progress: 0,
      name: 'release',
      files: [{ index: 1, path: '/Downloads/release/ignored.bin', resource_relative_path: 'ignored.bin', length: 1, completed_length: 0, selected: true }],
      children: [{
        id: 'folder', name: '_crack', kind: 'folder', status: 'downloading', progress: 0,
        children: [{ id: 'file', name: 'setup.exe', kind: 'file', status: 'downloading', progress: 50, total_length: 8, completed_length: 4 }],
      }],
    };
    const tree = buildTaskFileTree(task);

    expect(tree).toEqual([expect.objectContaining({ kind: 'folder', name: '_crack', bytes: 8, count: 1 })]);
    expect(tree[0].sourceTask).toBe(task.children![0]);
    expect(tree[0].kind === 'folder' && tree[0].children[0].sourceTask).toBe(task.children![0].children![0]);
    expect(taskFileTreeRows(task)[0]).toBe(task.children![0]);
  });

  it('uses persisted files when the queue supplies an empty child collection', () => {
    const tree = buildTaskFileTree({
      name: 'release',
      children: [],
      files: [{ index: 1, path: '/Downloads/release/_crack/setup.exe', resource_relative_path: '_crack/setup.exe', length: 8, completed_length: 4, selected: true }],
    });

    expect(tree).toEqual([expect.objectContaining({ kind: 'folder', name: '_crack', bytes: 8, count: 1 })]);
  });

  it('uses the authoritative resource paths for multilevel and partially selected files', () => {
    const files: DownloadFile[] = [
      { index: 3, path: 'D:\\Downloads\\release\\_crack\\Win64\\patch.dll', resource_relative_path: '_crack/Win64/patch.dll', length: 8, completed_length: 4, selected: false },
      { index: 7, path: '/Downloads/release/readme.txt', resource_relative_path: 'readme.txt', length: 2, completed_length: 2, selected: true },
    ];
    const tree = buildTaskFileTree({
      name: 'release',
      files,
    });

    expect(tree.map(node => node.name)).toEqual(['_crack', 'readme.txt']);
    expect(tree[0]).toEqual(expect.objectContaining({ kind: 'folder', bytes: 8, count: 1 }));
    const rows = taskFileTreeRows({ id: 'bt', name: 'release', kind: 'torrent', status: 'downloading', progress: 60, files });
    expect(rows[0].children![0].children![0]).toMatchObject({ name: 'patch.dll', file_index: 3, selected: false, completed_length: 4 });
    expect(rows[1]).toMatchObject({ name: 'readme.txt', file_index: 7, selected: true });
  });

  it.each([
    '/weiran/download/root/sub1/sub2.bin',
    'C:\\Users\\weiran\\Downloads\\root\\sub1\\sub2.bin',
    '\\\\server\\share\\Downloads\\root\\sub1\\sub2.bin',
  ])('does not infer hierarchy from the destination %s', path => {
    const tree = buildTaskFileTree({ name: '下载名称', files: [{ index: 1, path, resource_relative_path: 'root/sub1/sub2.bin', length: 8, completed_length: 4, selected: true }] });
    expect(tree).toEqual([expect.objectContaining({ name: 'root', children: [expect.objectContaining({ name: 'sub1', children: [expect.objectContaining({ name: 'sub2.bin' })] })] })]);
  });

  it('keeps a real resource folder whose name matches the task title', () => {
    const tree = buildTaskFileTree({ name: 'release', files: [{ index: 1, path: '/Downloads/release/release/part.bin', resource_relative_path: 'release/part.bin', length: 8, completed_length: 4, selected: true }] });
    expect(tree).toEqual([expect.objectContaining({ name: 'release', children: [expect.objectContaining({ name: 'part.bin' })] })]);
  });

  it('flattens unknown locations without dropping file identity or revealing local folders', () => {
    const paths = ['/weiran/download/sub/file.bin', 'C:\\Downloads\\other\\file.bin', '\\\\server\\share\\another\\file.bin'];
    const files = paths.map((path, position) => ({ index: position + 1, path, length: 8, completed_length: 0, selected: position !== 1 }));
    const tree = buildTaskFileTree({ name: 'download', files });
    expect(tree.map(node => node.name)).toEqual(['file.bin', 'file.bin', 'file.bin']);
    expect(new Set(tree.map(node => node.key)).size).toBe(3);
    const rows = taskFileTreeRows({ id: 'bt', kind: 'magnet', name: 'download', status: 'downloading', progress: 0, files });
    expect(rows.map(row => row.file_index)).toEqual([1, 2, 3]);
    expect(rows.map(row => row.selected)).toEqual([true, false, true]);
  });

  it.each(['/weiran/download/file.bin', 'C:/Downloads/file.bin', '//server/share/file.bin', '../file.bin'])('does not turn an invalid resource path into directories: %s', resource_relative_path => {
    const tree = buildTaskFileTree({ name: 'download', files: [{ index: 1, path: '/weiran/download/file.bin', resource_relative_path, length: 8, completed_length: 0, selected: true }] });
    expect(tree).toEqual([expect.objectContaining({ kind: 'file', name: 'file.bin' })]);
  });

  it('does not turn file children with an empty children array into folders', () => {
    const tree = buildTaskFileTree({
      name: '倩种1987',
      children: [
        {
          id: 'video', name: '씨받이[倩种].The.Surrogate.Woman.1986.web-1080P.mp4', kind: 'file', status: 'completed', progress: 100,
          total_length: 0, completed_length: 0, children: [],
        },
        {
          id: 'subtitles', name: '字幕', kind: 'folder', status: 'completed', progress: 100,
          children: [{ id: 'subtitle', name: '简体中字.srt', kind: 'file', status: 'completed', progress: 100, total_length: 0, completed_length: 0, children: [] }],
        },
      ],
    });

    expect(tree).toEqual([
      expect.objectContaining({ kind: 'file', name: '씨받이[倩种].The.Surrogate.Woman.1986.web-1080P.mp4' }),
      expect.objectContaining({ kind: 'folder', name: '字幕', count: 1 }),
    ]);
    expect((tree[1] as Extract<typeof tree[number], { kind: 'folder' }>).children).toEqual([
      expect.objectContaining({ kind: 'file', name: '简体中字.srt' }),
    ]);
  });
});
