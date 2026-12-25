export const user = (id, extra = {}) => ({ id, screen_name: `user${id}`, verified_type: -1, followers_count: '12', ...extra });

export const mblog = (id, extra = {}) => ({
  id: String(id), bid: `b${id}`, created_at: 'Fri Dec 25 00:16:38 +0800 2026', text: `post ${id}`,
  user: user(1), attitudes_count: 3, comments_count: 0, reposts_count: 1, pic_ids: [], isLongText: false, ...extra,
});

export const boardData = (...titles) => ({
  cards: [
    {
      card_type: 11, title: '实时热点，每分钟更新一次',
      card_group: titles.map((desc, i) => ({ desc, itemid: `i${i}`, pic: 'https://x/img_search_1.png', desc_extr: 1000 - i })),
    },
  ],
});

export const page = (...posts) => ({ cards: posts.map((m) => ({ card_type: 9, mblog: m })) });
