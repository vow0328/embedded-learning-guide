# 路线图维护说明

本目录是技术关系图和岗位学习路线图的网页源码。教程正文在 `docs/`，技术点和岗位路线数据在 `scripts/roadmap_topics.json`，由 `scripts/build_roadmap.py` 生成网页需要的数据与站内阅读页。

## 本地预览

在仓库根目录运行，需要 Python 3：

```powershell
python scripts/build_roadmap.py
python -m http.server 4001 --bind 127.0.0.1
```

打开 `http://127.0.0.1:4001/roadmap/`；岗位学习路线入口为 `/roadmap/route/`。如果 4001 已被占用，可以把命令中的端口改为其他空闲端口。生成的 `roadmap/data.js` 和 `roadmap/content/` 不纳入版本管理，需要时重新生成。

## 修改和同步

1. 修改网页时编辑本目录的 HTML、CSS、JavaScript；修改技术点、关系或岗位路线时编辑 `scripts/roadmap_topics.json`；修改教程内容时编辑 `docs/`。
2. 运行 `python scripts/build_roadmap.py`，在本地检查关系图、岗位路线、教程链接和站内阅读页。
3. 将构建结果同步到博客的路线图目录。例如本机博客目录是 `D:\project\blog` 时，在仓库根目录运行：

   ```powershell
   python scripts/sync_roadmap.py --target D:\project\blog\source\roadmap
   ```

4. 在博客目录执行 `npm run build`，并检查生成后的 `public/roadmap/`。同步脚本不会部署或推送，也不会删除目标目录中的额外文件；博客源码目录是发布用副本，后续应继续在本仓库修改。

同步前先确认目标路径及其中的改动：同名路线图文件和生成的 `content/doc-*.html` 会被覆盖。岗位路线的浏览器本地草稿保存在浏览器存储中，源码同步不会替代草稿导出备份。
