# 微博存档爬虫

抓微博热搜榜、每个话题下的微博和热评，写进一年一个的数据仓库。数据格式见 [FORMAT.md](FORMAT.md)。

## 怎么跑

需要 Node 22 以上和本机的 Google Chrome。

```sh
npm ci
npm test
node src/main.js --out /tmp/archive --max-topics 3   # 小规模试跑
node src/main.js --out <数据仓库>                     # 正常一轮，最多约 10 分钟
```

退出码 0 表示正常；1 表示中途停了，或失败太多。两种情况下已经抓到的都会写进文件。

## 怎么抓

- Chrome 只在开头打开一次微博，领一个匿名访客身份，之后直接请求接口。不登录。
- 请求一个接一个地发，中间随机停 1 到 3 秒。
- 被拒绝时依次等 30、60、120 秒；连续 3 个请求都失败就结束这一轮。
- 每轮先记一次热搜榜，再按顺序抓话题：上次没抓完的、新上榜的、距上次抓取满 4 小时还在榜上的。榜上其余话题这一轮不抓。
- 每个话题抓热门、实时各一页；长文只展开热门里的；热评只抓评论最多的 3 条热门微博。
- 抓满 8 分钟就不再开始新话题，没抓的记在 `left` 里，下一轮优先。

## 设置

| 设置 | 现在 | 含义 |
|---|---|---|
| 环境 `wait-crawl` 的等待时间（数据仓库 Settings > Environments） | 25 分钟 | 一轮结束后隔多久跑下一轮 |
| `crawl.yml` 里的 `MINUTES` | 8 | 一轮抓多久 |
| `crawl.yml` 里的 `REFRESH_HOURS` | 4 | 话题隔多久更新一次 |

## 部署

1. 新建公开仓库，例如 `data-2027`，把 `data-repo/` 里的内容（含 `.github`）放进去推送。
2. 建好等待用的环境，没有它就不会自动接下一轮：
   `gh api -X PUT repos/weibo-archive/data-2027/environments/wait-crawl -F wait_timer=25`
3. 在它的 Actions 里手动运行一次 Crawl。之后约每 30 分钟自动运行一轮。

GitHub 自带的定时不可靠，所以每轮结束后由 `crawl-next.yml` 等 25 分钟再启动下一轮，等待时不占用运行机器。定时只用来在接力断掉时重新接上。

每轮抓完还会接着更新网站的索引，存在数据仓库的 `index` 分支。新仓库要先从上一年的仓库复制这个分支，见[根目录的 README](../README.md)。索引失败不影响抓取和下一轮。

推送用数据仓库自带的 token，不用另外建。爬虫代码默认取自 `weibo-archive/weibo-archive.github.io`；要换地方，在数据仓库里设变量 `CRAWLER_REPOSITORY`。

每年换仓库时重复以上步骤，再停掉旧仓库里的两个 workflow。

## 文件

| 文件 | 作用 |
|---|---|
| `src/client.js` | 访客身份、请求间隔、退避 |
| `src/parse.js` | 把接口返回变成存档格式 |
| `src/crawl.js` | 一轮的流程 |
| `src/store.js` | 读写存档文件 |
| `scripts/commit.sh` | 提交并推送 |
