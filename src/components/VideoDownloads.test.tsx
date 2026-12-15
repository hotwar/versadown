import { act, render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { vi } from 'vitest';
import { NewDownloadDialog } from './NewDownloadDialog';
import { selectedResourceIds, type DownloadDraftItem } from './useDownloadDraftBatch';
import { videoConfirmation } from '../lib/webVideo';
import type { VideoPreview } from '../lib/types';

it('shows WeChat recognition and browser recovery in the header entry too', async () => {
  const input = 'https://mp.weixin.qq.com/s/article';
  let fail!: (reason: unknown) => void;
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="header" initialInput={input}
    onParse={() => new Promise((_resolve, reject) => { fail = reject; })} onClose={() => {}} />);
  expect(screen.getByText('微信公众号视频')).toBeVisible();
  await user.click(screen.getByRole('button', { name: '开始解析下载' }));
  expect(screen.getByText('正在读取文章视频…')).toBeVisible();
  await act(async () => { fail(new Error('文章响应超时')); });
  expect(screen.getByRole('button', { name: '在浏览器打开文章' })).toBeEnabled();
});

it('identifies a WeChat article while loading and offers recovery without downloading HTML', async () => {
  const input = 'https://mp.weixin.qq.com/s/example';
  let fail!: (reason: unknown) => void;
  const prepare = vi.fn().mockImplementationOnce(() => new Promise((_resolve, reject) => { fail = reject; }));
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={input}
    onScan={async () => [{ input, valid: true, kind: 'web_video', canProbeVideo: true }]}
    onParse={prepare} onSubmitBatch={vi.fn()} onClose={() => {}} />);
  expect(await screen.findByText('微信公众号视频')).toBeVisible();
  expect(screen.getByText('正在读取文章视频 · 可随时移除此项')).toBeVisible();
  expect(screen.getByRole('button', { name: `移除 ${input}` })).toBeEnabled();
  await act(async () => { fail(new Error('文章响应超时，请重试')); });
  expect(screen.getByText('文章响应超时，请重试')).toBeVisible();
  expect(screen.getByRole('button', { name: '在浏览器打开文章' })).toBeEnabled();
  expect(screen.queryByRole('button', { name: '改为普通下载' })).not.toBeInTheDocument();
  expect(screen.getByRole('button', { name: '开始下载' })).toBeDisabled();
  prepare.mockRejectedValueOnce(new Error('微信要求浏览器验证'));
  await user.click(screen.getByRole('button', { name: '重试' }));
  expect(await screen.findByText('微信要求浏览器验证')).toBeVisible();
  expect(prepare).toHaveBeenCalledTimes(2);
});

