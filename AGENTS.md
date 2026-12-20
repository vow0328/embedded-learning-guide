# 项目维护说明

- `docs/` 是指南正文；`README.md` 是指南入口。
- `roadmap/` 是技术关系图和岗位学习路线图的网页源码；`scripts/roadmap_topics.json` 是技术点、关系和岗位路线的维护数据。
- `scripts/build_roadmap.py` 从路线数据和指南正文生成 `roadmap/data.js` 与 `roadmap/content/`。这两处是构建产物，不要手动修改或提交。
- 路线图的预览和博客同步步骤见 `roadmap/README.md`。博客中的 `source/roadmap` 是同步副本，修改网页时应以本仓库的 `roadmap/` 为准。
- 保留现有未提交改动，不要默认覆盖用户的路线草稿、博客内容或部署状态。
