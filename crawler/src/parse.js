import * as cheerio from 'cheerio';
import { beijing } from './time.js';

const TOP_COMMENTS = 5;
const TAGS = { 1: '新', 2: '热' };

/** Drops the keys that have nothing to say, so that lines stay short. */
function compact(object) {
  return Object.fromEntries(
    Object.entries(object).filter(
      ([, v]) => v !== undefined && v !== null && v !== '' && v !== false && !(Array.isArray(v) && v.length === 0),
    ),
  );
}

const time = (value) => (value ? beijing(new Date(value)) : undefined);

function originalUrl(href) {
  const url = new URL(href, 'https://m.weibo.cn');
  return url.hostname === 'weibo.cn' && url.pathname === '/sinaurl' ? (url.searchParams.get('u') ?? url.href) : url.href;
}

/** Turns Weibo's HTML into plain text, its #topics# and its links. */
export function parseHtml(html) {
  const $ = cheerio.load(html ?? '', null, false);
  $('br').replaceWith('\n');
  $('img[alt]').each((_, img) => void $(img).replaceWith($('<i>').text($(img).attr('alt'))));
  const tags = [];
  const links = [];
  $('a').each((_, a) => {
    const text = $(a).text().trim();
    const href = $(a).attr('href') ?? '';
    const tag = text.match(/^#(.+)#$/);
    if (tag) tags.push(tag[1]);
    else if (href && !/^\/(status|n)\//.test(href) && !text.startsWith('@')) links.push({ text, url: originalUrl(href) });
  });
  return { text: $.root().text().trim(), tags: [...new Set(tags)], links };
}

function parseBoardItems(cards) {
  let rank = 0;
  return cards
    .filter((c) => c.desc && c.itemid)
    .map((c) => {
      // desc_extr is a number, or a category and a number such as "综艺 294542".
      const [, kind, heat] = String(c.desc_extr ?? '').match(/^(\D*?)\s*(\d+)?$/) ?? [];
      const flag = Number(c.icon?.match(/\/(\d+)_\d+\.png/)?.[1]) || undefined;
      const ad = Boolean(c.promotion);
      const pinned = /stick/.test(c.pic ?? '');
      return compact({
        rank: ad || pinned ? undefined : ++rank,
        title: c.desc,
        heat: heat && Number(heat),
        kind,
        tag: TAGS[flag],
        flag,
        ad,
        pinned,
      });
    });
}

/** The three lists on the hot search page. Throws when the main one is missing. */
export function parseBoard(data) {
  const groups = data?.cards ?? [];
  const named = (name) =>
    groups.find((g) => g.title?.includes(name) || g.card_group?.some((c) => c.title?.includes(name)))?.card_group ?? [];
  const hot = parseBoardItems(named('实时热点'));
  if (!hot.some((item) => item.heat)) throw new Error('hot search list not found in the response');
  return { hot, rising: parseBoardItems(named('实时上升')), ent: parseBoardItems(named('文娱')) };
}

/** Every post on a search results page, including the ones inside card groups. */
export function postsIn(data) {
  return (data?.cards ?? [])
    .flatMap((card) => [card, ...(card.card_group ?? [])])
    .map((card) => card.mblog)
    .filter((m) => m?.id && m.user);
}

export const counts = (m) => ({ likes: m.attitudes_count, comments: m.comments_count, reposts: m.reposts_count });

function parseUser(u) {
  return compact({
    id: String(u.id),
    name: u.screen_name,
    vtype: u.verified_type,
    verified: u.verified_reason,
    followers: u.followers_count,
  });
}

function parseAttachment(info) {
  if (!info || info.type === 'search_topic') return {};
  if (info.type === 'video') {
    return {
      video: compact({
        title: info.title || info.page_title,
        cover: info.page_pic?.url,
        seconds: info.media_info?.duration,
        plays: info.play_count,
        oid: info.object_id,
      }),
    };
  }
  return { card: compact({ type: info.type, title: info.page_title, url: info.page_url }) };
}

/** `longText` is the full HTML of a long post, when it could be fetched. */
export function parsePost(m, { seen, topic, longText } = {}) {
  const source = m.source && m.source !== m.user?.verified_reason ? m.source : undefined;
  return compact({
    id: String(m.id),
    bid: m.bid,
    seen,
    topic,
    at: time(m.created_at),
    ...parseHtml(longText ?? m.text),
    truncated: Boolean(m.isLongText) && !longText,
    user: m.user && parseUser(m.user),
    region: m.region_name?.replace(/^发布于\s*/, ''),
    source: source && parseHtml(source).text,
    edits: m.edit_count || undefined,
    ad: m.ad_state === 1,
    ...counts(m),
    pics: m.pic_ids,
    ...parseAttachment(m.page_info),
    repost_of: m.retweeted_status && parsePost(m.retweeted_status),
  });
}

/** Keeps the first few comments, without anything that says who wrote them. */
export function parseComments(data, post, at) {
  return {
    post: String(post.id),
    at,
    total: data?.total_number ?? 0,
    top: (data?.data ?? []).slice(0, TOP_COMMENTS).map((c) =>
      compact({
        id: String(c.id),
        at: time(c.created_at),
        text: parseHtml(c.text).text,
        likes: c.like_count,
        replies: c.total_number,
        by_author: c.user?.id !== undefined && c.user.id === post.user.id,
      }),
    ),
  };
}