it('keeps same-resolution videos independent through partial submission and refresh', async () => {
  const input = 'https://mp.weixin.qq.com/s/article';
  let generation = 0;
  const prepare = async () => {
    const version = ++generation;
    return { confirmation: videoConfirmation({ previewId: `article-${version}`, mediaId: 'article', pageUrl: input, title: '两段视频', site: 'WeChat', thumbnail: null, duration: null,
      formats: ['one', 'two'].map((videoId, index) => ({ id: `${videoId}-${version}`, videoId, videoIndex: index + 1, videoCount: 2,
        width: 540, height: 960, ext: 'mp4', bytes: null, estimated: false })) }) };
  };
  const submit = vi.fn(async (items: DownloadDraftItem[]) => [{ id: items[0].id, resourceIds: [`two-${generation}`], message: '下载选项已过期' }]);
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={input} onScan={async () => [{ input, valid: true, kind: 'web_video' }]}
    onParse={prepare} onSubmitBatch={submit} onClose={() => {}} />);
  const card = within(await screen.findByRole('article', { name: '两段视频' }));
  expect(card.getByRole('checkbox', { name: '视频 1 / 2 · 540 × 960' })).toBeChecked();
  expect(card.getByRole('checkbox', { name: '视频 2 / 2 · 540 × 960' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  expect(card.queryByRole('checkbox', { name: '视频 1 / 2 · 540 × 960' })).toBeNull();
  await user.click(card.getByRole('button', { name: '重新解析' }));
  const refreshed = within(await screen.findByRole('article', { name: '两段视频' }));
  expect(refreshed.queryByRole('checkbox', { name: '视频 1 / 2 · 540 × 960' })).toBeNull();
  expect(refreshed.getByRole('checkbox', { name: '视频 2 / 2 · 540 × 960' })).toBeChecked();
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  expect(selectedResourceIds(submit.mock.calls[1][0][0])).toEqual(['two-2']);
});

it('shows every video from one post and submits each selected preview independently', async () => {
  const pageUrl = 'https://x.com/Ekimko/status/2111347724071088497';
  const videos: VideoPreview[] = [1, 2, 3].map(index => ({
    mediaId: `media-${index}`, previewId: `preview-${index}`, pageUrl, title: `Post video ${index}`,
    site: 'Twitter', duration: 20, thumbnail: null,
    formats: [
      { id: '720', width: 1280, height: 720, ext: 'mp4', bytes: null, estimated: true },
      { id: '360', width: 640, height: 360, ext: 'mp4', bytes: null, estimated: true },
    ],
  }));
  const submit = vi.fn().mockResolvedValue(undefined);
  const discard = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={pageUrl}
    onScan={async () => [{ input: pageUrl, valid: true, kind: 'web_video' }]}
    onParse={async () => ({ videos })} onDiscardPrepared={discard} onSubmitBatch={submit} onClose={() => {}} />);
  const first = within(await screen.findByRole('article', { name: 'Post video 1' }));
  const second = within(screen.getByRole('article', { name: 'Post video 2' }));
  const third = within(screen.getByRole('article', { name: 'Post video 3' }));
  expect(first.getByRole('checkbox', { name: '1280 × 720' })).toBeChecked();
  await user.click(second.getByRole('checkbox', { name: '640 × 360' }));
  await user.click(second.getByRole('checkbox', { name: '1280 × 720' }));
  await user.click(third.getByRole('checkbox', { name: /Post video 3/ }));
  await user.click(screen.getByRole('button', { name: '开始下载' }));
  const selected: DownloadDraftItem[] = submit.mock.calls[0][0];
  expect(selected.map(item => [item.result?.confirmation?.video?.previewId, selectedResourceIds(item)])).toEqual([
    ['preview-1', ['720']], ['preview-2', ['360']],
  ]);
  expect(screen.queryByRole('article', { name: 'Post video 1' })).not.toBeInTheDocument();
  expect(screen.queryByRole('article', { name: 'Post video 2' })).not.toBeInTheDocument();
  expect(screen.getByRole('article', { name: 'Post video 3' })).toBeVisible();
  expect(discard).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '清空' }));
  expect(discard).toHaveBeenCalledWith('video-page:preview-3');
});

it('opens already parsed header videos without extracting the page again', async () => {
  const pageUrl = 'https://x.com/example/status/123';
  const videos: VideoPreview[] = [1, 2, 3].map(index => ({
    mediaId: String(index), previewId: `header-${index}`, pageUrl, title: `Header video ${index}`,
    site: 'Twitter', duration: null, thumbnail: null,
    formats: [{ id: '720', width: 1280, height: 720, ext: 'mp4', bytes: null, estimated: true }],
  }));
  const scan = vi.fn();
  const prepare = vi.fn();
  const discard = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  const onClose = vi.fn();
  const props = { initialInput: pageUrl, initialVideos: videos, onScan: scan, onParse: prepare, onDiscardPrepared: discard, onSubmitBatch: vi.fn(), onClose };
  const { rerender } = render(<NewDownloadDialog open placement="modal" {...props} />);
  await screen.findByRole('article', { name: 'Header video 3' });
  expect(scan).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '取消' }));
  expect(onClose).toHaveBeenCalledOnce();
  expect(discard).not.toHaveBeenCalled();
  rerender(<NewDownloadDialog open={false} placement="modal" {...props} />);
  rerender(<NewDownloadDialog open placement="modal" {...props} />);
  expect(screen.getByRole('article', { name: 'Header video 3' })).toBeVisible();
  expect(scan).not.toHaveBeenCalled();
  expect(prepare).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', { name: '清空' }));
  expect(discard.mock.calls.map(([id]) => id).sort()).toEqual(['video-page:header-1', 'video-page:header-2', 'video-page:header-3']);
});

