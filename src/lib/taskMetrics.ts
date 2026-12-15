import type { QueueTask } from './types';
import { taskFileIntent } from './taskFileTree';

/** Numeric transfer columns share one source of truth, including restored trees. */
export function taskTransferBytes(task: QueueTask): { total?: number; downloaded?: number } {
  const valid = (value?: number) => value !== undefined && Number.isFinite(value) && value >= 0 ? value : undefined;
  const files = task.files?.filter(file => taskFileIntent(file) !== 'excluded');
  const children = task.children?.map(taskTransferBytes);
  const sumKnown = (values: (number | undefined)[]) => values.length && values.every(value => value !== undefined) ? values.reduce<number>((sum, value) => sum + value!, 0) : undefined;
  const total = valid(task.total_length) ?? (files?.length ? sumKnown(files.map(file => valid(file.length))) : children?.length ? sumKnown(children.map(child => child.total)) : undefined);
  const downloaded = task.status === 'completed' && total !== undefined ? total : valid(task.completed_length)
    ?? (files?.length ? sumKnown(files.map(file => valid(file.completed_length))) : children?.length ? sumKnown(children.map(child => child.downloaded)) : undefined);
  return { total, downloaded };
}
