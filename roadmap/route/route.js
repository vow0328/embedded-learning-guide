/* 岗位学习路线图：树 / 分支结构（多父汇合 DAG）+ 岗位权重 + 自定义路线草稿接口 */
(function () {
  'use strict';

  const data = window.ROADMAP_DATA;
  const DRAFT_KEY = 'route-editor-drafts-v2';
  const LEGACY_DRAFT_KEY = 'route-editor-drafts-v1';
  const ROLE_KEY = 'route-role-v1';
  const LEGACY_ROLE_KEY = 'holo-route-role-v1';
  const MOBILE_QUERY = '(max-width: 760px)';

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function pad2(n) {
    return String(n).padStart(2, '0');
  }

  function clamp(v, min, max) {
    return Math.min(max, Math.max(min, v));
  }

  function round1(v) {
    return Math.round(v * 10) / 10;
  }

  function cloneLinks(links) {
    return (links || []).map(function (link) {
      return { from: link.from, to: link.to };
    });
  }

  function cloneTree(tree) {
    return {
      nodes: Array.isArray(tree && tree.nodes) ? tree.nodes.slice() : [],
      links: cloneLinks(tree && tree.links),
      positions: Object.assign({}, (tree && tree.positions) || {}),
    };
  }

  function cleanPositions(raw, nodes) {
    const result = {};
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return result;
    nodes.forEach(function (id) {
      const point = raw[id];
      if (point && Number.isFinite(point.x) && Number.isFinite(point.y) &&
          point.x >= 0 && point.y >= 0 && point.x <= 10000 && point.y <= 10000) {
        result[id] = { x: Math.round(point.x), y: Math.round(point.y) };
      }
    });
    return result;
  }

  function $(id) {
    return document.getElementById(id);
  }

  if (!data || !Array.isArray(data.roles) || !data.roles.length || !Array.isArray(data.topics)) {
    const main = document.querySelector('.route-main');
    if (main) {
      main.innerHTML =
        '<div class="route-empty">学习路线数据未能加载，请确认 roadmap/data.js 已由构建脚本生成。</div>';
    }
    return;
  }

  /* ---------- 数据索引 ---------- */

  const topicById = new Map();
  data.topics.forEach(function (topic) {
    if (topic && topic.id) topicById.set(topic.id, topic);
  });
  function registerCustomTopics(topics) {
    if (!Array.isArray(topics)) return false;
    const seen = new Set();
    for (const topic of topics) {
      if (!topic || typeof topic.id !== 'string' || !/^custom-[a-z0-9-]{8,80}$/.test(topic.id) ||
          typeof topic.label !== 'string' || topic.label !== topic.label.trim() ||
          !topic.label || topic.label.length > 60 || /[\x00-\x1f\x7f]/.test(topic.label) || seen.has(topic.id)) return false;
      const existing = topicById.get(topic.id);
      if (existing && (!existing.isCustom || existing.label !== topic.label)) return false;
      seen.add(topic.id);
    }
    topics.forEach(function (topic) {
      topicById.set(topic.id, { id: topic.id, label: topic.label, cluster: 'custom', desc: '本机自定义技术点', docs: [], isCustom: true });
    });
    return true;
  }
  const clusterById = new Map();
  (data.clusters || []).forEach(function (cluster) {
    if (cluster && cluster.id) clusterById.set(cluster.id, cluster);
  });
  const bandById = new Map();
  (data.bands || []).forEach(function (band) {
    if (band && band.id) bandById.set(band.id, band);
  });
  const docByPath = new Map();
  if (data.docs && typeof data.docs === 'object') {
    Object.keys(data.docs).forEach(function (key) {
      docByPath.set(key, data.docs[key]);
    });
  }
  const weightLabels = data.weightLabels || { '3': '核心', '2': '常用', '1': '了解', '0': '非重点' };
  const priorityLabels = data.priorityLabels || { required: '必学', recommended: '推荐', optional: '选学' };
  const groupLabelById = new Map();
  (data.roleGroups || []).forEach(function (group) {
    if (group && group.id) groupLabelById.set(group.id, group.label);
  });

  const allTracks = [data.starter].concat(data.roles).filter(function (track) {
    return track && track.id;
  });
  const trackById = new Map();
  allTracks.forEach(function (track) {
    trackById.set(track.id, track);
  });
  const starterId = data.starter ? data.starter.id : '';

  // 全局关系邻接表（用于节点档案中的全局关联）
  const prereqOut = new Map();
  const prereqIn = new Map();
  const relatedAdj = new Map();
  const globalNeighbors = new Map();
  function addAdj(map, from, to) {
    if (!map.has(from)) map.set(from, []);
    const list = map.get(from);
    if (list.indexOf(to) === -1) list.push(to);
  }
  (data.edges || []).forEach(function (edge) {
    if (!edge || !edge.from || !edge.to) return;
    addAdj(globalNeighbors, edge.from, edge.to);
    addAdj(globalNeighbors, edge.to, edge.from);
    if (edge.type === 'prereq') {
      addAdj(prereqOut, edge.from, edge.to);
      addAdj(prereqIn, edge.to, edge.from);
    } else if (edge.type === 'related') {
      addAdj(relatedAdj, edge.from, edge.to);
      addAdj(relatedAdj, edge.to, edge.from);
    }
  });

  function weightLabel(weight) {
    const w = Number(weight) || 0;
    return weightLabels[String(w)] || (w === 0 ? '非重点' : '');
  }

  function meterHtml(weight) {
    const w = Number(weight) || 0;
    let html = '';
    for (let i = 1; i <= 3; i += 1) {
      html += '<i' + (i <= w ? ' class="is-on"' : '') + '></i>';
    }
    return html;
  }

  function clusterLabel(clusterId) {
    const cluster = clusterById.get(clusterId);
    return (cluster && cluster.label) || clusterId || '';
  }

  function bandStyleFor(topic) {
    const band = bandById.get(topic && topic.band);
    return {
      color: band && band.color ? band.color : '#6a766f',
      rgb: band && band.rgb ? band.rgb : '106, 118, 111',
    };
  }

  /* ---------- 旧阶段格式 → 树（兼容 v1 草稿与旧导出） ---------- */

  function treeFromStages(stages) {
    const nodes = [];
    const stageOf = {};
    const indexOf = {};
    (stages || []).forEach(function (stage, si) {
      (stage && stage.topics ? stage.topics : []).forEach(function (tid) {
        if (typeof tid !== 'string' || !topicById.has(tid)) return;
        if (Object.prototype.hasOwnProperty.call(indexOf, tid)) return;
        indexOf[tid] = nodes.length;
        stageOf[tid] = si;
        nodes.push(tid);
      });
    });
    const links = [];
    const seen = new Set();
    const parents = new Map();
    const children = new Map();
    function addLink(a, b) {
      if (!a || !b || a === b) return false;
      if (!Object.prototype.hasOwnProperty.call(indexOf, a)) return false;
      if (!Object.prototype.hasOwnProperty.call(indexOf, b)) return false;
      if (indexOf[a] >= indexOf[b]) return false;
      const key = a + '->' + b;
      if (seen.has(key)) return false;
      seen.add(key);
      links.push({ from: a, to: b });
      if (!parents.has(b)) parents.set(b, []);
      parents.get(b).push(a);
      if (!children.has(a)) children.set(a, []);
      children.get(a).push(b);
      return true;
    }
    (data.edges || []).forEach(function (edge) {
      if (!edge || edge.type !== 'prereq') return;
      if (
        Object.prototype.hasOwnProperty.call(indexOf, edge.from) &&
        Object.prototype.hasOwnProperty.call(indexOf, edge.to) &&
        indexOf[edge.from] < indexOf[edge.to]
      ) {
        addLink(edge.from, edge.to);
      }
    });
    function stageAnchor(si) {
      if (si <= 0) return null;
      const prev = nodes.filter(function (id) {
        return stageOf[id] === si - 1;
      });
      if (!prev.length) return null;
      let best = prev[0];
      let bestScore = -Infinity;
      prev.forEach(function (id) {
        const out = (children.get(id) || []).filter(function (child) {
          return stageOf[child] > si - 1;
        }).length;
        const score = out * 1000 - indexOf[id];
        if (score > bestScore) {
          bestScore = score;
          best = id;
        }
      });
      return best;
    }
    nodes.forEach(function (node) {
      if ((parents.get(node) || []).length) return;
      const si = stageOf[node];
      const neighbors = globalNeighbors.get(node) || [];
      const earlier = neighbors.filter(function (other) {
        return (
          Object.prototype.hasOwnProperty.call(indexOf, other) &&
          indexOf[other] < indexOf[node]
        );
      });
      if (earlier.length) {
        earlier.sort(function (a, b) {
          return stageOf[a] - stageOf[b] || indexOf[a] - indexOf[b];
        });
        addLink(earlier[earlier.length - 1], node);
        return;
      }
      if (si === 0) return;
      const anchor = stageAnchor(si);
      if (anchor) addLink(anchor, node);
    });
    return { nodes: nodes, links: links };
  }

  /* ---------- 草稿存储 ---------- */

  function isAcyclic(nodes, links) {
    const indeg = {};
    const out = {};
    nodes.forEach(function (id) {
      indeg[id] = 0;
      out[id] = [];
    });
    links.forEach(function (link) {
      out[link.from].push(link.to);
      indeg[link.to] += 1;
    });
    const queue = nodes.filter(function (id) {
      return indeg[id] === 0;
    });
    let visited = 0;
    while (queue.length) {
      const cur = queue.shift();
      visited += 1;
      out[cur].forEach(function (nxt) {
        indeg[nxt] -= 1;
        if (indeg[nxt] === 0) queue.push(nxt);
      });
    }
    return visited === nodes.length;
  }

  function sanitizeDraft(raw) {
    if (!raw || typeof raw !== 'object') return null;
    const customTopics = raw.customTopics === undefined ? [] : raw.customTopics;
    if (!registerCustomTopics(customTopics)) return null;
    const customIds = new Set(customTopics.map(function (topic) { return topic.id; }));
    let nodesRaw;
    let linksRaw;
    if (Array.isArray(raw.nodes)) {
      nodesRaw = raw.nodes;
      linksRaw = Array.isArray(raw.links) ? raw.links : [];
    } else if (Array.isArray(raw.stages)) {
      const converted = treeFromStages(raw.stages);
      nodesRaw = converted.nodes;
      linksRaw = converted.links;
    } else {
      return null;
    }
    if (nodesRaw.some(function (tid) {
      return typeof tid === 'string' && tid.indexOf('custom-') === 0 && !customIds.has(tid);
    })) return null;
    const nodes = [];
    const nodeSet = new Set();
    nodesRaw.forEach(function (tid) {
      if (typeof tid === 'string' && topicById.has(tid) && !nodeSet.has(tid)) {
        nodeSet.add(tid);
        nodes.push(tid);
      }
    });
    if (!nodes.length) return null;
    const links = [];
    const seenLinks = new Set();
    linksRaw.forEach(function (link) {
      if (!link || typeof link !== 'object') return;
      const from = link.from;
      const to = link.to;
      if (!nodeSet.has(from) || !nodeSet.has(to) || from === to) return;
      const key = from + '->' + to;
      if (seenLinks.has(key)) return;
      seenLinks.add(key);
      links.push({ from: from, to: to });
    });
    if (!isAcyclic(nodes, links)) return null;
    const weights = {};
    if (raw.weights && typeof raw.weights === 'object' && !Array.isArray(raw.weights)) {
      Object.keys(raw.weights).forEach(function (tid) {
        const w = raw.weights[tid];
        if (topicById.has(tid) && (w === 1 || w === 2 || w === 3)) {
          weights[tid] = w;
        }
      });
    }
    nodes.forEach(function (tid) {
      if (weights[tid] !== 1 && weights[tid] !== 2 && weights[tid] !== 3) weights[tid] = 2;
    });
    return { nodes: nodes, links: links, weights: weights, positions: cleanPositions(raw.positions, nodes),
      customTopics: customTopics.filter(function (topic) { return nodeSet.has(topic.id); }).map(function (topic) { return { id: topic.id, label: topic.label }; }) };
  }

  function loadDrafts() {
    const out = {};
    function readKey(key, legacy) {
      let raw;
      try {
        raw = JSON.parse(localStorage.getItem(key) || '{}');
      } catch (err) {
        return false;
      }
      if (!raw || typeof raw !== 'object' || Array.isArray(raw)) return false;
      let any = false;
      Object.keys(raw).forEach(function (id) {
        if (!trackById.has(id)) return;
        const draft = sanitizeDraft(raw[id]);
        if (draft) {
          out[id] = draft;
          any = true;
        }
      });
      return any;
    }
    const hasV2 = readKey(DRAFT_KEY, false);
    if (!hasV2) readKey(LEGACY_DRAFT_KEY, true);
    return out;
  }

  function persistDrafts() {
    try {
      const stored = JSON.parse(localStorage.getItem(DRAFT_KEY) || '{}');
      if (!stored || typeof stored !== 'object' || Array.isArray(stored)) return false;
      Object.keys(stored).forEach(function (id) {
        if (trackById.has(id)) delete stored[id];
      });
      localStorage.setItem(DRAFT_KEY, JSON.stringify(Object.assign(stored, drafts)));
      return true;
    } catch (err) {
      return false;
    }
  }

  let drafts = loadDrafts();

  function hasDraft(id) {
    return Object.prototype.hasOwnProperty.call(drafts, id);
  }

  function getEffectiveTree(id) {
    const base = trackById.get(id);
    if (!base) return { nodes: [], links: [] };
    if (drafts[id]) return cloneTree(drafts[id]);
    return cloneTree(base);
  }

  function getEffectiveWeights(id) {
    const base = trackById.get(id);
    if (!base) return {};
    if (!drafts[id]) return Object.assign({}, base.weights || {});
    return Object.assign({}, base.weights || {}, drafts[id].weights || {});
  }

  function getEffectiveTrack(id, useDraft) {
    const base = trackById.get(id) || allTracks[0];
    const showDraft = useDraft === undefined ? (state.editorOpen || state.showDraft) : useDraft;
    const tree = showDraft ? getEffectiveTree(base.id) : cloneTree(base);
    return {
      id: base.id,
      label: base.label || base.id,
      summary: base.summary || '',
      group: base.group || '',
      nodes: tree.nodes,
      links: tree.links,
      positions: tree.positions,
      weights: showDraft ? getEffectiveWeights(base.id) : Object.assign({}, base.weights || {}),
    };
  }

  function getPublishedData(id) {
    const base = trackById.get(id);
    if (!base) return { nodes: [], links: [], weights: {} };
    return {
      nodes: (base.nodes || []).slice(),
      links: cloneLinks(base.links || []),
      positions: cleanPositions(base.positions, base.nodes || []),
      weights: Object.assign({}, base.weights || {}),
    };
  }

  function countUniqueTopics(track) {
    const seen = new Set();
    (track.nodes || []).forEach(function (tid) {
      if (topicById.has(tid)) seen.add(tid);
    });
    return seen.size;
  }

  function routeInfo(track) {
    const set = new Set();
    (track.nodes || []).forEach(function (tid) {
      set.add(tid);
    });
    return set;
  }

  function extrasFor(track) {
    const inRoute = routeInfo(track);
    const out = [];
    data.topics.forEach(function (topic) {
      if (!topic || inRoute.has(topic.id)) return;
      const weight = track.weights[topic.id] || 0;
      if (weight > 0) out.push({ topic: topic, weight: weight });
    });
    return out;
  }

  /* ---------- 路线布局（从左到右分支 + 多父汇合） ---------- */

  const LAYOUT = {
    padX: 36,
    padTop: 40,
    padBottom: 40,
    nodeW: 210,
    nodeH: 86,
    gapX: 104,
    gapY: 28,
  };

  function buildLayout(track) {
    const nodeIds = [];
    const nodeSet = new Set();
    (track.nodes || []).forEach(function (tid) {
      if (topicById.has(tid) && !nodeSet.has(tid)) {
        nodeSet.add(tid);
        nodeIds.push(tid);
      }
    });
    if (!nodeIds.length) {
      return { nodes: [], edges: [], worldW: 640, worldH: 420 };
    }
    const links = [];
    const linkSeen = new Set();
    (track.links || []).forEach(function (link) {
      if (!link || !nodeSet.has(link.from) || !nodeSet.has(link.to)) return;
      if (link.from === link.to) return;
      const key = link.from + '->' + link.to;
      if (linkSeen.has(key)) return;
      linkSeen.add(key);
      links.push({ from: link.from, to: link.to });
    });

    const order = new Map();
    nodeIds.forEach(function (id, idx) {
      order.set(id, idx);
    });

    // 最长路径 rank（Kahn 拓扑；数据已校验无环，这里仍兜底剩环）
    const indeg = {};
    const out = {};
    const parents = {};
    nodeIds.forEach(function (id) {
      indeg[id] = 0;
      out[id] = [];
      parents[id] = [];
    });
    links.forEach(function (link) {
      out[link.from].push(link.to);
      parents[link.to].push(link.from);
      indeg[link.to] += 1;
    });
    const rank = {};
    nodeIds.forEach(function (id) {
      rank[id] = 0;
    });
    const queue = nodeIds.filter(function (id) {
      return indeg[id] === 0;
    });
    const topo = [];
    while (queue.length) {
      const cur = queue.shift();
      topo.push(cur);
      out[cur].forEach(function (nxt) {
        rank[nxt] = Math.max(rank[nxt], rank[cur] + 1);
        indeg[nxt] -= 1;
        if (indeg[nxt] === 0) queue.push(nxt);
      });
    }
    nodeIds.forEach(function (id) {
      if (topo.indexOf(id) === -1) {
        rank[id] = Math.max(rank[id], 0);
        topo.push(id);
      }
    });

    const rankCount = Math.max.apply(
      null,
      nodeIds.map(function (id) {
        return rank[id];
      })
    ) + 1;
    const layers = [];
    for (let i = 0; i < rankCount; i += 1) layers.push([]);
    nodeIds.forEach(function (id) {
      layers[rank[id]].push(id);
    });

    const spacing = LAYOUT.nodeH + LAYOUT.gapY;
    const centerX = {};
    layers.forEach(function (layer) {
      layer.forEach(function (id, idx) {
        centerX[id] = (idx - (layer.length - 1) / 2) * spacing;
      });
    });

    // 保序最小间距投影：前向与后向约束都满足间距，取平均让同级节点围绕理想中点对称展开
    function relaxLayer(layer, desired) {
      if (!layer.length) return;
      const n = layer.length;
      const forward = new Array(n);
      const backward = new Array(n);
      for (let i = 0; i < n; i += 1) {
        const want = desired[i];
        forward[i] = i === 0 ? want : Math.max(want, forward[i - 1] + spacing);
      }
      for (let i = n - 1; i >= 0; i -= 1) {
        const want = desired[i];
        backward[i] = i === n - 1 ? want : Math.min(want, backward[i + 1] - spacing);
      }
      for (let i = 0; i < n; i += 1) {
        centerX[layer[i]] = (forward[i] + backward[i]) / 2;
      }
    }

    function relaxDown() {
      for (let li = 1; li < layers.length; li += 1) {
        const layer = layers[li];
        const desired = layer.map(function (id) {
          const ps = parents[id];
          if (!ps.length) return centerX[id];
          let sum = 0;
          ps.forEach(function (p) {
            sum += centerX[p];
          });
          return sum / ps.length;
        });
        relaxLayer(layer, desired);
      }
    }

    function relaxUp() {
      for (let li = layers.length - 2; li >= 0; li -= 1) {
        const layer = layers[li];
        const desired = layer.map(function (id) {
          const cs = out[id];
          if (!cs.length) return centerX[id];
          let sum = 0;
          cs.forEach(function (c) {
            sum += centerX[c];
          });
          return sum / cs.length;
        });
        relaxLayer(layer, desired);
      }
    }

    for (let pass = 0; pass < 3; pass += 1) {
      relaxDown();
      relaxUp();
    }
    relaxDown();

    const components = [];
    const isolated = [];
    const visited = new Set();
    nodeIds.forEach(function (id) {
      if (visited.has(id)) return;
      const pending = [id];
      const component = [];
      visited.add(id);
      while (pending.length) {
        const current = pending.pop();
        component.push(current);
        out[current].concat(parents[current]).forEach(function (next) {
          if (!visited.has(next)) { visited.add(next); pending.push(next); }
        });
      }
      if (component.length === 1) isolated.push(id); else components.push(component);
    });
    const positions = {};
    const columnStep = LAYOUT.nodeW + LAYOUT.gapX;
    const rowStep = LAYOUT.nodeH + LAYOUT.gapY;
    const groups = components.map(function (component) {
      const componentLayers = [];
      for (let level = 0; level < rankCount; level += 1) {
        const layer = component.filter(function (id) { return rank[id] === level; });
        layer.sort(function (a, b) { return centerX[a] - centerX[b] || order.get(a) - order.get(b); });
        if (layer.length) componentLayers.push({ level: level, nodes: layer });
      }
      const maxRows = Math.max.apply(null, componentLayers.map(function (layer) { return layer.nodes.length; }));
      return { layers: componentLayers, rows: maxRows,
        width: componentLayers[componentLayers.length - 1].level * columnStep + LAYOUT.nodeW,
        height: (maxRows - 1) * rowStep + LAYOUT.nodeH };
    });
    if (isolated.length) {
      const columns = Math.min(3, isolated.length);
      groups.push({ isolated: isolated, columns: columns,
        width: columns * LAYOUT.nodeW + (columns - 1) * LAYOUT.gapX,
        height: (Math.ceil(isolated.length / columns) - 1) * rowStep + LAYOUT.nodeH });
    }
    const groupGapX = 80;
    const groupGapY = 72;
    const maxWidth = Math.max.apply(null, groups.map(function (group) { return group.width; }));
    const totalWidth = groups.reduce(function (sum, group) { return sum + group.width + groupGapX; }, 0);
    function arrange(limit) {
      let x = 0, y = 0, shelfHeight = 0, width = 0;
      const origins = [];
      groups.forEach(function (group) {
        if (x > 0 && x + group.width > limit) {
          y += shelfHeight + groupGapY;
          x = 0;
          shelfHeight = 0;
        }
        origins.push({ x: x, y: y });
        width = Math.max(width, x + group.width);
        x += group.width + groupGapX;
        shelfHeight = Math.max(shelfHeight, group.height);
      });
      return { origins: origins, width: width, height: y + shelfHeight };
    }
    let best = null;
    for (let width = maxWidth; width < totalWidth + columnStep; width += columnStep) {
      const candidate = arrange(width);
      const score = Math.max(candidate.width / 1.9, candidate.height);
      if (!best || score < best.score) { candidate.score = score; best = candidate; }
    }
    groups.forEach(function (group, index) {
      const origin = best.origins[index];
      if (group.isolated) {
        group.isolated.forEach(function (id, position) {
          positions[id] = { x: LAYOUT.padX + origin.x + (position % group.columns) * columnStep,
            y: LAYOUT.padTop + origin.y + Math.floor(position / group.columns) * rowStep };
        });
      } else {
        group.layers.forEach(function (layer) {
          layer.nodes.forEach(function (id, position) {
            positions[id] = { x: LAYOUT.padX + origin.x + layer.level * columnStep,
              y: LAYOUT.padTop + origin.y + ((group.rows - layer.nodes.length) / 2 + position) * rowStep };
          });
        });
      }
    });
    let worldW = Math.max(640, best.width + LAYOUT.padX * 2);
    let worldH = Math.max(420, best.height + LAYOUT.padTop + LAYOUT.padBottom);
    const manual = cleanPositions(track.positions, nodeIds);
    Object.keys(manual).forEach(function (id) {
      positions[id] = manual[id];
      worldW = Math.max(worldW, manual[id].x + LAYOUT.nodeW + LAYOUT.padX);
      worldH = Math.max(worldH, manual[id].y + LAYOUT.nodeH + LAYOUT.padBottom);
    });
    const placed = Object.keys(manual).map(function (id) { return positions[id]; });
    nodeIds.filter(function (id) { return !manual[id]; }).forEach(function (id) {
      const point = positions[id];
      while (placed.some(function (other) {
        return point.x < other.x + LAYOUT.nodeW && point.x + LAYOUT.nodeW > other.x &&
          point.y < other.y + LAYOUT.nodeH && point.y + LAYOUT.nodeH > other.y;
      })) {
        point.y += LAYOUT.nodeH + LAYOUT.gapY;
      }
      placed.push(point);
      worldH = Math.max(worldH, point.y + LAYOUT.nodeH + LAYOUT.padBottom);
    });

    const nodes = nodeIds.map(function (id) {
      const topic = topicById.get(id);
      return {
        id: id,
        topic: topic,
        weight: track.weights[id] || 0,
        rank: rank[id],
        x: positions[id].x,
        y: positions[id].y,
        w: LAYOUT.nodeW,
        h: LAYOUT.nodeH,
      };
    });
    const nodeById = new Map();
    nodes.forEach(function (node) {
      nodeById.set(node.id, node);
    });

    // 端口排序：按相连节点的纵向位置分散侧边连线
    const childrenByFrom = {};
    const parentsByTo = {};
    links.forEach(function (link) {
      if (!childrenByFrom[link.from]) childrenByFrom[link.from] = [];
      childrenByFrom[link.from].push(link.to);
      if (!parentsByTo[link.to]) parentsByTo[link.to] = [];
      parentsByTo[link.to].push(link.from);
    });
    Object.keys(childrenByFrom).forEach(function (id) {
      childrenByFrom[id].sort(function (a, b) {
        return nodeById.get(a).y - nodeById.get(b).y || order.get(a) - order.get(b);
      });
    });
    Object.keys(parentsByTo).forEach(function (id) {
      parentsByTo[id].sort(function (a, b) {
        return nodeById.get(a).y - nodeById.get(b).y || order.get(a) - order.get(b);
      });
    });

    function portOffset(index, count, width, ratio) {
      if (count <= 1) return 0;
      const span = Math.min(width * ratio, (count - 1) * 18);
      return (index / (count - 1) - 0.5) * span;
    }

    const occupiedSegments = [];

    function routeAroundNodes(start, end) {
      const padding = 6;
      const boxes = nodes.map(function (node) {
        return { left: node.x - padding, right: node.x + node.w + padding,
          top: node.y - padding, bottom: node.y + node.h + padding };
      });
      const xs = [start.x, end.x, 0, worldW];
      const ys = [start.y, end.y, 0, worldH];
      boxes.forEach(function (box) {
        if (box.left >= 0) xs.push(box.left);
        if (box.right <= worldW) xs.push(box.right);
        if (box.top >= 0) ys.push(box.top);
        if (box.bottom <= worldH) ys.push(box.bottom);
        if (box.left - 14 >= 0) xs.push(box.left - 14);
        if (box.right + 14 <= worldW) xs.push(box.right + 14);
        if (box.top - 14 >= 0) ys.push(box.top - 14);
        if (box.bottom + 14 <= worldH) ys.push(box.bottom + 14);
      });
      const unique = function (values) { return Array.from(new Set(values)).sort(function (a, b) { return a - b; }); };
      const gridX = unique(xs);
      const gridY = unique(ys);
      const cols = gridX.length;
      const rows = gridY.length;
      const startX = gridX.indexOf(start.x), startY = gridY.indexOf(start.y);
      const endX = gridX.indexOf(end.x), endY = gridY.indexOf(end.y);
      const heap = [];
      const distances = new Map();
      const previous = new Map();
      function push(item) {
        heap.push(item);
        let index = heap.length - 1;
        while (index > 0) {
          const parent = Math.floor((index - 1) / 2);
          if (heap[parent].score <= item.score) break;
          heap[index] = heap[parent];
          index = parent;
        }
        heap[index] = item;
      }
      function pop() {
        const first = heap[0], last = heap.pop();
        if (heap.length) {
          let index = 0;
          while (index * 2 + 1 < heap.length) {
            let child = index * 2 + 1;
            if (child + 1 < heap.length && heap[child + 1].score < heap[child].score) child += 1;
            if (heap[child].score >= last.score) break;
            heap[index] = heap[child];
            index = child;
          }
          heap[index] = last;
        }
        return first;
      }
      function blocked(x1, y1, x2, y2) {
        return boxes.some(function (box) {
          if (y1 === y2) return y1 > box.top && y1 < box.bottom && Math.min(x1, x2) < box.right && Math.max(x1, x2) > box.left;
          return x1 > box.left && x1 < box.right && Math.min(y1, y2) < box.bottom && Math.max(y1, y2) > box.top;
        });
      }
      function congestion(x1, y1, x2, y2) {
        let penalty = 0;
        const horizontal = y1 === y2;
        occupiedSegments.forEach(function (segment) {
          if (horizontal === segment.horizontal) {
            const distance = Math.abs((horizontal ? y1 : x1) - segment.fixed);
            if (distance >= 12) return;
            const overlap = Math.min(Math.max(horizontal ? x1 : y1, horizontal ? x2 : y2), segment.max) -
              Math.max(Math.min(horizontal ? x1 : y1, horizontal ? x2 : y2), segment.min);
            if (overlap > 0) penalty += overlap * (distance < 1 ? 8 : 2);
          } else {
            const coordinate = segment.fixed;
            const other = horizontal ? y1 : x1;
            const min = Math.min(horizontal ? x1 : y1, horizontal ? x2 : y2);
            const max = Math.max(horizontal ? x1 : y1, horizontal ? x2 : y2);
            if (coordinate > min && coordinate < max && other > segment.min && other < segment.max) penalty += 30;
          }
        });
        return penalty;
      }
      function key(x, y, direction) { return (y * cols + x) * 3 + direction; }
      const initial = key(startX, startY, 0);
      distances.set(initial, 0);
      push({ x: startX, y: startY, direction: 0, cost: 0, score: 0, key: initial });
      let found = null;
      while (heap.length) {
        const current = pop();
        if (current.cost !== distances.get(current.key)) continue;
        if (current.x === endX && current.y === endY) { found = current.key; break; }
        [[-1, 0], [1, 0], [0, -1], [0, 1]].forEach(function (step) {
          const x = current.x + step[0], y = current.y + step[1];
          if (x < 0 || y < 0 || x >= cols || y >= rows ||
              blocked(gridX[current.x], gridY[current.y], gridX[x], gridY[y])) return;
          const direction = step[0] ? 1 : 2;
          const cost = current.cost + Math.abs(gridX[x] - gridX[current.x]) + Math.abs(gridY[y] - gridY[current.y]) +
            (current.direction && current.direction !== direction ? 18 : 0) +
            congestion(gridX[current.x], gridY[current.y], gridX[x], gridY[y]);
          const nextKey = key(x, y, direction);
          if (cost >= (distances.has(nextKey) ? distances.get(nextKey) : Infinity)) return;
          distances.set(nextKey, cost);
          previous.set(nextKey, current.key);
          push({ x: x, y: y, direction: direction, cost: cost, key: nextKey,
            score: cost + Math.abs(gridX[x] - end.x) + Math.abs(gridY[y] - end.y) });
        });
      }
      if (found === null) return null;
      const points = [];
      while (found !== undefined) {
        const index = Math.floor(found / 3);
        points.push({ x: gridX[index % cols], y: gridY[Math.floor(index / cols)] });
        found = previous.get(found);
      }
      return points.reverse().filter(function (point, index, all) {
        return index === 0 || index === all.length - 1 ||
          !((all[index - 1].x === point.x && point.x === all[index + 1].x) ||
            (all[index - 1].y === point.y && point.y === all[index + 1].y));
      });
    }

    function curvedPath(points) {
      const clean = points.filter(function (point, index) {
        return !index || point.x !== points[index - 1].x || point.y !== points[index - 1].y;
      });
      const simplified = clean.filter(function (point, index) {
        if (!index || index === clean.length - 1) return true;
        const before = clean[index - 1], after = clean[index + 1];
        const dx1 = point.x - before.x, dy1 = point.y - before.y;
        const dx2 = after.x - point.x, dy2 = after.y - point.y;
        return dx1 * dy2 !== dy1 * dx2 || dx1 * dx2 + dy1 * dy2 < 0;
      });
      function coord(point) { return round1(point.x) + ' ' + round1(point.y); }
      let result = 'M ' + coord(simplified[0]);
      for (let index = 1; index < simplified.length - 1; index += 1) {
        const previous = simplified[index - 1], corner = simplified[index], next = simplified[index + 1];
        const before = Math.hypot(corner.x - previous.x, corner.y - previous.y);
        const after = Math.hypot(next.x - corner.x, next.y - corner.y);
        let radius = Math.min(48, before / 2, after / 2);
        let enter, leave;
        while (radius > 1) {
          enter = { x: corner.x + (previous.x - corner.x) * radius / before,
            y: corner.y + (previous.y - corner.y) * radius / before };
          leave = { x: corner.x + (next.x - corner.x) * radius / after,
            y: corner.y + (next.y - corner.y) * radius / after };
          const blocked = nodes.some(function (node) {
            for (let sample = 0; sample <= 24; sample += 1) {
              const t = sample / 24, inverse = 1 - t;
              const x = inverse * inverse * enter.x + 2 * inverse * t * corner.x + t * t * leave.x;
              const y = inverse * inverse * enter.y + 2 * inverse * t * corner.y + t * t * leave.y;
              if (x > node.x - 2 && x < node.x + node.w + 2 && y > node.y - 2 && y < node.y + node.h + 2) return true;
            }
            return false;
          });
          if (!blocked) break;
          radius /= 2;
        }
        if (radius <= 1) result += ' L ' + coord(corner);
        else result += ' L ' + coord(enter) + ' Q ' + coord(corner) + ' ' + coord(leave);
      }
      if (simplified.length > 1) result += ' L ' + coord(simplified[simplified.length - 1]);
      return result;
    }

    function smoothCurve(sx, sy, ex, ey, edgeIndex) {
      const dx = ex - sx;
      const dy = ey - sy;
      const horizontal = Math.abs(dx) >= Math.abs(dy);
      const direction = horizontal ? (dx >= 0 ? 1 : -1) : (dy >= 0 ? 1 : -1);
      const span = horizontal ? Math.abs(dx) : Math.abs(dy);
      const reach = Math.min(120, Math.max(34, span * 0.42));
      const bow = Math.min(72, Math.max(24, span * 0.14));
      const sign = edgeIndex % 3 === 1 ? -1 : 1;
      let c1, c2;
      if (horizontal) {
        const sag = Math.abs(dy) < 18 ? bow * sign : 0;
        c1 = { x: sx + direction * reach, y: sy + sag };
        c2 = { x: ex - direction * reach, y: ey + sag };
      } else {
        const sag = Math.abs(dx) < 18 ? bow * sign : 0;
        c1 = { x: sx + sag, y: sy + direction * reach };
        c2 = { x: ex + sag, y: ey - direction * reach };
      }
      return 'M ' + round1(sx) + ' ' + round1(sy) + ' C ' + round1(c1.x) + ' ' + round1(c1.y) + ' ' +
        round1(c2.x) + ' ' + round1(c2.y) + ' ' + round1(ex) + ' ' + round1(ey);
    }

    const edges = links.map(function (link, edgeIndex) {
      const fromNode = nodeById.get(link.from);
      const toNode = nodeById.get(link.to);
      const childList = childrenByFrom[link.from] || [];
      const parentList = parentsByTo[link.to] || [];
      let sx, sy, ex, ey;
      let start, end;
      if (toNode.x >= fromNode.x + fromNode.w || fromNode.x >= toNode.x + toNode.w) {
        const right = toNode.x > fromNode.x;
        sx = fromNode.x + (right ? fromNode.w : 0);
        sy = fromNode.y + fromNode.h / 2 + portOffset(childList.indexOf(link.to), childList.length, fromNode.h, 0.65);
        ex = toNode.x + (right ? 0 : toNode.w);
        ey = toNode.y + toNode.h / 2 + portOffset(parentList.indexOf(link.from), parentList.length, toNode.h, 0.65);
        start = { x: sx + (right ? 7 : -7), y: sy };
        end = { x: ex + (right ? -7 : 7), y: ey };
      } else {
        const down = toNode.y > fromNode.y;
        sx = fromNode.x + fromNode.w / 2;
        sy = fromNode.y + (down ? fromNode.h : 0);
        ex = toNode.x + toNode.w / 2;
        ey = toNode.y + (down ? 0 : toNode.h);
        start = { x: sx, y: sy + (down ? 7 : -7) };
        end = { x: ex, y: ey + (down ? -7 : 7) };
      }
      const points = [{ x: sx, y: sy }, { x: ex, y: ey }];
      const d = smoothCurve(sx, sy, ex, ey, edgeIndex);
      return {
        fromTopic: link.from,
        toTopic: link.to,
        d: d,
        waypoints: points,
      };
    });

    return { nodes: nodes, edges: edges, worldW: worldW, worldH: worldH };
  }

  /* ---------- 页面元素与状态 ---------- */

  const mobileQuery = window.matchMedia(MOBILE_QUERY);
  const els = {
    root: document.documentElement,
    routeView: $('routeView'),
    editorView: $('editorView'),
    canvas: $('canvas'),
    viewport: $('viewport'),
    world: $('world'),
    nodesLayer: $('nodes'),
    edgesSvg: $('edges'),
    edgeGroup: $('edgeGroup'),
    timeline: $('timeline'),
    roleBtn: $('roleBtn'),
    roleMenu: $('roleMenu'),
    roleKicker: $('roleKicker'),
    roleName: $('roleName'),
    roleMeta: $('roleMeta'),
    draftBadge: $('draftBadge'),
    draftToggle: $('draftToggle'),
    searchInput: $('searchInput'),
    searchClear: $('searchClear'),
    weightFilters: $('weightFilters'),
    filterHint: $('filterHint'),
    overviewBtn: $('overviewBtn'),
    editBtn: $('editBtn'),
    drawer: $('drawer'),
    drawerBackdrop: $('drawerBackdrop'),
    drawerContent: $('drawerContent'),
    zoomVal: $('zoomVal'),
    zoomInBtn: $('zoomInBtn'),
    zoomOutBtn: $('zoomOutBtn'),
    zoomFitBtn: $('zoomFitBtn'),
    themeToggle: $('themeToggle'),
  };

  function initialRoleId() {
    const ids = new Set(trackById.keys());
    let fromUrl = '';
    try {
      fromUrl = new URLSearchParams(location.search).get('role') || '';
    } catch (err) {
      fromUrl = '';
    }
    if (fromUrl && ids.has(fromUrl)) return fromUrl;
    let saved = '';
    try {
      saved = localStorage.getItem(ROLE_KEY) || localStorage.getItem(LEGACY_ROLE_KEY) || '';
    } catch (err) {
      saved = '';
    }
    if (saved && ids.has(saved)) return saved;
    return starterId || allTracks[0].id;
  }

  const state = {
    roleId: initialRoleId(),
    filter: 'all',
    query: '',
    activeTopic: null,
    drawerMode: null,
    editorOpen: false,
    showDraft: false,
    layout: null,
    view: { x: 0, y: 0, k: 1, moved: false },
  };

  function tokenize(query) {
    return String(query || '')
      .toLowerCase()
      .trim()
      .split(/\s+/)
      .filter(Boolean);
  }

  function topicMatchesQuery(topic, tokens) {
    if (!tokens.length) return true;
    const blob = (
      (topic.search || '') +
      ' ' +
      (topic.label || '') +
      ' ' +
      (topic.desc || '') +
      ' ' +
      (topic.cluster ? clusterLabel(topic.cluster) : '')
    ).toLowerCase();
    return tokens.every(function (token) {
      return blob.indexOf(token) !== -1;
    });
  }

  function weightCounts(track) {
    const counts = { all: 0, '1': 0, '2': 0, '3': 0 };
    const seen = new Set();
    (track.nodes || []).forEach(function (tid) {
      if (seen.has(tid) || !topicById.has(tid)) return;
      seen.add(tid);
      counts.all += 1;
      const w = track.weights[tid] || 0;
      if (w >= 1 && w <= 3) counts[String(w)] += 1;
    });
    return counts;
  }

  function normalizeFilter(track) {
    if (state.filter === 'all') return;
    const counts = weightCounts(track);
    if (!counts[state.filter]) state.filter = 'all';
  }

  function computeMatches(track) {
    const tokens = tokenize(state.query);
    const filterNum = state.filter === 'all' ? null : Number(state.filter);
    const main = new Set();
    (track.nodes || []).forEach(function (tid) {
      const topic = topicById.get(tid);
      if (!topic) return;
      const weight = track.weights[tid] || 0;
      if (filterNum !== null && weight !== filterNum) return;
      if (!topicMatchesQuery(topic, tokens)) return;
      main.add(tid);
    });
    const extras = extrasFor(track);
    const extraMatches = extras.filter(function (entry) {
      if (filterNum !== null && entry.weight !== filterNum) return false;
      return topicMatchesQuery(entry.topic, tokens);
    });
    return {
      tokens: tokens,
      main: main,
      extraMatches: extraMatches,
      extras: extras,
    };
  }

  /* ---------- 画布渲染 ---------- */

  function renderCanvas(track, layout) {
    if (!layout.nodes.length) {
      els.edgeGroup.innerHTML = '';
      els.nodesLayer.innerHTML =
        '<div class="route-empty">这条路线还没有技术点。<br>点击右上角「编辑路线」添加节点与父子关系。</div>';
      return;
    }

    els.edgeGroup.innerHTML = layout.edges
      .map(function (edge) {
        return (
          '<path class="route-edge" data-from-topic="' + esc(edge.fromTopic) +
          '" data-to-topic="' + esc(edge.toTopic) + '" d="' + edge.d + '"></path>'
        );
      })
      .join('');
    Array.prototype.forEach.call(els.edgeGroup.querySelectorAll('.route-edge'), function (path) {
      path.style.markerEnd = 'url(#routeArrow)';
    });

    els.nodesLayer.innerHTML = layout.nodes
      .map(function (node) {
        const topic = node.topic;
        const styleInfo = bandStyleFor(topic);
        const docCount = (topic.docs || []).length;
        const style =
          'left:' + round1(node.x) + 'px;top:' + round1(node.y) + 'px;width:' + node.w +
          'px;height:' + node.h + 'px;--node-color:' + esc(styleInfo.color) +
          ';--node-rgb:' + esc(styleInfo.rgb);
        return (
          '<button type="button" class="route-node" data-topic="' + esc(node.id) +
          '" aria-pressed="false" title="' + esc(topic.label) + '" style="' + style + '">' +
            '<span class="route-node-top">' +
              '<span class="route-node-cluster">' + esc(clusterLabel(topic.cluster)) + '</span>' +
              '<span class="route-node-docs">' + docCount + ' 篇</span>' +
            '</span>' +
            '<strong class="route-node-title">' + esc(topic.label) + '</strong>' +
            '<span class="route-node-foot">' +
              '<span class="route-node-weight">' +
                '<span class="route-meter" aria-hidden="true">' + meterHtml(node.weight) + '</span>' +
                '<span>' + esc(weightLabel(node.weight)) + '</span>' +
              '</span>' +
            '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function buildTreeOutline(track) {
    const nodeSet = new Set();
    const nodesOrder = [];
    (track.nodes || []).forEach(function (tid) {
      if (topicById.has(tid) && !nodeSet.has(tid)) {
        nodeSet.add(tid);
        nodesOrder.push(tid);
      }
    });
    const links = (track.links || []).filter(function (link) {
      return link && nodeSet.has(link.from) && nodeSet.has(link.to) && link.from !== link.to;
    });
    const children = new Map();
    const parents = new Map();
    nodesOrder.forEach(function (tid) {
      children.set(tid, []);
      parents.set(tid, []);
    });
    links.forEach(function (link) {
      children.get(link.from).push(link.to);
      parents.get(link.to).push(link.from);
    });
    children.forEach(function (list) {
      list.sort(function (a, b) {
        return nodesOrder.indexOf(a) - nodesOrder.indexOf(b);
      });
    });
    const roots = nodesOrder.filter(function (tid) {
      return parents.get(tid).length === 0;
    });
    return { nodesOrder: nodesOrder, children: children, parents: parents, roots: roots };
  }

  function renderTimeline(track, layout) {
    const parts = [];
    parts.push(
      '<div class="tl-intro">' +
        '<p class="route-kicker">当前路线</p>' +
        '<h2>' + esc(track.label) + '</h2>' +
        '<p class="tl-intro-desc">' + esc(track.summary || '') + '</p>' +
        '<p class="tl-intro-hint">' +
          '<span class="route-legend-arrow" aria-hidden="true"></span>' +
          '<span>箭头表示建议学习顺序，并非硬性门槛；不同分支可并行。</span>' +
        '</p>' +
      '</div>'
    );
    if (!layout.nodes.length) {
      parts.push('<p class="tl-empty">这条路线还没有技术点。点击「编辑路线」添加节点与父子关系。</p>');
      els.timeline.innerHTML = parts.join('');
      return;
    }
    const outline = buildTreeOutline(track);
    const seen = new Set();
    function cardHtml(tid, isMergeRef) {
      const topic = topicById.get(tid);
      if (!topic) return '';
      const styleInfo = bandStyleFor(topic);
      const weight = track.weights[tid] || 0;
      const docCount = (topic.docs || []).length;
      if (isMergeRef) {
        return (
          '<li class="tl-merge-ref">' +
            '<button type="button" class="tl-ref" data-topic="' + esc(tid) +
            '" aria-pressed="false">↘ 汇合到 <strong>' + esc(topic.label) + '</strong>' +
            '<small>已在上方分支出现</small></button>' +
          '</li>'
        );
      }
      return (
        '<li class="tl-item">' +
          '<button type="button" class="tl-card" data-topic="' + esc(tid) +
          '" aria-pressed="false" style="--node-color:' + esc(styleInfo.color) +
          ';--node-rgb:' + esc(styleInfo.rgb) + '">' +
            '<span class="tl-card-main">' +
              '<span class="tl-card-title">' + esc(topic.label) + '</span>' +
              '<span class="tl-card-meta">' + esc(clusterLabel(topic.cluster)) +
                (outline.parents.get(tid).length > 1 ? ' · 汇合自 ' + outline.parents.get(tid).length + ' 个分支' : '') +
              '</span>' +
            '</span>' +
            '<span class="tl-card-side">' +
              '<span class="tl-card-weight">' +
                '<span class="route-meter" aria-hidden="true">' + meterHtml(weight) + '</span>' +
                esc(weightLabel(weight)) +
              '</span>' +
              '<span>' + docCount + ' 篇教程</span>' +
            '</span>' +
          '</button>' +
          childrenHtml(tid) +
        '</li>'
      );
    }
    function childrenHtml(tid) {
      const list = outline.children.get(tid) || [];
      if (!list.length) return '';
      const items = list
        .map(function (child) {
          if (seen.has(child)) return cardHtml(child, true);
          seen.add(child);
          return cardHtml(child, false);
        })
        .join('');
      return '<ul class="tl-children">' + items + '</ul>';
    }
    const rootItems = outline.roots
      .map(function (root) {
        seen.add(root);
        return cardHtml(root, false);
      })
      .join('');
    parts.push('<ul class="tl-tree">' + rootItems + '</ul>');
    els.timeline.innerHTML = parts.join('');
  }

  function renderRoleUI(track) {
    els.roleName.textContent = track.label;
    els.roleMeta.textContent =
      countUniqueTopics(track) + ' 项技术点 · ' + (track.links || []).length + ' 条学习关系';
    const hasLocalDraft = hasDraft(state.roleId);
    els.draftBadge.hidden = !hasLocalDraft || !state.showDraft;
    els.draftBadge.textContent = '本机草稿';
    els.draftBadge.title = '当前显示本机草稿，点击“查看默认路线”可切换回新版。';
    els.draftToggle.hidden = !hasLocalDraft;
    els.draftToggle.textContent = state.showDraft ? '查看默认路线' : '查看本机草稿';
    els.draftToggle.setAttribute('aria-pressed', String(hasLocalDraft && state.showDraft));
    els.editBtn.textContent = hasLocalDraft ? '编辑本机草稿' : '编辑路线';
    els.roleBtn.setAttribute(
      'aria-label',
      '当前路线：' + track.label + '，' + countUniqueTopics(track) + ' 项技术点，点击切换路线'
    );
  }

  function renderRoleMenu() {
    function optionHtml(track) {
      const active = track.id === state.roleId;
      const tree = state.showDraft && track.id === state.roleId ? getEffectiveTree(track.id) : cloneTree(track);
      return (
        '<button type="button" class="route-menu-opt' + (active ? ' is-active' : '') +
        '" role="menuitemradio" aria-checked="' + active + '" data-role="' + esc(track.id) + '">' +
          '<span>' + esc(track.label) + '</span>' +
          '<em>' + tree.nodes.length + ' 项</em>' +
        '</button>'
      );
    }
    const parts = [];
    if (data.starter && trackById.has(data.starter.id)) {
      parts.push(
        '<div class="route-menu-group">' +
          '<p class="route-menu-title">入门路线</p>' +
          optionHtml(data.starter) +
        '</div>'
      );
    }
    const seenRoles = new Set();
    (data.roleGroups || []).forEach(function (group) {
      const members = data.roles.filter(function (role) {
        return role && role.group === group.id;
      });
      if (!members.length) return;
      members.forEach(function (role) {
        seenRoles.add(role.id);
      });
      parts.push(
        '<div class="route-menu-group">' +
          '<p class="route-menu-title">' + esc(group.label) + '</p>' +
          members.map(optionHtml).join('') +
        '</div>'
      );
    });
    const others = data.roles.filter(function (role) {
      return role && !seenRoles.has(role.id);
    });
    if (others.length) {
      parts.push(
        '<div class="route-menu-group">' +
          '<p class="route-menu-title">其他岗位</p>' +
          others.map(optionHtml).join('') +
        '</div>'
      );
    }
    els.roleMenu.innerHTML = parts.join('');
  }

  function renderWeightPills(track) {
    const counts = weightCounts(track);
    const options = [
      { id: 'all', label: '全部' },
      { id: '3', label: weightLabel(3) },
      { id: '2', label: weightLabel(2) },
      { id: '1', label: weightLabel(1) },
    ];
    els.weightFilters.innerHTML = options
      .map(function (opt) {
        const active = state.filter === opt.id;
        const count = counts[opt.id];
        const disabled = opt.id !== 'all' && count === 0;
        const meter =
          opt.id === 'all'
            ? ''
            : '<span class="route-meter" aria-hidden="true">' + meterHtml(Number(opt.id)) + '</span>';
        return (
          '<button type="button" class="route-filter' + (active ? ' is-active' : '') +
          '" data-filter="' + opt.id + '" aria-pressed="' + active + '"' +
          (disabled ? ' disabled' : '') + '>' +
            meter +
            '<span>' + esc(opt.label) + '</span>' +
            '<span class="route-filter-count">' + count + '</span>' +
          '</button>'
        );
      })
      .join('');
  }

  function renderHint(matches) {
    const hasQuery = matches.tokens.length > 0;
    const hasFilter = state.filter !== 'all';
    let text = '';
    if (hasFilter) {
      text = '已高亮 ' + weightLabel(Number(state.filter)) + ' · ' + matches.main.size + ' 项';
    }
    if (hasQuery) {
      if (text) text += ' · ';
      if (matches.main.size > 0) {
        text += '搜索命中 ' + matches.main.size + ' 个路线技术点';
      } else {
        text += '路线内没有匹配的技术点';
      }
      const extraCount = matches.extraMatches.length;
      if (extraCount > 0) {
        text += ' · 另有 ' + extraCount + ' 个相关拓展';
        if (matches.main.size === 0) {
          text +=
            ' <button type="button" class="route-hint-link" data-action="open-extras">查看拓展</button>';
        }
      }
    }
    els.filterHint.innerHTML = text;
  }

  function applyStates() {
    if (!state.layout) return;
    const track = getEffectiveTrack(state.roleId);
    normalizeFilter(track);
    const matches = computeMatches(track);
    const layout = state.layout;

    Array.prototype.forEach.call(els.nodesLayer.querySelectorAll('.route-node'), function (node) {
      const id = node.dataset.topic;
      const dim = !matches.main.has(id);
      node.classList.toggle('is-dim', dim);
      node.classList.toggle('is-active', id === state.activeTopic);
      node.setAttribute('aria-pressed', id === state.activeTopic ? 'true' : 'false');
    });

    Array.prototype.forEach.call(els.edgeGroup.querySelectorAll('.route-edge'), function (edge) {
      const fromTopic = edge.dataset.fromTopic;
      const toTopic = edge.dataset.toTopic;
      const active =
        !!state.activeTopic && (fromTopic === state.activeTopic || toTopic === state.activeTopic);
      const dim = !matches.main.has(fromTopic) && !matches.main.has(toTopic);
      edge.classList.toggle('is-dim', dim && !active);
      edge.classList.toggle('is-active', active);
      edge.style.markerEnd = active ? 'url(#routeArrowActive)' : 'url(#routeArrow)';
    });

    Array.prototype.forEach.call(
      els.timeline.querySelectorAll('.tl-card, .tl-ref'),
      function (card) {
        const id = card.dataset.topic;
        const dim = !matches.main.has(id);
        card.classList.toggle('is-dim', dim);
        card.classList.toggle('is-active', id === state.activeTopic);
        if (card.classList.contains('tl-card')) {
          card.setAttribute('aria-pressed', id === state.activeTopic ? 'true' : 'false');
        }
      }
    );

    renderWeightPills(track);
    renderHint(matches);
  }

  /* ---------- 抽屉：技术点档案 ---------- */

  function compareRowsHtml(topicId) {
    return (
      '<div class="rd-compare">' +
      allTracks
        .map(function (track) {
          const active = track.id === state.roleId;
          const weight = getEffectiveWeights(track.id)[topicId] || 0;
          return (
            '<button type="button" class="rd-compare-row' + (active ? ' is-active' : '') +
            '" data-action="compare-role" data-role="' + esc(track.id) + '" data-topic="' +
            esc(topicId) + '"' + (active ? ' aria-current="true"' : '') + '>' +
              '<span class="rd-compare-label">' + esc(track.label) + '</span>' +
              '<span class="rd-compare-meter"><span class="route-meter" aria-hidden="true">' +
                meterHtml(weight) + '</span></span>' +
              '<span class="rd-compare-text">' + esc(weightLabel(weight)) + '</span>' +
            '</button>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function docsHtml(topic) {
    const docs = (topic.docs || [])
      .map(function (path) {
        return docByPath.get(path) || (data.docs && data.docs[path]);
      })
      .filter(Boolean);
    if (!docs.length) {
      return '<p class="rd-empty-note">这个技术点暂时还没有关联教程。</p>';
    }
    return (
      '<div class="rd-docs">' +
      docs
        .map(function (doc) {
          const summary = doc.summary
            ? '<span class="rd-doc-summary">' + esc(doc.summary) + '</span>'
            : '';
          const meta = doc.number ? '教程 ' + doc.number : '教程';
          const localLink = doc.localUrl
            ? '<a class="rd-doc-link" href="' + esc('../' + doc.localUrl) + '">站内阅读 →</a>'
            : '';
          const sourceLink = doc.url
            ? '<a class="rd-doc-link rd-doc-link--source" href="' + esc(doc.url) + '" target="_blank" rel="noopener">GitHub 原文 ↗</a>'
            : '';
          return (
            '<div class="rd-doc">' +
              '<span class="rd-doc-title">' + esc(doc.title || doc.name || doc.doc) + '</span>' +
              summary +
              '<span class="rd-doc-meta">' + esc(meta) + '</span>' +
              '<span class="rd-doc-actions">' + localLink + sourceLink + '</span>' +
            '</div>'
          );
        })
        .join('') +
      '</div>'
    );
  }

  function treeRelations(track, topicId) {
    const nodeSet = routeInfo(track);
    const parents = [];
    const children = [];
    (track.links || []).forEach(function (link) {
      if (!link) return;
      if (link.to === topicId && nodeSet.has(link.from) && parents.indexOf(link.from) === -1) {
        parents.push(link.from);
      }
      if (link.from === topicId && nodeSet.has(link.to) && children.indexOf(link.to) === -1) {
        children.push(link.to);
      }
    });
    const siblings = [];
    parents.forEach(function (pid) {
      (track.links || []).forEach(function (link) {
        if (
          link &&
          link.from === pid &&
          link.to !== topicId &&
          nodeSet.has(link.to) &&
          siblings.indexOf(link.to) === -1
        ) {
          siblings.push(link.to);
        }
      });
    });
    return { parents: parents, children: children, siblings: siblings };
  }

  function topicChipHtml(tid) {
    const topic = topicById.get(tid);
    if (!topic) return '';
    return (
      '<button type="button" class="rd-rel-chip" data-action="rel-topic" data-topic="' +
      esc(tid) + '">' + esc(topic.label) + '</button>'
    );
  }

  function treeCardHtml(topic, track, weight) {
    const inRoute = routeInfo(track).has(topic.id);
    if (inRoute) {
      const rel = treeRelations(track, topic.id);
      const styleInfo = bandStyleFor(topic);
      const blocks = [];
      if (rel.parents.length) {
        blocks.push(
          '<div class="rd-tree-group">' +
            '<p class="rd-tree-label">' + (rel.parents.length > 1 ? '建议先学 · 汇合自 ' + rel.parents.length + ' 个分支' : '建议先学') + '</p>' +
            '<div class="rd-rel-list">' + rel.parents.map(topicChipHtml).join('') + '</div>' +
          '</div>'
        );
      } else {
        blocks.push(
          '<div class="rd-tree-group">' +
            '<p class="rd-tree-label">起点</p>' +
            '<p class="rd-tree-note">没有标注建议先学的节点，可以从这里开始。</p>' +
          '</div>'
        );
      }
      if (rel.children.length) {
        blocks.push(
          '<div class="rd-tree-group">' +
            '<p class="rd-tree-label">' + (rel.children.length > 1 ? '后续分支 · ' + rel.children.length + ' 项可并行' : '后续') + '</p>' +
            '<div class="rd-rel-list">' + rel.children.map(topicChipHtml).join('') + '</div>' +
          '</div>'
        );
      } else {
        blocks.push(
          '<div class="rd-tree-group">' +
            '<p class="rd-tree-label">路线终点</p>' +
            '<p class="rd-tree-note">当前分支到这里结束。</p>' +
          '</div>'
        );
      }
      if (rel.siblings.length) {
        blocks.push(
          '<div class="rd-tree-group">' +
            '<p class="rd-tree-label">可并行学习</p>' +
            '<p class="rd-tree-note">与当前节点共享上一学习节点，可同时学习：</p>' +
            '<div class="rd-rel-list">' + rel.siblings.map(topicChipHtml).join('') + '</div>' +
          '</div>'
        );
      }
      return (
        '<section class="rd-treecard" style="--node-color:' + esc(styleInfo.color) +
        ';--node-rgb:' + esc(styleInfo.rgb) + '">' +
          '<p class="rd-treecard-label">路线节点 · 建议顺序与分支</p>' +
          blocks.join('') +
        '</section>'
      );
    }
    if (weight > 0) {
      return (
        '<section class="rd-treecard rd-treecard--extra" style="--node-color:#6a766f;--node-rgb:106,118,111">' +
          '<p class="rd-treecard-label">相关拓展</p>' +
          '<h3 class="rd-treecard-title">未排入当前学习路线</h3>' +
          '<p class="rd-treecard-note">该技术点按岗位权重列为「' + esc(weightLabel(weight)) +
          '」参考，目前不在路线节点中；可在「编辑路线」中把它加入路线。</p>' +
        '</section>'
      );
    }
    return (
      '<section class="rd-treecard rd-treecard--extra" style="--node-color:#6a766f;--node-rgb:106,118,111">' +
        '<p class="rd-treecard-label">未列入路线</p>' +
        '<h3 class="rd-treecard-title">当前路线未重点关注</h3>' +
        '<p class="rd-treecard-note">该技术点在当前岗位权重为非重点；可在下方切换其他岗位对比，或在「编辑路线」中手动加入。</p>' +
      '</section>'
    );
  }

  function globalRelationsHtml(topic, track) {
    const inRoute = routeInfo(track);
    const weights = track.weights || {};
    function keep(id) {
      return !!topicById.get(id) && (inRoute.has(id) || (weights[id] || 0) > 0);
    }
    const used = new Set();
    function take(ids) {
      const out = [];
      (ids || []).forEach(function (id) {
        if (!keep(id) || used.has(id)) return;
        used.add(id);
        out.push(id);
      });
      return out;
    }
    const groups = [
      { label: '后续可进阶', ids: take(prereqOut.get(topic.id)) },
      { label: '前置基础', ids: take(prereqIn.get(topic.id)) },
      { label: '相关技术', ids: take(relatedAdj.get(topic.id)) },
    ];
    const html = groups
      .filter(function (group) {
        return group.ids.length > 0;
      })
      .map(function (group) {
        return (
          '<div class="rd-rel-group">' +
            '<p class="rd-rel-label">' + esc(group.label) + ' · ' + group.ids.length + '</p>' +
            '<div class="rd-rel-list">' +
            group.ids
              .map(function (id) {
                const neighbor = topicById.get(id);
                const meta = inRoute.has(id)
                  ? weightLabel(weights[id] || 0) || '路线内'
                  : weightLabel(weights[id] || 0);
                return (
                  '<button type="button" class="rd-rel-chip" data-action="rel-topic" data-topic="' +
                  esc(id) + '">' + esc(neighbor.label) + '<small>' + esc(meta) + '</small></button>'
                );
              })
              .join('') +
            '</div>' +
          '</div>'
        );
      })
      .join('');
    return html || '<p class="rd-empty-note">当前路线内暂无关联技术点。</p>';
  }

  function renderInspector(topicId) {
    const topic = topicById.get(topicId);
    if (!topic) return;
    const track = getEffectiveTrack(state.roleId);
    const weight = track.weights[topicId] || 0;
    const inRoute = routeInfo(track).has(topicId);
    const kicker = inRoute
      ? '路线节点 · ' + track.label
      : weight > 0
        ? '相关拓展 · ' + track.label
        : '未列入路线 · ' + track.label;
    const band = bandById.get(topic.band);
    const priority = priorityLabels[topic.priority] || topic.priority || '';
    const tags = [
      '<span class="rd-tag"><span class="route-meter" aria-hidden="true">' + meterHtml(weight) +
        '</span>' + esc(weightLabel(weight)) + '</span>',
    ];
    if (priority) tags.push('<span class="rd-tag">' + esc(priority) + '</span>');
    if (band) {
      tags.push(
        '<span class="rd-tag"><span class="rd-tag-dot" style="--tag-color:' + esc(band.color) +
        '"></span>' + esc(band.label || band.id) + '</span>'
      );
    }
    tags.push('<span class="rd-tag">' + esc(clusterLabel(topic.cluster)) + '</span>');

    els.drawerContent.innerHTML =
      '<header class="rd-head">' +
        '<p class="rd-kicker">' + esc(kicker) + '</p>' +
        '<h2 class="rd-title">' + esc(topic.label) + '</h2>' +
        '<button type="button" class="rd-close" data-action="close-drawer" aria-label="关闭技术点详情">×</button>' +
      '</header>' +
      '<div class="rd-tags">' + tags.join('') + '</div>' +
      '<p class="rd-desc">' + esc(topic.desc || '') + '</p>' +
      treeCardHtml(topic, track, weight) +
      '<h3 class="rd-section-title">各岗位权重对比</h3>' +
      compareRowsHtml(topicId) +
      '<h3 class="rd-section-title">对应教程 · ' + (topic.docs || []).length + ' 篇</h3>' +
      docsHtml(topic) +
      '<h3 class="rd-section-title">全局关系</h3>' +
      globalRelationsHtml(topic, track) +
      '<p class="rd-note">权重分为核心（3）/ 常用（2）/ 了解（1），只表示该岗位路线的侧重；箭头表示建议学习顺序，并非硬性门槛，不同分支可并行。</p>';
  }

  /* ---------- 抽屉：路线总览 ---------- */

  function renderOverview() {
    const track = getEffectiveTrack(state.roleId);
    const outline = buildTreeOutline(track);
    const seen = new Set();

    function ovItemHtml(tid, mergeRef) {
      const topic = topicById.get(tid);
      if (!topic) return '';
      const weight = track.weights[tid] || 0;
      const pCount = outline.parents.get(tid).length;
      const cCount = outline.children.get(tid).length;
      const badges = [];
      if (mergeRef) badges.push('<span class="ov-badge ov-badge--merge">汇合</span>');
      else if (pCount > 1) badges.push('<span class="ov-badge ov-badge--merge">汇合 ×' + pCount + '</span>');
      if (!mergeRef && cCount > 1) badges.push('<span class="ov-badge">并行 ×' + cCount + '</span>');
      const item =
        '<button type="button" class="ov-item' + (mergeRef ? ' ov-item--merge' : '') +
        '" data-action="rel-topic" data-topic="' + esc(tid) + '">' +
          '<span class="ov-item-title">' + esc(topic.label) + '</span>' +
          badges.join('') +
          '<span class="ov-item-cluster">' + esc(clusterLabel(topic.cluster)) + '</span>' +
          '<span class="ov-item-weight"><span class="route-meter" aria-hidden="true">' +
            meterHtml(weight) + '</span>' + esc(weightLabel(weight)) + '</span>' +
        '</button>';
      if (mergeRef) {
        return '<li class="ov-node ov-node--merge">' + item + '</li>';
      }
      const kids = (outline.children.get(tid) || [])
        .map(function (child) {
          if (seen.has(child)) return ovItemHtml(child, true);
          seen.add(child);
          return ovItemHtml(child, false);
        })
        .join('');
      return (
        '<li class="ov-node">' +
          item +
          (kids ? '<ul class="ov-children">' + kids + '</ul>' : '') +
        '</li>'
      );
    }

    const roots = outline.roots
      .map(function (root) {
        seen.add(root);
        return ovItemHtml(root, false);
      })
      .join('');
    const extras = extrasFor(track);
    const extraHtml = extras.length
      ? '<section class="ov-extra" id="ovExtras">' +
        '<h3 class="ov-extra-title">相关拓展 · 未排入路线（' + extras.length + ' 项）</h3>' +
        '<div class="ov-extra-list">' +
        extras
          .map(function (entry) {
            return (
              '<button type="button" class="ov-extra-item" data-action="rel-topic" data-topic="' +
              esc(entry.topic.id) + '">' + esc(entry.topic.label) +
              '<small>' + esc(weightLabel(entry.weight)) + '</small></button>'
            );
          })
          .join('') +
        '</div>' +
        '<p class="rd-note">岗位权重高于「非重点」但暂未排入路线的技术点；可在「编辑路线」中把它们加入路线。</p>' +
      '</section>'
      : '';
    els.drawerContent.innerHTML =
      '<header class="rd-head">' +
        '<p class="rd-kicker">路线总览 · ' + esc(track.label) + '</p>' +
        '<h2 class="rd-title">学习路线分支总览</h2>' +
        '<button type="button" class="rd-close" data-action="close-drawer" aria-label="关闭路线总览">×</button>' +
      '</header>' +
      '<p class="ov-intro">' + esc(track.summary || '') +
        ' 箭头表示建议学习顺序，并非硬性门槛；不同分支可并行，多个分支也可以汇合。点击任意技术点查看它的档案与岗位权重对比。</p>' +
      (roots
        ? '<div class="ov-tree"><ul class="ov-children ov-children--root">' + roots + '</ul></div>'
        : '<p class="rd-empty-note">这条路线还没有技术点。</p>') +
      extraHtml +
      '<p class="rd-note">共 ' + countUniqueTopics(track) + ' 项路线技术点 · ' +
        (track.links || []).length + ' 条学习关系' +
        (extras.length ? ' · ' + extras.length + ' 项相关拓展' : '') +
        '。清单只表示分支关系与岗位侧重。</p>';
  }

  /* ---------- 抽屉交互 ---------- */

  function showDrawer() {
    els.drawerBackdrop.hidden = false;
    els.drawer.classList.add('open');
    els.drawer.setAttribute('aria-hidden', 'false');
  }

  function closeDrawer() {
    const wasOpen = els.drawer.classList.contains('open');
    els.drawer.classList.remove('open');
    els.drawer.setAttribute('aria-hidden', 'true');
    els.drawerBackdrop.hidden = true;
    state.activeTopic = null;
    state.drawerMode = null;
    if (wasOpen && state.layout) applyStates();
  }

  function openInspector(topicId, opts) {
    const options = opts || {};
    if (!topicById.has(topicId)) return;
    state.activeTopic = topicId;
    state.drawerMode = 'inspector';
    renderInspector(topicId);
    showDrawer();
    els.drawerContent.scrollTop = 0;
    applyStates();
    if (options.center) centerOnNode(topicId);
  }

  function openOverview(scrollToExtras) {
    state.activeTopic = null;
    state.drawerMode = 'overview';
    renderOverview();
    showDrawer();
    els.drawerContent.scrollTop = 0;
    applyStates();
    if (scrollToExtras) {
      const extras = $('ovExtras');
      if (extras) {
        requestAnimationFrame(function () {
          els.drawerContent.scrollTop = Math.max(
            0,
            els.drawerContent.scrollHeight - els.drawerContent.clientHeight
          );
        });
      }
    }
  }

  /* ---------- 缩放与平移 ---------- */

  const MIN_K = 0.3;
  const MAX_K = 2.2;

  function applyTransform() {
    els.world.style.transform =
      'translate(' + state.view.x.toFixed(1) + 'px, ' + state.view.y.toFixed(1) + 'px) scale(' +
      state.view.k.toFixed(4) + ')';
    els.zoomVal.textContent = Math.round(state.view.k * 100) + '%';
  }

  function fitView() {
    if (mobileQuery.matches || state.editorOpen || !state.layout || !state.layout.nodes.length) return;
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const layout = state.layout;
    const tl = document.querySelector('.route-hud--tl');
    let padTop = 24;
    if (tl) {
      const tlRect = tl.getBoundingClientRect();
      if (tlRect.height) padTop = Math.max(24, tlRect.bottom - rect.top + 14);
    }
    const padLeft = 24;
    const padRight = 24;
    const padBottom = 66;
    const availW = Math.max(120, rect.width - padLeft - padRight);
    const availH = Math.max(120, rect.height - padTop - padBottom);
    let k = Math.min(availW / layout.worldW, availH / layout.worldH, 1.15);
    k = clamp(k, MIN_K, MAX_K);
    const x = padLeft + (availW - layout.worldW * k) / 2;
    const y = padTop + (availH - layout.worldH * k) / 2;
    state.view = { x: x, y: y, k: k, moved: false };
    applyTransform();
  }

  function zoomAt(px, py, factor) {
    if (!state.layout) return;
    const nextK = clamp(state.view.k * factor, MIN_K, MAX_K);
    if (nextK === state.view.k) return;
    const worldX = (px - state.view.x) / state.view.k;
    const worldY = (py - state.view.y) / state.view.k;
    state.view.x = px - worldX * nextK;
    state.view.y = py - worldY * nextK;
    state.view.k = nextK;
    state.view.moved = true;
    applyTransform();
  }

  function zoomBy(factor) {
    if (mobileQuery.matches || state.editorOpen) return;
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    zoomAt(rect.width / 2, rect.height / 2, factor);
  }

  function centerOnNode(topicId) {
    if (mobileQuery.matches || state.editorOpen || !state.layout) return;
    const node = state.layout.nodes.find(function (item) {
      return item.id === topicId;
    });
    if (!node) return;
    const rect = els.viewport.getBoundingClientRect();
    if (!rect.width || !rect.height) return;
    const drawerW = Math.min(410, rect.width * 0.94);
    const availW = rect.width - drawerW;
    const targetX = availW > 240 ? availW / 2 : rect.width / 2;
    const targetY = rect.height / 2;
    state.view.x = targetX - (node.x + node.w / 2) * state.view.k;
    state.view.y = targetY - (node.y + node.h / 2) * state.view.k;
    state.view.moved = true;
    applyTransform();
  }

  /* ---------- 路线切换与角色菜单 ---------- */

  function setRoleMenu(open) {
    els.roleMenu.hidden = !open;
    els.roleBtn.setAttribute('aria-expanded', open ? 'true' : 'false');
  }

  function persistRole() {
    try {
      localStorage.setItem(ROLE_KEY, state.roleId);
    } catch (err) {
      /* 忽略存储失败 */
    }
  }

  function syncRoleUrl() {
    try {
      const url = new URL(location.href);
      if (state.roleId === starterId) url.searchParams.delete('role');
      else url.searchParams.set('role', state.roleId);
      history.replaceState(null, '', url.toString());
    } catch (err) {
      /* 某些本地环境禁止修改地址栏，忽略 */
    }
  }

  function syncSearchInput() {
    els.searchInput.value = state.query;
    els.searchClear.hidden = !state.query;
  }

  function selectRole(id, opts) {
    const options = opts || {};
    if (!trackById.has(id)) return;
    setRoleMenu(false);
    const changed = id !== state.roleId;
    if (!changed && !options.force) {
      if (!options.keepTopic) closeDrawer();
      return;
    }
    state.roleId = id;
    if (changed && !state.editorOpen) state.showDraft = false;
    persistRole();
    syncRoleUrl();
    state.query = '';
    state.filter = 'all';
    syncSearchInput();
    if (!options.keepTopic) closeDrawer();
    if (state.editorOpen) {
      renderRoleMenu();
      return;
    }
    renderAll({ fit: true });
    if (options.keepTopic) {
      openInspector(options.keepTopic, { center: !mobileQuery.matches });
    }
    if (mobileQuery.matches) els.timeline.scrollTop = 0;
  }

  /* ---------- 主题切换（与主地图共用 roadmap-theme） ---------- */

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
        /* 忽略存储失败 */
      }
    }
  }

  function bindTheme() {
    applyTheme(currentTheme(), false);
    els.themeToggle.addEventListener('click', function () {
      applyTheme(currentTheme() === 'dark' ? 'light' : 'dark', true);
    });
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    const onChange = function (event) {
      try {
        const saved = localStorage.getItem('roadmap-theme');
        if (saved === 'dark' || saved === 'light') return;
      } catch (err) {
        /* 忽略 */
      }
      applyTheme(event.matches ? 'dark' : 'light', false);
    };
    if (media.addEventListener) media.addEventListener('change', onChange);
    else if (media.addListener) media.addListener(onChange);
  }

  /* ---------- 主渲染 ---------- */

  function renderAll(opts) {
    const options = opts || {};
    const track = getEffectiveTrack(state.roleId);
    const layout = buildLayout(track);
    state.layout = layout;
    els.timeline.hidden = !mobileQuery.matches;
    els.world.style.width = layout.worldW + 'px';
    els.world.style.height = layout.worldH + 'px';
    els.edgesSvg.setAttribute('width', layout.worldW);
    els.edgesSvg.setAttribute('height', layout.worldH);
    els.edgesSvg.setAttribute('viewBox', '0 0 ' + layout.worldW + ' ' + layout.worldH);

    renderCanvas(track, layout);
    renderTimeline(track, layout);
    renderRoleUI(track);
    renderRoleMenu();
    if (state.drawerMode === 'inspector' && state.activeTopic && topicById.has(state.activeTopic)) {
      renderInspector(state.activeTopic);
    } else if (state.drawerMode === 'overview') {
      renderOverview();
    }
    applyStates();
    if (state.editorOpen) return;
    if (options.fit) fitView();
    else applyTransform();
  }

  /* ---------- 编辑模式桥接 ---------- */

  let editorStart = null;

  function openEditor() {
    if (state.editorOpen) return;
    if (!state.showDraft && hasDraft(state.roleId) && !window.confirm(
      '当前显示默认路线，但本机已有这条路线的草稿。编辑器会自动保存：修改默认路线可能覆盖或清除原草稿。\n\n如需保留原草稿，请取消并先切换到本机草稿，在编辑器中导出 JSON 备份。\n\n继续编辑默认路线？'
    )) return;
    editorStart = { id: state.roleId, showDraft: state.showDraft, draft: JSON.stringify(drafts[state.roleId] || null) };
    setRoleMenu(false);
    closeDrawer();
    state.editorOpen = true;
    document.body.classList.add('is-editing');
    els.routeView.hidden = true;
    els.editorView.hidden = false;
    if (window.RouteEditor && typeof window.RouteEditor.mount === 'function') {
      window.RouteEditor.mount(els.editorView, { trackId: state.roleId, useDraft: state.showDraft });
    } else {
      els.editorView.innerHTML =
        '<div class="editor-shell"><p class="editor-empty">编辑脚本尚未加载，请刷新页面重试。</p></div>';
    }
  }

  function closeEditor() {
    if (!state.editorOpen) return;
    state.editorOpen = false;
    if (window.RouteEditor && typeof window.RouteEditor.unmount === 'function') {
      try {
        window.RouteEditor.unmount();
      } catch (err) {
        /* 忽略卸载异常，继续恢复预览 */
      }
    }
    document.body.classList.remove('is-editing');
    els.editorView.hidden = true;
    els.editorView.innerHTML = '';
    els.routeView.hidden = false;
    const unchanged = editorStart && editorStart.id === state.roleId &&
      editorStart.draft === JSON.stringify(drafts[state.roleId] || null);
    state.showDraft = unchanged ? editorStart.showDraft : hasDraft(state.roleId);
    editorStart = null;
    state.view.moved = false;
    renderAll({ fit: true });
    els.timeline.scrollTop = 0;
  }

  /* ---------- 事件绑定 ---------- */

  function bindEvents() {
    els.roleBtn.addEventListener('click', function () {
      setRoleMenu(els.roleMenu.hidden);
    });

    els.roleMenu.addEventListener('click', function (event) {
      const opt = event.target.closest('.route-menu-opt');
      if (!opt) return;
      selectRole(opt.dataset.role);
    });

    document.addEventListener('click', function (event) {
      if (els.roleMenu.hidden) return;
      const target = event.target;
      if (target && target.closest && target.closest('.route-panel--role')) return;
      setRoleMenu(false);
    });

    els.nodesLayer.addEventListener('click', function (event) {
      const node = event.target.closest('.route-node');
      if (!node) return;
      openInspector(node.dataset.topic, { center: !mobileQuery.matches });
    });

    els.timeline.addEventListener('click', function (event) {
      const card = event.target.closest('.tl-card, .tl-ref');
      if (!card) return;
      openInspector(card.dataset.topic, { center: false });
    });

    els.drawerContent.addEventListener('click', function (event) {
      const actionEl = event.target.closest('[data-action]');
      if (!actionEl) return;
      const action = actionEl.dataset.action;
      if (action === 'close-drawer') {
        closeDrawer();
      } else if (action === 'rel-topic') {
        const id = actionEl.dataset.topic;
        if (id) openInspector(id, { center: !mobileQuery.matches });
      } else if (action === 'compare-role') {
        const role = actionEl.dataset.role;
        const topicId = actionEl.dataset.topic;
        if (role && role !== state.roleId) selectRole(role, { keepTopic: topicId });
      }
    });

    els.drawerBackdrop.addEventListener('click', closeDrawer);

    els.overviewBtn.addEventListener('click', function () {
      if (els.drawer.classList.contains('open') && state.drawerMode === 'overview') {
        closeDrawer();
      } else {
        openOverview(false);
      }
    });

    els.editBtn.addEventListener('click', openEditor);
    els.draftToggle.addEventListener('click', function () {
      if (!hasDraft(state.roleId)) return;
      state.showDraft = !state.showDraft;
      closeDrawer();
      state.view.moved = false;
      renderAll({ fit: true });
    });

    function clearSearch() {
      state.query = '';
      syncSearchInput();
      applyStates();
    }

    els.searchInput.addEventListener('input', function () {
      state.query = els.searchInput.value.trim();
      els.searchClear.hidden = !els.searchInput.value;
      applyStates();
    });

    els.searchInput.addEventListener('keydown', function (event) {
      if (event.key !== 'Enter') return;
      event.preventDefault();
      if (!state.query) return;
      const track = getEffectiveTrack(state.roleId);
      const matches = computeMatches(track);
      for (let i = 0; i < track.nodes.length; i += 1) {
        if (matches.main.has(track.nodes[i])) {
          openInspector(track.nodes[i], { center: !mobileQuery.matches });
          return;
        }
      }
      if (matches.extraMatches.length) {
        openInspector(matches.extraMatches[0].topic.id, { center: false });
      }
    });

    els.searchClear.addEventListener('click', function () {
      clearSearch();
      els.searchInput.focus();
    });

    els.filterHint.addEventListener('click', function (event) {
      const link = event.target.closest('[data-action="open-extras"]');
      if (!link) return;
      openOverview(true);
    });

    els.weightFilters.addEventListener('click', function (event) {
      const btn = event.target.closest('.route-filter');
      if (!btn || btn.disabled) return;
      const hadFocus = document.activeElement === btn;
      state.filter = btn.dataset.filter;
      applyStates();
      if (hadFocus) {
        const next = els.weightFilters.querySelector('.route-filter[data-filter="' + state.filter + '"]');
        if (next) next.focus();
      }
    });

    /* 画布拖拽平移 */
    let drag = null;
    els.viewport.addEventListener('pointerdown', function (event) {
      if (mobileQuery.matches || state.editorOpen) return;
      if (event.pointerType === 'mouse' && event.button !== 0) return;
      const target = event.target;
      if (target && target.closest && target.closest('button, a, input, select, textarea')) return;
      drag = {
        pointerId: event.pointerId,
        startX: event.clientX,
        startY: event.clientY,
        originX: state.view.x,
        originY: state.view.y,
        moved: false,
      };
      try {
        els.viewport.setPointerCapture(event.pointerId);
      } catch (err) {
        /* 忽略 */
      }
    });

    els.viewport.addEventListener('pointermove', function (event) {
      if (!drag || event.pointerId !== drag.pointerId) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (!drag.moved && Math.hypot(dx, dy) > 4) {
        drag.moved = true;
        els.viewport.classList.add('is-panning');
      }
      if (!drag.moved) return;
      state.view.x = drag.originX + dx;
      state.view.y = drag.originY + dy;
      state.view.moved = true;
      applyTransform();
    });

    function endDrag(event) {
      if (!drag || (event && event.pointerId !== drag.pointerId)) return;
      const moved = drag.moved;
      drag = null;
      els.viewport.classList.remove('is-panning');
      if (!moved && event && event.type === 'pointerup') setRoleMenu(false);
    }
    els.viewport.addEventListener('pointerup', endDrag);
    els.viewport.addEventListener('pointercancel', endDrag);

    els.viewport.addEventListener(
      'wheel',
      function (event) {
        if (mobileQuery.matches || state.editorOpen) return;
        event.preventDefault();
        const rect = els.viewport.getBoundingClientRect();
        const unit = event.deltaMode === 1 ? 0.04 : 0.0012;
        const factor = clamp(Math.exp(-event.deltaY * unit), 0.6, 1.4);
        zoomAt(event.clientX - rect.left, event.clientY - rect.top, factor);
      },
      { passive: false }
    );

    els.zoomInBtn.addEventListener('click', function () {
      zoomBy(1.2);
    });
    els.zoomOutBtn.addEventListener('click', function () {
      zoomBy(1 / 1.2);
    });
    els.zoomFitBtn.addEventListener('click', fitView);

    document.addEventListener('keydown', function (event) {
      if (state.editorOpen) return;
      if (event.key === 'Escape') {
        if (!els.roleMenu.hidden) {
          setRoleMenu(false);
          els.roleBtn.focus();
          return;
        }
        if (els.drawer.classList.contains('open')) {
          closeDrawer();
          return;
        }
        if (document.activeElement === els.searchInput) {
          if (state.query) clearSearch();
          else els.searchInput.blur();
        }
        return;
      }
      const target = event.target;
      const typing =
        target &&
        (target.tagName === 'INPUT' ||
          target.tagName === 'TEXTAREA' ||
          target.tagName === 'SELECT' ||
          target.isContentEditable);
      if (typing || event.ctrlKey || event.metaKey || event.altKey) return;
      if (event.key === '/') {
        event.preventDefault();
        els.searchInput.focus();
        els.searchInput.select();
      } else if (event.key === 'f' || event.key === 'F') {
        event.preventDefault();
        fitView();
      } else if (event.key === '+' || event.key === '=') {
        event.preventDefault();
        zoomBy(1.2);
      } else if (event.key === '-' || event.key === '_') {
        event.preventDefault();
        zoomBy(1 / 1.2);
      }
    });

    if (window.ResizeObserver) {
      const observer = new ResizeObserver(function () {
        if (state.editorOpen || mobileQuery.matches || state.view.moved) return;
        if (state.layout) fitView();
      });
      observer.observe(els.viewport);
    }
    window.addEventListener('resize', function () {
      if (state.editorOpen || mobileQuery.matches || state.view.moved || !state.layout) return;
      fitView();
    });

    function onMediaChange() {
      if (state.editorOpen) return;
      setRoleMenu(false);
      state.view.moved = false;
      els.timeline.hidden = !mobileQuery.matches;
      if (!mobileQuery.matches) fitView();
      els.timeline.scrollTop = 0;
    }
    if (mobileQuery.addEventListener) mobileQuery.addEventListener('change', onMediaChange);
    else if (mobileQuery.addListener) mobileQuery.addListener(onMediaChange);
  }

  /* ---------- 自定义排布接口（供 editor.js 使用） ---------- */

  function saveDraft(id, draftData) {
    if (!trackById.has(id)) return false;
    const clean = sanitizeDraft(draftData);
    if (!clean) return false;
    const old = drafts[id];
    drafts[id] = clean;
    if (!persistDrafts()) {
      if (old) drafts[id] = old; else delete drafts[id];
      return false;
    }
    renderRoleMenu();
    if (!state.editorOpen && state.roleId === id) renderAll({ fit: true });
    return true;
  }

  function clearDraft(id) {
    if (!hasDraft(id)) return false;
    const old = drafts[id];
    delete drafts[id];
    if (!persistDrafts()) {
      drafts[id] = old;
      return false;
    }
    renderRoleMenu();
    if (!state.editorOpen && state.roleId === id) renderAll({ fit: true });
    return true;
  }

  function getEditorData(id, useDraft) {
    const base = trackById.get(id);
    if (!base) return null;
    const includeDraft = useDraft !== false;
    const effective = getEffectiveTrack(id, includeDraft);
    return {
      id: base.id,
      label: base.label || base.id,
      summary: base.summary || '',
      group: base.group || '',
      isStarter: base.id === starterId,
      nodes: effective.nodes.slice(),
      links: cloneLinks(effective.links),
      positions: Object.assign({}, effective.positions || {}),
      weights: Object.assign({}, effective.weights),
      customTopics: includeDraft && drafts[id] ? (drafts[id].customTopics || []).map(function (topic) { return { id: topic.id, label: topic.label }; }) : [],
      published: getPublishedData(id),
      isDraft: includeDraft && hasDraft(id),
    };
  }

  function getTracks() {
    return allTracks.map(function (track) {
      return {
        id: track.id,
        label: track.label || track.id,
        summary: track.summary || '',
        group: track.group || '',
        isStarter: track.id === starterId,
      };
    });
  }

  window.RouteApp = {
    getTracks: getTracks,
    getEditorData: getEditorData,
    saveDraft: saveDraft,
    registerCustomTopics: registerCustomTopics,
    clearDraft: clearDraft,
    hasDraft: hasDraft,
    selectRole: selectRole,
    openEditor: openEditor,
    closeEditor: closeEditor,
    isEditorOpen: function () {
      return state.editorOpen;
    },
    getCurrentRoleId: function () {
      return state.roleId;
    },
    fitView: fitView,
    buildLayout: buildLayout,
    renderAll: renderAll,
    groups: (data.roleGroups || []).map(function (group) {
      return { id: group.id, label: group.label };
    }),
  };

  /* ---------- 初始化 ---------- */

  renderRoleMenu();
  bindEvents();
  bindTheme();
  renderAll({ fit: true });
})();
