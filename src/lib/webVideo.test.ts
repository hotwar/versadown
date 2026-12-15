import { expect, it } from 'vitest';
import { isWechatArticle, videoConfirmation } from './webVideo';

it('identifies only native WeChat article URLs, including signed query links', () => {
  for (const url of [
    'https://mp.weixin.qq.com/s/example',
    'https://mp.weixin.qq.com/s?__biz=abc%3D%3D&mid=123&idx=1&sn=signature&scene=1',
    'https://mp.weixin.qq.com/s?__biz=abc&mid=123&idx=1&sn=&sn=signature',
    'http://mp.weixin.qq.com/s/article_id-1',
  ]) expect(isWechatArticle(url)).toBe(true);
  for (const url of [
    'https://mp.weixin.qq.com.evil.test/s/article',
    'https://evil.test/?url=https://mp.weixin.qq.com/s/article',
    'https://mp.weixin.qq.com@evil.test/s/article',
    'https://user@mp.weixin.qq.com/s/article',
    'https://mp.weixin.qq.com:8443/s/article',
    'ftp://mp.weixin.qq.com/s/article',
    'https://mp.weixin.qq.com/s/',
    'https://mp.weixin.qq.com/s/article/extra',
    'https://mp.weixin.qq.com/s?__biz=abc&mid=123&idx=1',
    'https://mp.weixin.qq.com/s?__biz=abc&mid=123&idx=1&sn=',
    'https://mp.weixin.qq.com/mp/profile_ext',
    `https://mp.weixin.qq.com/s/${'a'.repeat(129)}`,
  ]) expect(isWechatArticle(url)).toBe(false);
});

it('selects the best listed format for each article video and names same-size choices separately', () => {
  const result = videoConfirmation({
    previewId: 'article', mediaId: 'article', pageUrl: 'https://mp.weixin.qq.com/s/article', title: '两段视频', site: 'WeChat',
    thumbnail: null, duration: null,
    formats: [
      { id: 'one-high', videoId: 'wxv_one', videoIndex: 1, videoCount: 2, width: 540, height: 960, ext: 'mp4', bytes: null, estimated: false },
      { id: 'one-low', videoId: 'wxv_one', videoIndex: 1, videoCount: 2, width: 360, height: 640, ext: 'mp4', bytes: null, estimated: false },
      { id: 'two-high', videoId: 'wxv_two', videoIndex: 2, videoCount: 2, width: 540, height: 960, ext: 'mp4', bytes: null, estimated: false },
    ],
  });
  expect(result.resources.map(r => [r.id, r.name, r.selected])).toEqual([
    ['one-high', '视频 1 / 2 · 540 × 960', true],
    ['one-low', '视频 1 / 2 · 360 × 640', false],
    ['two-high', '视频 2 / 2 · 540 × 960', true],
  ]);
});