it('selects exact resolutions across pages and submits working pages even when one link fails', async () => {
  const cases = ['https://youtu.be/jNQXAC9IVRw', 'https://www.bilibili.com/video/BV1bK411W797', 'https://youtu.be/unavailable'];
  const mk = (url: string): VideoPreview => ({
    mediaId: url, previewId: url === cases[0] ? 'preview-1' : 'preview-2', pageUrl: url, site: url === cases[0] ? 'YouTube' : 'Bilibili', title: url === cases[0] ? 'At the zoo' : '合唱',
    thumbnail: null, duration: 70, formats: [
      { id: 'v1+a', width: 1920, height: 1080, ext: 'mp4', bytes: null, estimated: true },
      { id: 'v2', width: 640, height: 360, ext: 'mp4', bytes: 2000000, estimated: false },
    ],
  });
  const user = userEvent.setup();
  const submit = vi.fn();
  render(<NewDownloadDialog open placement="modal" initialInput={cases.join('\n')}
    onScan={async () => cases.map(input => ({input, valid: true, kind: 'web_video'}))}
    onParse={async url => { if (url === cases[2]) throw new Error('视频已下架'); return { confirmation: videoConfirmation(mk(url)) }; }}
    onSubmitBatch={submit} onClose={() => {}} />);
  const zoo = within(await screen.findByRole('article', { name: 'At the zoo' }));
  const singing = within(screen.getByRole('article', { name: '合唱' }));
  expect(zoo.getByRole('checkbox',{name:'1920 × 1080'})).toBeChecked();
  await user.click(zoo.getByRole('checkbox',{name:'640 × 360'}));
  await user.click(singing.getByRole('checkbox',{name:/合唱/}));
  expect(singing.getByRole('checkbox',{name:'1920 × 1080'})).not.toBeChecked();
  await user.click(singing.getByRole('checkbox',{name:'640 × 360'}));
  expect(singing.getByRole('checkbox',{name:'1920 × 1080'})).not.toBeChecked();
  expect(screen.getByText('视频已下架')).toBeVisible();
  await user.click(screen.getByRole('button', { name:'开始下载' }));
  const selected: DownloadDraftItem[] = submit.mock.calls[0][0];
  expect(selected.map(item => [item.input, selectedResourceIds(item)])).toEqual([
    [cases[0], ['v1+a','v2']], [cases[1], ['v2']],
  ]);
});

it('keeps other selections through automatic probe failure, ordinary fallback and another probe', async () => {
  const direct = 'https://example.test/article';
  const other = 'https://vimeo.com/12345';
  const submit = vi.fn().mockResolvedValue(undefined);
  const discard = vi.fn().mockResolvedValue(undefined);
  const prepare = vi.fn(async (input: string, _code?: string, probe?: boolean) => {
    if (input === direct && probe) throw new Error('没有找到视频');
    if (input === direct) return {confirmation:{taskId:'pending-direct', title:'文章', resources:[], processing:[], requiresConfirmation:true}};
    return { confirmation:videoConfirmation({ mediaId:'video', previewId:'video-id', pageUrl:other, title:'短片', site:'Vimeo', thumbnail:null, duration:25,
      formats: [{id:'a',width:0,height:720,ext:'webm',bytes:null,estimated:true},{id:'b',width:0,height:0,ext:'mp4',bytes:null,estimated:true}] }) };
  });
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={direct + '\n' + other}
    onScan={async () => [{input:direct,valid:true,kind:'direct',canProbeVideo:true},{input:other,valid:true,kind:'web_video'}]}
    onParse={prepare} onDiscardPrepared={discard} onSubmitBatch={submit} onClose={() => {}} />);
  const card = within(await screen.findByRole('article', {name:'短片'}));
  await user.click(card.getByRole('checkbox', {name:'默认画质 · 分辨率未知'}));
  expect(card.getByRole('checkbox', {name:'720p'})).toBeChecked();
  expect(await screen.findByText('没有找到视频')).toBeVisible();
  expect(prepare).toHaveBeenCalledWith(direct, undefined, true);
  expect(discard).not.toHaveBeenCalled();
  await user.click(screen.getByRole('button', {name:'改为普通下载'}));
  expect(await screen.findByText('文章')).toBeVisible();
  expect(prepare).toHaveBeenCalledWith(direct, undefined, false);
  await user.click(screen.getByRole('button', {name:'查找网页中的视频'}));
  expect(await screen.findByText('没有找到视频')).toBeVisible();
  expect(prepare).toHaveBeenCalledWith(direct, undefined, true);
  expect(discard).toHaveBeenCalledWith('pending-direct');
  expect(screen.getByRole('button', {name:'改为普通下载'})).toBeEnabled();
  expect(card.getByRole('checkbox', {name:'默认画质 · 分辨率未知'})).toBeChecked();
  await user.click(screen.getByRole('button',{name:'开始下载'}));
  expect(submit.mock.calls[0][0].map((item: DownloadDraftItem) => [item.input, selectedResourceIds(item)])).toEqual([[other,['a','b']]]);
});

