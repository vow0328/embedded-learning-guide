/* 嵌入式技术关系图 · 交互逻辑（无第三方依赖） */
(function () {
  'use strict';

  const data = window.ROADMAP_DATA;
  if (!data || !Array.isArray(data.topics)) {
    document.body.innerHTML = '<div class="noscript">路线图数据加载失败，请先运行 <code>python scripts/build_roadmap.py</code> 生成 data.js。</div>';
    return;
  }

  const SVG_NS = 'http://www.w3.org/2000/svg';
  const MOBILE_QUERY = '(max-width: 720px)';
  const MIN_SCALE = 0.25;
  const MAX_SCALE = 2.4;

  const topicMap = new Map(data.topics.map((t) => [t.id, t]));
  const clusterMap = new Map(data.clusters.map((c) => [c.id, c]));
  const bandMap = new Map(data.bands.map((b) => [b.id, b]));

  const topicsByCluster = new Map();
  data.topics.forEach((t) => {
    if (!topicsByCluster.has(t.cluster)) topicsByCluster.set(t.cluster, []);
    topicsByCluster.get(t.cluster).push(t);
  });
  const clustersByBand = new Map();
  data.clusters.forEach((c) => {
    if (!clustersByBand.has(c.band)) clustersByBand.set(c.band, []);
    clustersByBand.get(c.band).push(c);
  });

  // 邻接关系
  const neighborMap = new Map(
    data.topics.map((t) => [t.id, { prerequisites: [], successors: [], related: [] }])
  );
  data.edges.forEach((e) => {
    const from = neighborMap.get(e.from);
    const to = neighborMap.get(e.to);
    if (!from || !to) return;
    if (e.type === 'prereq') {
      from.successors.push(e.to);
      to.prerequisites.push(e.from);
    } else {
      from.related.push(e.to);
      to.related.push(e.from);
    }
  });

  const state = {
    selectedId: null,
    hoveredId: null,
    route: 'all',
    priority: 'all',
    query: '',
    view: 'map'
  };

  const view = {
    scale: 1,
    x: 0,
    y: 0,
    fitted: false,
    userMoved: false
  };

  const els = {
    root: document.documentElement,
    body: document.body,
    topbar: document.querySelector('.topbar'),
    searchInput: document.getElementById('searchInput'),
    searchClear: document.getElementById('searchClear'),
    themeToggle: document.getElementById('themeToggle'),
    routeTabs: document.getElementById('routeTabs'),
    prioritySelect: document.getElementById('prioritySelect'),
    showAllEdges: document.getElementById('showAllEdges'),
    resultCount: document.getElementById('resultCount'),
    viewMapBtn: document.getElementById('viewMapBtn'),
    viewListBtn: document.getElementById('viewListBtn'),
    mapView: document.getElementById('mapView'),
    viewport: document.getElementById('viewport'),
    world: document.getElementById('world'),
    bands: document.getElementById('bands'),
    clusters: document.getElementById('clusters'),
    topics: document.getElementById('topics'),
    edgesSvg: document.getElementById('edges'),
    edgeGroup: document.getElementById('edgeGroup'),
    listView: document.getElementById('listView'),
    panel: document.getElementById('panel'),
    panelContent: document.getElementById('panelContent'),
    panelBackdrop: document.getElementById('panelBackdrop'),
    zoomInBtn: document.getElementById('zoomInBtn'),
    zoomOutBtn: document.getElementById('zoomOutBtn'),
    zoomFitBtn: document.getElementById('zoomFitBtn')
  };

  const ESC_MAP = {
    '&': '&amp;',
    '<': '&lt;',
    '>': '&gt;',
    '"': '&quot;',
    "'": '&#39;'
  };

  function esc(value) {
    return String(value == null ? '' : value).replace(/[&<>"']/g, (ch) => ESC_MAP[ch]);
  }

  function clamp(value, min, max) {
    return Math.min(max, Math.max(min, value));
  }

  function bandStyle(band) {
    return `--band-color:${esc(band.color)};--band-rgb:${esc(band.rgb)};`;
  }

  /* ---------- 地图渲染 ---------- */

  function renderMap() {
    const { width, height } = data.canvas;
    els.world.style.width = width + 'px';
    els.world.style.height = height + 'px';
    els.edgesSvg.setAttribute('width', width);
    els.edgesSvg.setAttribute('height', height);
    els.edgesSvg.setAttribute('viewBox', `0 0 ${width} ${height}`);

    els.bands.innerHTML = data.bands
      .map((band, index) => {
        return (
          `<div class="band" style="left:${band.x}px;top:${band.y}px;width:${band.w}px;height:${band.h}px;${bandStyle(band)}">` +
          '<div class="band-head">' +
          `<span class="band-index">${String(index + 1).padStart(2, '0')}</span>` +
          `<span class="band-label">${esc(band.label)}</span>` +
          (band.subtitle ? `<span class="band-subtitle">${esc(band.subtitle)}</span>` : '') +
          '</div></div>'
        );
      })
      .join('');

    els.clusters.innerHTML = data.clusters
      .map((cluster) => {
        const band = bandMap.get(cluster.band);
        const count = topicsByCluster.get(cluster.id)?.length || cluster.count || 0;
        return (
          `<div class="cluster" style="left:${cluster.x}px;top:${cluster.y}px;width:${cluster.w}px;height:${cluster.h}px;${band ? bandStyle(band) : ''}">` +
          '<div class="cluster-head">' +
          '<span class="cluster-dot" aria-hidden="true"></span>' +
          `<span>${esc(cluster.label)}</span>` +
          `<span class="cluster-count">${count}</span>` +
          '</div></div>'
        );
      })
      .join('');

    renderEdges();
    renderTopics();
  }

  function renderEdges() {
    const frag = document.createDocumentFragment();
    data.edges.forEach((edge) => {
      const a = topicMap.get(edge.from);
      const b = topicMap.get(edge.to);
      if (!a || !b) return;
      const d = edgePath(a, b);
      if (!d) return;
      const path = document.createElementNS(SVG_NS, 'path');
      path.setAttribute('d', d);
      path.setAttribute('class', 'edge');
      path.dataset.from = edge.from;
      path.dataset.to = edge.to;
      frag.appendChild(path);
    });
    els.edgeGroup.replaceChildren(frag);
  }

  function edgePath(a, b) {
    const ca = { x: a.x + a.w / 2, y: a.y + a.h / 2 };
    const cb = { x: b.x + b.w / 2, y: b.y + b.h / 2 };
    const dx = cb.x - ca.x;
    const dy = cb.y - ca.y;
    if (dx === 0 && dy === 0) return '';

    const gap = 3;
    const sa = Math.min(
      dx === 0 ? Infinity : (a.w / 2 + gap) / Math.abs(dx),
      dy === 0 ? Infinity : (a.h / 2 + gap) / Math.abs(dy)
    );
    const sb = Math.min(
      dx === 0 ? Infinity : (b.w / 2 + gap) / Math.abs(dx),
      dy === 0 ? Infinity : (b.h / 2 + gap) / Math.abs(dy)
    );
    const p1 = { x: ca.x + dx * sa, y: ca.y + dy * sa };
    const p2 = { x: cb.x - dx * sb, y: cb.y - dy * sb };

    const vx = p2.x - p1.x;
    const vy = p2.y - p1.y;
    const len = Math.hypot(vx, vy);
    if (len < 1) return '';
    if (len < 20) {
      return `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} L ${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`;
    }

    const nx = -vy / len;
    const ny = vx / len;
    const bow = Math.min(56, len * 0.13);
    const c1 = {
      x: p1.x + vx * 0.35 + nx * bow,
      y: p1.y + vy * 0.35 + ny * bow
    };
    const c2 = {
      x: p1.x + vx * 0.65 + nx * bow,
      y: p1.y + vy * 0.65 + ny * bow
    };
    return (
      `M ${p1.x.toFixed(1)} ${p1.y.toFixed(1)} ` +
      `C ${c1.x.toFixed(1)} ${c1.y.toFixed(1)}, ${c2.x.toFixed(1)} ${c2.y.toFixed(1)}, ` +
      `${p2.x.toFixed(1)} ${p2.y.toFixed(1)}`
    );
  }

  function renderTopics() {
    const frag = document.createDocumentFragment();
    data.topics.forEach((topic, index) => {
      const band = bandMap.get(topic.band);
      const btn = document.createElement('button');
      btn.type = 'button';
      btn.className = 'topic';
      btn.dataset.topic = topic.id;
      btn.dataset.priority = topic.priority;
      btn.style.cssText =
        `left:${topic.x}px;top:${topic.y}px;width:${topic.w}px;height:${topic.h}px;` +
        `--i:${index};` +
        (band ? bandStyle(band) : '');
      btn.title = `${topic.label} · ${data.priorityLabels[topic.priority] || topic.priority}`;
      btn.innerHTML =
        `<span class="topic-label">${esc(topic.label)}</span>` +
        '<span class="topic-mark" aria-hidden="true"></span>';
      btn.addEventListener('click', () => openTopic(topic.id));
      btn.addEventListener('mouseenter', () => {
        state.hoveredId = topic.id;
        applyState();
      });
      btn.addEventListener('mouseleave', () => {
        if (state.hoveredId === topic.id) {
          state.hoveredId = null;
          applyState();
        }
      });
      frag.appendChild(btn);
    });
    els.topics.replaceChildren(frag);
  }

  /* ---------- 列表渲染 ---------- */

  function renderList() {
    const html = [];
    data.bands.forEach((band, bandIndex) => {
      const clusters = clustersByBand.get(band.id) || [];
      if (!clusters.length) return;
      html.push(
        `<section class="list-band" style="${bandStyle(band)}">` +
          '<header class="list-band-head">' +
          `<span class="band-index">${String(bandIndex + 1).padStart(2, '0')}</span>` +
          `<h2>${esc(band.label)}</h2>` +
          (band.subtitle ? `<p class="list-band-sub">${esc(band.subtitle)}</p>` : '') +
          '</header>'
      );

      clusters.forEach((cluster) => {
        const topics = topicsByCluster.get(cluster.id) || [];
        if (!topics.length) return;
        html.push(
          '<div class="list-cluster">' +
            '<h3 class="list-cluster-head">' +
            '<span class="cluster-dot" aria-hidden="true"></span>' +
            `<span>${esc(cluster.label)}</span>` +
            `<span class="cluster-count">${topics.length}</span>` +
            '</h3>' +
            '<div class="list-topics">'
        );
        topics.forEach((topic) => {
          html.push(
            `<button type="button" class="list-topic" data-topic="${esc(topic.id)}" data-priority="${esc(topic.priority)}" title="${esc(topic.label)} · ${esc(data.priorityLabels[topic.priority] || topic.priority)}">` +
              `<span class="topic-label">${esc(topic.label)}</span>` +
              `<span class="list-doc-count">${topic.docs.length} 篇</span>` +
              '<span class="topic-mark" aria-hidden="true"></span>' +
              '</button>'
          );
        });
        html.push('</div></div>');
      });
      html.push('</section>');
    });
    els.listView.innerHTML = `<div class="list-inner">${html.join('')}</div>`;
  }

  function renderRouteTabs() {
    els.routeTabs.innerHTML = data.routes
      .filter((route) => route.id !== 'fullstack')
      .map(
        (route) =>
          `<button type="button" role="tab" class="seg-btn${route.id === state.route ? ' is-active' : ''}" ` +
          `data-route="${esc(route.id)}" aria-selected="${route.id === state.route}"` +
          `${route.id === 'all' ? ' title="所有路线（通用、软件、硬件、全栈）"' : ''}>${esc(route.label)}</button>`
      )
      .join('');

    els.routeTabs.querySelectorAll('.seg-btn').forEach((btn) => {
      btn.addEventListener('click', () => {
        state.route = btn.dataset.route;
        renderRouteTabs();
        applyState();
      });
    });
  }

  /* ---------- 状态与高亮 ---------- */

  function matchesFilters(topic) {
    if (state.priority !== 'all' && topic.priority !== state.priority) return false;
    if (
      state.route !== 'all' &&
      !topic.routes.includes(state.route) &&
      !topic.routes.includes('common')
    ) {
      return false;
    }
    if (state.query) {
      const tokens = state.query.toLowerCase().split(/\s+/).filter(Boolean);
      for (const token of tokens) {
        if (!topic.search.includes(token)) return false;
      }
    }
    return true;
  }

  function connectedSet(id) {
    const set = new Set([id]);
    const n = neighborMap.get(id);
    if (!n) return set;
    n.prerequisites.forEach((x) => set.add(x));
    n.successors.forEach((x) => set.add(x));
    n.related.forEach((x) => set.add(x));
    return set;
  }

  function applyState() {
    const focusId = state.hoveredId || state.selectedId;
    const focusSet = focusId ? connectedSet(focusId) : null;
    const hasFilter = Boolean(state.query) || state.route !== 'all' || state.priority !== 'all';
    const matchedMap = new Map();
    let matched = 0;
    data.topics.forEach((topic) => {
      const pass = matchesFilters(topic);
      matchedMap.set(topic.id, pass);
      if (pass) matched += 1;
    });

    els.topics.querySelectorAll('.topic').forEach((el) => {
      const topic = topicMap.get(el.dataset.topic);
      if (!topic) return;
      const pass = matchedMap.get(topic.id);
      const isFocus = focusId === topic.id;
      const isRelated = Boolean(focusSet) && focusSet.has(topic.id) && !isFocus;
      const isSelected = state.selectedId === topic.id;
      let dim = !pass;
      if (focusSet && !focusSet.has(topic.id)) dim = true;
      el.classList.toggle('is-focus', isFocus);
      el.classList.toggle('is-related', isRelated);
      el.classList.toggle('is-selected', isSelected);
      el.classList.toggle('is-dim', dim && !isFocus && !isRelated && !isSelected);
    });

    els.listView.querySelectorAll('.list-topic').forEach((el) => {
      const topic = topicMap.get(el.dataset.topic);
      if (!topic) return;
      el.classList.toggle('is-selected', state.selectedId === topic.id);
      el.classList.toggle('is-dim', !matchedMap.get(topic.id));
    });

    els.edgeGroup.querySelectorAll('.edge').forEach((el) => {
      const active = Boolean(focusId) && (el.dataset.from === focusId || el.dataset.to === focusId);
      const filterOut =
        hasFilter && !(matchedMap.get(el.dataset.from) && matchedMap.get(el.dataset.to));
      el.classList.toggle('is-active', active);
      el.classList.toggle('is-dim', !active && (Boolean(focusId) || filterOut));
    });

    if (hasFilter) {
      els.resultCount.textContent = `匹配 ${matched} / ${data.topics.length}`;
    } else {
      els.resultCount.textContent = `${data.topics.length} 个技术点 · ${data.edges.length} 条关系`;
    }
  }

  /* ---------- 详情侧栏 ---------- */

  function openTopic(id, options = {}) {
    const topic = topicMap.get(id);
    if (!topic) return;
    state.selectedId = id;
    state.hoveredId = null;
    renderPanel(topic);
    els.panel.classList.add('open');
    els.panel.setAttribute('aria-hidden', 'false');
    if (els.panelBackdrop) els.panelBackdrop.classList.add('is-open');
    els.panelContent.scrollTop = 0;
    if (options.updateHash !== false) writeHash(id);
    applyState();
    if (options.center) centerOnTopic(topic);
  }

  function closePanel(options = {}) {
    if (!state.selectedId) return;
    state.selectedId = null;
    state.hoveredId = null;
    els.panel.classList.remove('open');
    els.panel.setAttribute('aria-hidden', 'true');
    if (els.panelBackdrop) els.panelBackdrop.classList.remove('is-open');
    if (options.updateHash !== false) writeHash(null);
    applyState();
  }

  function renderPanel(topic) {
    const band = bandMap.get(topic.band);
    const cluster = clusterMap.get(topic.cluster);
    const neighbors = neighborMap.get(topic.id) || {
      prerequisites: [],
      successors: [],
      related: []
    };
    const docs = topic.docs.map((key) => data.docs[key]).filter(Boolean);
    const bandColor = band ? band.color : 'var(--accent)';

    const routeTags = topic.routes
      .map((route) => {
        const label = data.routeLabels[route] || route;
        return `<span class="tag">${esc(route === 'common' ? label : label + '路线')}</span>`;
      })
      .join('');

    const relGroups = [
      ['前置 · 先学这些', neighbors.prerequisites],
      ['后续 · 接着可以学', neighbors.successors],
      ['相关 · 配合理解', neighbors.related]
    ];
    const relHtml = relGroups
      .map(([label, ids]) => {
        const unique = [...new Set(ids)].filter((id) => topicMap.has(id));
        if (!unique.length) return '';
        const chips = unique
          .map(
            (id) =>
              `<button type="button" class="rel-chip" data-topic="${esc(id)}">${esc(topicMap.get(id).label)}</button>`
          )
          .join('');
        return `<div class="rel-block"><span class="rel-kind">${label}</span>${chips}</div>`;
      })
      .filter(Boolean)
      .join('');

    const docsHtml = docs.length
      ? `<div class="doc-list">${docs.map((doc) => renderDocCard(doc)).join('')}</div>`
      : '<p class="empty-note">暂无关联教程。</p>';

    els.panelContent.style.setProperty('--panel-band', bandColor);
    els.panelContent.innerHTML =
      '<div class="panel-stripe"></div>' +
      '<div class="panel-eyebrow">' +
      `<span class="panel-eyebrow-text">${esc(cluster ? cluster.label : '技术点')} / ${esc(band ? band.label : '')}</span>` +
      '<button type="button" class="panel-close" aria-label="关闭详情" title="关闭（Esc）">×</button>' +
      '</div>' +
      `<h2>${esc(topic.label)}</h2>` +
      '<div class="panel-tags">' +
      `<span class="tag tag--priority">${esc(data.priorityLabels[topic.priority] || topic.priority)}</span>` +
      routeTags +
      '</div>' +
      `<p class="panel-desc">${esc(topic.desc)}</p>` +
      '<section class="panel-section">' +
      '<h3 class="section-title">关系</h3>' +
      (relHtml || '<p class="empty-note">暂无已记录的前置或关联技术。</p>') +
      '</section>' +
      '<section class="panel-section">' +
      `<h3 class="section-title">对应教程 · ${docs.length}</h3>` +
      docsHtml +
      '</section>' +
      '<p class="panel-foot">教程内容以 <a href="https://github.com/vow0328/embedded-learning-guide" target="_blank" rel="noopener">embedded-learning-guide</a> 仓库为准。关系图是学习路径提示，可按目标岗位取舍。</p>';

    els.panelContent.querySelector('.panel-close')?.addEventListener('click', () => closePanel());
    els.panelContent.querySelectorAll('.rel-chip').forEach((chip) => {
      chip.addEventListener('click', () => {
        openTopic(chip.dataset.topic, { center: true });
      });
    });
  }

  function renderDocCard(doc) {
    const meta = [];
    if (doc.positions) {
      meta.push(`<p class="doc-meta"><b>对应岗位</b> · ${esc(doc.positions)}</p>`);
    }
    return (
      '<article class="doc-card">' +
      '<div class="doc-top">' +
      `<span class="doc-num">${esc(doc.number || '附录')}</span>` +
      '<span class="doc-kind">教程</span>' +
      '</div>' +
      `<h3>${esc(doc.name || doc.title)}</h3>` +
      (doc.summary ? `<p class="doc-summary">${esc(doc.summary)}</p>` : '') +
      meta.join('') +
      (doc.localUrl
        ? `<a class="doc-link" href="${esc(doc.localUrl)}">站内阅读 <span aria-hidden="true">→</span></a>`
        : '') +
      `<a class="doc-link doc-link--source" href="${esc(doc.url)}" target="_blank" rel="noopener">GitHub 原文 <span aria-hidden="true">↗</span></a>` +
      '</article>'
    );
  }

  /* ---------- Hash 深链 ---------- */

  function parseHash() {
    const raw = window.location.hash.slice(1);
    if (!raw.startsWith('topic-')) return null;
    try {
      return decodeURIComponent(raw.slice(6));
    } catch (err) {
      return null;
    }
  }

  function writeHash(id) {
    const target = id
      ? `#topic-${encodeURIComponent(id)}`
      : window.location.pathname + window.location.search;
    try {
      window.history.replaceState(null, '', target);
    } catch (err) {
      /* 某些环境下 replaceState 可能不可用，不影响交互 */
    }
  }

  function handleHashChange() {
    const id = parseHash();
    if (id) {
      if (id !== state.selectedId && topicMap.has(id)) {
        openTopic(id, { updateHash: false, center: state.view === 'map' });
      }
    } else if (state.selectedId) {
      closePanel({ updateHash: false });
    }
  }

  /* ---------- 视图切换 ---------- */

  function updateViewUI() {
    const isMap = state.view === 'map';
    els.mapView.hidden = !isMap;
    els.listView.hidden = isMap;
    els.viewMapBtn.classList.toggle('is-active', isMap);
    els.viewMapBtn.setAttribute('aria-pressed', String(isMap));
    els.viewListBtn.classList.toggle('is-active', !isMap);
    els.viewListBtn.setAttribute('aria-pressed', String(!isMap));
  }

  function setView(nextView) {
    if (nextView === state.view) return;
    state.view = nextView;
    updateViewUI();
    if (nextView === 'map') {
      window.requestAnimationFrame(() => {
        if (!view.fitted) fitView(false);
        if (state.selectedId) {
          const topic = topicMap.get(state.selectedId);
          if (topic) centerOnTopic(topic);
        }
      });
    }
  }

  /* ---------- 平移与缩放 ---------- */

  function applyTransform(animate = false) {
    if (animate) {
      els.world.classList.add('is-animating');
      window.clearTimeout(applyTransform.timer);
      applyTransform.timer = window.setTimeout(() => {
        els.world.classList.remove('is-animating');
      }, 260);
    }
    els.world.style.transform = `translate(${view.x}px, ${view.y}px) scale(${view.scale})`;
  }

  function fitView(animate = true) {
    if (els.mapView.hidden) return;
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const narrow = window.matchMedia(MOBILE_QUERY).matches;
    const padX = narrow ? 18 : 24;
    const padY = narrow ? 18 : 20;
    const scale = Math.min(
      (rect.width - padX * 2) / data.canvas.width,
      (rect.height - padY * 2) / data.canvas.height
    );
    const minFit = narrow ? 0.55 : MIN_SCALE;
    view.scale = clamp(scale, minFit, 1.25);
    view.x = (rect.width - data.canvas.width * view.scale) / 2;
    const scaledH = data.canvas.height * view.scale;
    if (narrow && scaledH > rect.height - padY * 2) {
      view.y = padY - 8;
    } else {
      view.y = (rect.height - scaledH) / 2;
    }
    view.fitted = true;
    view.userMoved = false;
    applyTransform(animate);
  }

  function zoomAt(px, py, factor, animate = false) {
    const nextScale = clamp(view.scale * factor, MIN_SCALE, MAX_SCALE);
    if (nextScale === view.scale) return;
    const k = nextScale / view.scale;
    view.x = px - (px - view.x) * k;
    view.y = py - (py - view.y) * k;
    view.scale = nextScale;
    view.userMoved = true;
    applyTransform(animate);
  }

  function zoomAtCenter(factor) {
    const rect = els.viewport.getBoundingClientRect();
    zoomAt(rect.width / 2, rect.height / 2, factor, true);
  }

  function centerOnTopic(topic) {
    if (els.mapView.hidden) return;
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const cx = topic.x + topic.w / 2;
    const cy = topic.y + topic.h / 2;
    view.x = rect.width / 2 - cx * view.scale;
    view.y = rect.height / 2 - cy * view.scale;
    view.userMoved = true;
    applyTransform(true);
  }

  const pointers = new Map();
  let pan = null;
  let pinch = null;
  let suppressClick = false;

  function bindMapGestures() {
    els.viewport.addEventListener('wheel', (e) => {
      e.preventDefault();
      const rect = els.viewport.getBoundingClientRect();
      const px = e.clientX - rect.left;
      const py = e.clientY - rect.top;
      const factor = Math.exp(-e.deltaY * 0.0015);
      zoomAt(px, py, factor);
    }, { passive: false });

    els.viewport.addEventListener('pointerdown', (e) => {
      if (e.pointerType === 'mouse' && e.button !== 0) return;
      if (e.target.closest('.topic')) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });
      try {
        els.viewport.setPointerCapture(e.pointerId);
      } catch (err) {
        /* 忽略捕获失败 */
      }
      if (pointers.size === 1) {
        pan = {
          id: e.pointerId,
          startX: e.clientX,
          startY: e.clientY,
          viewX: view.x,
          viewY: view.y,
          moved: false
        };
        pinch = null;
      } else if (pointers.size === 2) {
        const pts = [...pointers.values()];
        pinch = {
          dist: Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1,
          scale: view.scale,
          x: view.x,
          y: view.y,
          mid: {
            x: (pts[0].x + pts[1].x) / 2,
            y: (pts[0].y + pts[1].y) / 2
          }
        };
        pan = null;
      }
    });

    els.viewport.addEventListener('pointermove', (e) => {
      if (!pointers.has(e.pointerId)) return;
      pointers.set(e.pointerId, { x: e.clientX, y: e.clientY });

      if (pinch && pointers.size >= 2) {
        const pts = [...pointers.values()];
        const dist = Math.hypot(pts[0].x - pts[1].x, pts[0].y - pts[1].y) || 1;
        const mid = {
          x: (pts[0].x + pts[1].x) / 2,
          y: (pts[0].y + pts[1].y) / 2
        };
        const rect = els.viewport.getBoundingClientRect();
        const px0 = pinch.mid.x - rect.left;
        const py0 = pinch.mid.y - rect.top;
        const px1 = mid.x - rect.left;
        const py1 = mid.y - rect.top;
        const ns = clamp(pinch.scale * (dist / pinch.dist), MIN_SCALE, MAX_SCALE);
        const wx = (px0 - pinch.x) / pinch.scale;
        const wy = (py0 - pinch.y) / pinch.scale;
        view.scale = ns;
        view.x = px1 - wx * ns;
        view.y = py1 - wy * ns;
        view.userMoved = true;
        els.world.classList.remove('is-animating');
        applyTransform();
        return;
      }

      if (pan && pan.id === e.pointerId) {
        const dx = e.clientX - pan.startX;
        const dy = e.clientY - pan.startY;
        if (!pan.moved && Math.hypot(dx, dy) > 4) {
          pan.moved = true;
          els.viewport.classList.add('is-dragging');
        }
        if (pan.moved) {
          view.x = pan.viewX + dx;
          view.y = pan.viewY + dy;
          view.userMoved = true;
          els.world.classList.remove('is-animating');
          applyTransform();
        }
      }
    });

    function endPointer(e) {
      if (!pointers.has(e.pointerId)) return;
      const finishedPan = pan && pan.id === e.pointerId ? pan : null;
      pointers.delete(e.pointerId);
      try {
        els.viewport.releasePointerCapture(e.pointerId);
      } catch (err) {
        /* 忽略释放失败 */
      }
      if (finishedPan && finishedPan.moved) {
        suppressClick = true;
        els.viewport.classList.remove('is-dragging');
        window.setTimeout(() => {
          suppressClick = false;
        }, 0);
      }
      if (pointers.size === 1) {
        const entry = [...pointers.entries()][0];
        pan = {
          id: entry[0],
          startX: entry[1].x,
          startY: entry[1].y,
          viewX: view.x,
          viewY: view.y,
          moved: false
        };
        pinch = null;
        els.viewport.classList.remove('is-dragging');
      } else if (pointers.size === 0) {
        pan = null;
        pinch = null;
        els.viewport.classList.remove('is-dragging');
      }
    }

    els.viewport.addEventListener('pointerup', endPointer);
    els.viewport.addEventListener('pointercancel', endPointer);

    els.viewport.addEventListener('click', (e) => {
      if (suppressClick) {
        suppressClick = false;
        return;
      }
      if (e.target.closest('.topic')) return;
      if (state.selectedId) closePanel();
    });

    els.zoomInBtn.addEventListener('click', () => zoomAtCenter(1.22));
    els.zoomOutBtn.addEventListener('click', () => zoomAtCenter(1 / 1.22));
    els.zoomFitBtn.addEventListener('click', () => fitView(true));
  }

  /* ---------- 主题 ---------- */

  const ICON_MOON =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><path d="M20 14.5A8.5 8.5 0 0 1 9.5 4 8.5 8.5 0 1 0 20 14.5Z"></path></svg>';
  const ICON_SUN =
    '<svg viewBox="0 0 24 24" aria-hidden="true"><circle cx="12" cy="12" r="3.6"></circle>' +
    '<path d="M12 2.5v2.2M12 19.3v2.2M4.8 4.8l1.6 1.6M17.6 17.6l1.6 1.6M2.5 12h2.2M19.3 12h2.2M4.8 19.2l1.6-1.6M17.6 6.4l1.6-1.6"></path></svg>';

  function currentTheme() {
    const attr = els.root.dataset.theme;
    if (attr === 'dark' || attr === 'light') return attr;
    return window.matchMedia('(prefers-color-scheme: dark)').matches ? 'dark' : 'light';
  }

  function applyTheme(theme, persist) {
    els.root.dataset.theme = theme;
    els.themeToggle.innerHTML = theme === 'dark' ? ICON_SUN : ICON_MOON;
    els.themeToggle.setAttribute(
      'aria-label',
      theme === 'dark' ? '切换到浅色主题' : '切换到深色主题'
    );
    els.themeToggle.title = theme === 'dark' ? '切换到浅色主题' : '切换到深色主题';
    if (persist) {
      try {
        localStorage.setItem('roadmap-theme', theme);
      } catch (err) {
        /* 隐私模式下忽略存储失败 */
      }
    }
  }

  function bindTheme() {
    applyTheme(currentTheme(), false);
    els.themeToggle.addEventListener('click', () => {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
    });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = (event) => {
      try {
        if (localStorage.getItem('roadmap-theme') === 'dark' || localStorage.getItem('roadmap-theme') === 'light') {
          return;
        }
      } catch (err) {
        /* 忽略 */
      }
      applyTheme(event.matches ? 'dark' : 'light', false);
    };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }

  /* ---------- 事件绑定与初始化 ---------- */

  function bindEvents() {
    els.searchInput.addEventListener('input', () => {
      state.query = els.searchInput.value.trim();
      els.searchClear.hidden = !els.searchInput.value;
      applyState();
    });

    els.searchClear.addEventListener('click', () => {
      els.searchInput.value = '';
      state.query = '';
      els.searchClear.hidden = true;
      els.searchInput.focus();
      applyState();
    });

    els.prioritySelect.addEventListener('change', () => {
      state.priority = els.prioritySelect.value;
      applyState();
    });

    els.showAllEdges.addEventListener('change', () => {
      els.body.classList.toggle('show-all-edges', els.showAllEdges.checked);
    });

    els.viewMapBtn.addEventListener('click', () => setView('map'));
    els.viewListBtn.addEventListener('click', () => setView('list'));

    els.listView.addEventListener('click', (e) => {
      const btn = e.target.closest('.list-topic');
      if (btn) openTopic(btn.dataset.topic);
    });

    els.panelBackdrop?.addEventListener('click', () => closePanel());

    document.addEventListener('keydown', (e) => {
      const tag = e.target && e.target.tagName;
      const editing = tag === 'INPUT' || tag === 'TEXTAREA' || tag === 'SELECT' || (e.target && e.target.isContentEditable);
      if (e.key === 'Escape') {
        if (state.selectedId) {
          closePanel();
        } else if (state.query) {
          els.searchInput.value = '';
          state.query = '';
          els.searchClear.hidden = true;
          applyState();
        }
      } else if (e.key === '/' && !editing) {
        e.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      }
    });

    window.addEventListener('hashchange', handleHashChange);

    if ('ResizeObserver' in window) {
      const observer = new ResizeObserver(() => {
        if (els.mapView.hidden) return;
        if (!view.fitted || !view.userMoved) fitView(false);
      });
      observer.observe(els.viewport);
    } else {
      window.addEventListener('resize', () => {
        if (!els.mapView.hidden && (!view.fitted || !view.userMoved)) fitView(false);
      });
    }
  }

  function init() {
    renderMap();
    renderList();
    renderRouteTabs();
    bindMapGestures();
    bindEvents();
    bindTheme();

    const isNarrow = window.matchMedia(MOBILE_QUERY).matches;
    state.view = isNarrow ? 'list' : 'map';
    updateViewUI();

    if (state.view === 'map') {
      fitView(false);
    }

    const initialId = parseHash();
    if (initialId && topicMap.has(initialId)) {
      openTopic(initialId, { updateHash: false, center: state.view === 'map' });
    } else {
      applyState();
    }
  }

  init();
})();
