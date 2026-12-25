# 微博热搜存档

https://weibo-archive.github.io

- `page/`：网页，纯静态文件，不需要构建。本地试用：`npx serve page`
- `index_builder/`：从存档生成话题索引，网页首页和搜索都读它。每次抓完由数据仓库运行，存在当年数据仓库的 `index` 分支，每次覆盖
- `crawler/`：爬虫。代码在这里，运行在一年一个的数据仓库里，见 [crawler/README.md](crawler/README.md)
- 数据：2021 至 2026 年在 [data-2021-2026](https://github.com/weibo-archive/data-2021-2026)，是 [yetanothercheer/Archive](https://github.com/yetanothercheer/Archive) 的 fork，不会自动同步。2027 年起每年一个 `data-年份` 仓库。

## 每年换数据仓库

1. 按 [crawler/README.md](crawler/README.md) 建新仓库。
2. 把索引复制过去，例如从 2027 到 2028：
   ```sh
   git clone --bare --single-branch -b index https://github.com/weibo-archive/data-2027 index.git
   git -C index.git push https://github.com/weibo-archive/data-2028 index
   ```
3. 把 `page/source.js` 里的 `INDEX` 改成新仓库。

索引坏了可以全部重算，要两三个小时，之后把结果推到 `index` 分支：
`node index_builder/build_index.mjs <空文件夹> https://github.com/weibo-archive/data-2021-2026 https://github.com/weibo-archive/data-2027 ...`