it('keeps only unfinished choices available after partial video submission', async () => {
  const input = 'https://vimeo.com/12345';
  let generation = 0;
  const prepare = async () => {
    const version = ++generation;
    return { confirmation:videoConfirmation({ mediaId:'partial', previewId:'partial-' + version, pageUrl:input, title:'短片', site:'Vimeo', thumbnail:null, duration:25,
      formats:[{id:'large-'+version,width:1280,height:720,ext:'mp4',bytes:null,estimated:true},{id:'small-'+version,width:640,height:360,ext:'mp4',bytes:null,estimated:true}] }) };
  };
  const submit = vi.fn(async (items:DownloadDraftItem[]) => [{id:items[0].id,resourceIds:['small-'+generation],message:'下载选项已过期'}]);
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={input} onScan={async () => [{input,valid:true,kind:'web_video'}]}
    onParse={prepare} onSubmitBatch={submit} onClose={() => {}} />);
  const card = within(await screen.findByRole('article',{name:'短片'}));
  await user.click(card.getByRole('checkbox',{name:'640 × 360'}));
  const accept = screen.getByRole('button',{name:'开始下载'});
  await user.click(accept);
  expect(await card.findByText('下载选项已过期')).toBeVisible();
  expect(card.queryByRole('checkbox',{name:'1280 × 720'})).toBeNull();
  expect(card.getByRole('checkbox',{name:'640 × 360'})).toBeChecked();
  await user.click(accept);
  expect(selectedResourceIds(submit.mock.calls[1][0][0])).toEqual(['small-1']);
  await user.click(card.getByRole('button',{name:'重新解析'}));
  const refreshed = within(await screen.findByRole('article',{name:'短片'}));
  expect(refreshed.queryByRole('checkbox',{name:'1280 × 720'})).toBeNull();
  expect(refreshed.getByRole('checkbox',{name:'640 × 360'})).toBeChecked();
  await user.click(accept);
  expect(selectedResourceIds(submit.mock.calls[2][0][0])).toEqual(['small-2']);
});

it('automatically shows an embedded-video preview in the same card as dedicated video sites', async () => {
  const page = 'https://example.test/embedded';
  const submit = vi.fn().mockResolvedValue(undefined);
  const user = userEvent.setup();
  render(<NewDownloadDialog open placement="modal" initialInput={page} onScan={async () => [
    {input:page,valid:true,kind:'direct',canProbeVideo:true},
  ]} onParse={async (_input, _code, probe) => probe
    ? {confirmation:videoConfirmation({mediaId:'embedded',previewId:'embedded',pageUrl:page,title:'嵌入视频',site:'example.test',thumbnail:null,duration:null,
      formats:[{id:'width-only',width:960,height:0,ext:'mp4',bytes:null,estimated:false}]})}
    : {confirmation:{taskId:'direct-draft',title:'普通网页',resources:[],processing:[],requiresConfirmation:true}}}
    onDiscardPrepared={async () => {}} onSubmitBatch={submit} onClose={() => {}} />);
  const card = within(await screen.findByRole('article', {name:'嵌入视频'}));
  expect(screen.queryByText('普通网页')).not.toBeInTheDocument();
  expect(card.getByRole('checkbox', {name:'宽 960 像素'})).toBeChecked();
  await user.click(screen.getByRole('button',{name:'开始下载'}));
  const [item] = submit.mock.calls[0][0];
  expect(item.result.confirmation.taskId).toBe('video-page:embedded');
  expect(selectedResourceIds(item)).toEqual(['width-only']);
});
