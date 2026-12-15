import { act, fireEvent, render, screen, within } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { copyText } from '../lib/clipboard';
import { StatusRegion } from './feedback';

vi.mock('../lib/clipboard', () => ({ copyText: vi.fn() }));

beforeEach(() => vi.mocked(copyText).mockReset());

describe('feedback details clipboard', () => {
  it('copies the complete displayed explanation and keeps feedback in the same dialog', async () => {
    let finish!: () => void;
    vi.mocked(copyText).mockReturnValue(new Promise(resolve => { finish = resolve; }));
    const details = 'Connection failed\nProvider response: retry after authorization.';
    render(<StatusRegion kind="error" message="Connection failed" details={details}/>);
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const dialog = screen.getByRole('dialog', { name: '详细信息' });
    const copy = within(dialog).getByRole('button', { name: '复制说明' });
    fireEvent.click(copy);
    fireEvent.click(copy);
    expect(copyText).toHaveBeenCalledOnce();
    expect(copyText).toHaveBeenCalledWith(details);
    expect(copy).toBeDisabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('正在复制…');
    await act(async () => finish());
    expect(copy).toBeEnabled();
    expect(within(dialog).getByRole('status')).toHaveTextContent('说明已复制');
    expect(within(dialog).queryByRole('button', { name: '查看详情' })).not.toBeInTheDocument();
    expect(screen.getAllByRole('dialog')).toHaveLength(1);
  });

  it('offers a retry after clipboard failure and resets feedback when reopened', async () => {
    vi.mocked(copyText).mockRejectedValueOnce(new Error('clipboard unavailable')).mockResolvedValueOnce();
    render(<StatusRegion message="The original diagnostic message"/>);
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    const dialog = screen.getByRole('dialog', { name: '详细信息' });
    const copy = within(dialog).getByRole('button', { name: '复制说明' });
    fireEvent.click(copy);
    expect(await within(dialog).findByRole('alert')).toHaveTextContent('复制失败，请重试。');
    expect(copy).toBeEnabled();
    fireEvent.click(copy);
    expect(await within(dialog).findByText('说明已复制')).toBeVisible();
    expect(copyText).toHaveBeenNthCalledWith(2, 'The original diagnostic message');
    fireEvent.click(within(dialog).getByRole('button', { name: '关闭' }));
    fireEvent.click(screen.getByRole('button', { name: '查看详情' }));
    expect(within(screen.getByRole('dialog')).queryByText('说明已复制')).not.toBeInTheDocument();
  });
});
