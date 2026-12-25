# 微博热搜存档

https://weibo-archive.github.io

- `page/`：网页，纯静态文件，不需要构建。本地试用：`npx serve page`
- `index_builder/`：从存档生成话题索引，存在本仓库的 `index` 分支，网页搜索时读它
- `crawler/`：爬虫。代码在这里，运行在一年一个的数据仓库里，见 [crawler/README.md](crawler/README.md)
- 2021 至 2026 年的数据在 [yetanothercheer/Archive](https://github.com/yetanothercheer/Archive)，这里只读取，不写入
