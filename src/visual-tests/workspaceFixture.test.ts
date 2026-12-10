import { createWorkspaceFixture } from './workspaceFixture';

describe('workspace visual native contract', () => {
  it('returns a flat native action payload and sends the same snapshot through events', async () => {
    const fixture = createWorkspaceFixture();
    const received: unknown[] = [];
    const handler = fixture.internals.transformCallback(event => received.push(event.payload));
    await fixture.internals.invoke('plugin:event|listen', { event: 'download-task-updated', handler });
    const result = await fixture.internals.invoke('task_action', { taskId: 'visual-http', action: 'pause' });
    expect(result).toMatchObject({ id: 'visual-http', status: 'paused' });
    expect(result).not.toHaveProperty('task');
    expect(received).toEqual([result]);
    expect(await fixture.internals.invoke('list_tasks', { scope: 'active' })).toEqual(expect.arrayContaining([result]));
  });

  it('publishes BT scopes and cloud leaf identity without mutating earlier IPC responses', async () => {
    const fixture = createWorkspaceFixture();
    const before = await fixture.internals.invoke('list_tasks', {}) as Array<{ id: string; files?: unknown[] }>;
    const bt = await fixture.internals.invoke('control_download_files', { taskId: 'visual-bt', indices: [1], action: 'pause' });
    expect(bt).toMatchObject({ id: 'visual-bt', files: expect.arrayContaining([expect.objectContaining({ index: 1, intent: 'paused' })]) });
    expect(before.find(task => task.id === 'visual-bt')?.files).toEqual(expect.arrayContaining([expect.objectContaining({ index: 1, intent: 'included' })]));
    const cloud = await fixture.internals.invoke('task_action', { taskId: 'visual-cloud-file', action: 'pause' });
    expect(cloud).toMatchObject({ id: 'visual-cloud-file', status: 'paused', queueTask: { id: 'visual-cloud', children: expect.any(Array) } });
  });
});
