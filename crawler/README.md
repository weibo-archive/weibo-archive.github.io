# 微博存档爬虫

抓微博热搜榜、每个话题下的微博和热评，写进一年一个的数据仓库。数据格式见 [FORMAT.md](FORMAT.md)。

## 怎么跑

需要 Node 22 以上和本机的 Google Chrome。

```sh
npm ci
npm test
node src/main.js --out /tmp/archive --boards 1 --max-topics 3   # 小规模试跑
node src/main.js --out <数据仓库>                                # 完整一轮，约 50 到 55 分钟
```

退出码 0 表示正常；1 表示中途停了，或失败太多。两种情况下已经抓到的都会写进文件。

## 怎么抓

- Chrome 只在开头打开一次微博，领一个匿名访客身份，之后直接请求接口。不登录。
- 请求一个接一个地发，中间随机停 1 到 3 秒。
- 被拒绝时依次等 30、60、120 秒；连续 3 个请求都失败就结束这一轮。
- 每 10 分钟记一次热搜榜，中间的时间抓内容。顺序是：所有话题的列表、新微博的长文、热评。
- 55 分钟后不再抓内容，剩下的记在 `missed` 里。

## 部署

1. 新建公开仓库，例如 `data-2027`，把 `data-repo/` 里的内容（含 `.github`）放进去推送。
2. 在它的 Actions 里手动运行一次 Crawl。之后每小时约一轮，自动运行。

推送用数据仓库自带的 token，不用另外建。爬虫代码默认取自 `weibo-archive/weibo-archive.github.io`；要换地方，在数据仓库里设变量 `CRAWLER_REPOSITORY`。

每年换仓库时重复以上步骤，再停掉旧仓库里的 workflow。

## 文件

| 文件 | 作用 |
|---|---|
| `src/client.js` | 访客身份、请求间隔、退避 |
| `src/parse.js` | 把接口返回变成存档格式 |
| `src/crawl.js` | 一轮的流程 |
| `src/store.js` | 读写存档文件 |
| `scripts/commit.sh` | 提交并推送 |
