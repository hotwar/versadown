import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { AboutPanel } from './AboutPanel';

const props = { icon: '/icon.png', onReplayGuide: () => {} };

it('puts the tour beside the instructions title before features, acknowledgements and terms', () => {
  render(<AboutPanel {...props} />);
  const help = screen.getByRole('region', { name: '使用说明' });
  const features = screen.getByRole('region', { name: '主要功能' });
  const thanks = screen.getByRole('region', { name: '致谢' });
  const declaration = screen.getByRole('region', { name: '声明' });
  const title = within(help).getByRole('heading', { name: '使用说明' });
  const replay = screen.getByRole('button', { name: '重新查看引导' });
  expect(title.nextElementSibling).toBe(replay);
  expect(help.compareDocumentPosition(features) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(features.compareDocumentPosition(thanks) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(thanks.compareDocumentPosition(declaration) & Node.DOCUMENT_POSITION_FOLLOWING).toBeTruthy();
  expect(within(thanks).getByRole('link', { name: 'aria2' })).toHaveAttribute('href', 'https://aria2.github.io/');
  expect(within(thanks).getByRole('link', { name: 'aria2-next' })).toHaveAttribute('href', 'https://github.com/AnInsomniacy/aria2-next');
  expect(within(thanks).getByRole('link', { name: 'Lucide' })).toHaveAttribute('href', 'https://lucide.dev/');
  expect(within(declaration).getAllByRole('listitem')).toHaveLength(10);
  expect(within(declaration).getByText('请在授权范围内下载和分享内容，避免滥用第三方服务。')).toBeVisible();
  expect(within(declaration).getByText('VersaDown 采用 GNU GPL 第 3 版或后续版本。本声明不限制该许可证授予的权利。')).toBeVisible();
  expect(screen.queryByRole('complementary', { name: '使用提醒' })).not.toBeInTheDocument();
});

it('disables manual checking while checking and distinguishes failure from no updates', async () => {
  const onCheckUpdate = vi.fn();
  const onReplayGuide = vi.fn();
  const { rerender } = render(<AboutPanel {...props} checkStatus="checking" onCheckUpdate={onCheckUpdate} onReplayGuide={onReplayGuide} />);
  const check = screen.getByRole('button', { name: '检查更新' });
  expect(check).toBeDisabled();
  const replay = screen.getByRole('button', { name: '重新查看引导' });
  expect(replay).toBeEnabled();
  await userEvent.click(replay);
  expect(onReplayGuide).toHaveBeenCalledOnce();
  expect(onCheckUpdate).not.toHaveBeenCalled();
  expect(screen.getByRole('status')).toHaveTextContent('正在检查更新…');
  await userEvent.click(check);
  expect(onCheckUpdate).not.toHaveBeenCalled();

  rerender(<AboutPanel {...props} checkStatus="error" onCheckUpdate={onCheckUpdate} />);
  expect(check).toBeEnabled();
  expect(screen.getByRole('alert')).toHaveTextContent('暂时无法检查更新，请稍后重试。');
  expect(screen.queryByText('当前没有可用更新。')).not.toBeInTheDocument();
  await userEvent.click(check);
  expect(onCheckUpdate).toHaveBeenCalledOnce();

  rerender(<AboutPanel {...props} checkStatus="upToDate" onCheckUpdate={onCheckUpdate} />);
  expect(screen.getByRole('status')).toHaveTextContent('当前没有可用更新。');
});

it('shows release notes as text and a localized fallback when they are empty', () => {
  const update = { version: '0.3.1', notes: '<b>Release notes</b>', downloadUrl: 'https://www.versadown.com/#gate' };
  const { rerender } = render(<AboutPanel {...props} update={update} checkStatus="available" />);
  const replay = screen.getByRole('button', { name: '重新查看引导' });
  expect(replay).toBeVisible();
  expect(replay).toBeEnabled();
  const notes = screen.getByText('<b>Release notes</b>');
  expect(notes.querySelector('b')).toBeNull();
  expect(screen.getByRole('button', { name: '去官网下载' })).toBeVisible();

  rerender(<AboutPanel {...props} update={{ ...update, notes: '' }} checkStatus="available" />);
  expect(screen.getByText('前往官网查看本次更新内容。')).toBeVisible();

  rerender(<AboutPanel {...props} update={update} checkStatus="error" openUpdateFailed />);
  expect(screen.getAllByRole('alert')).toHaveLength(1);
  expect(screen.getByRole('alert')).toHaveTextContent('无法打开官网，请重试或在浏览器中访问 www.versadown.com。');
  expect(screen.queryByText('暂时无法检查更新，请稍后重试。')).not.toBeInTheDocument();
  rerender(<AboutPanel {...props} update={update} checkStatus="error" openUpdateFailed hideFeedback />);
  expect(screen.queryByRole('alert')).not.toBeInTheDocument();
  expect(screen.queryByRole('status')).not.toBeInTheDocument();
  expect(screen.getByText('<b>Release notes</b>')).toBeVisible();
  expect(screen.getByRole('button', { name: '去官网下载' })).toBeVisible();
});
