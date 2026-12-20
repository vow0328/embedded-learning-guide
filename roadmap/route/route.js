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

  /* ---------- 路线布局（从左到右分层 DAG + 正交走线） ---------- */

  const LAYOUT = {
    padX: 40,
    padTop: 36,
    padBottom: 36,
    nodeW: 210,
    nodeH: 86,
    gapX: 72,
    gapY: 28,
    dummyHalf: 3,
    dummyGap: 10,
    dummyDummyGap: 5,
    laneSpacing: 9,
    lanePad: 26,
    corner: 8,
  };

  function polylineFromPoints(points, radius) {
    const clean = [];
    points.forEach(function (point) {
      if (!point || !Number.isFinite(point.x) || !Number.isFinite(point.y)) return;
      const last = clean[clean.length - 1];
      if (last && Math.abs(last.x - point.x) < 0.01 && Math.abs(last.y - point.y) < 0.01) return;
      clean.push({ x: point.x, y: point.y });
    });
    if (clean.length < 2) return '';
    const simplified = [clean[0]];
    for (let i = 1; i < clean.length - 1; i += 1) {
      const before = simplified[simplified.length - 1];
      const point = clean[i];
      const after = clean[i + 1];
      const sameX = Math.abs(before.x - point.x) < 0.01 && Math.abs(point.x - after.x) < 0.01;
      const sameY = Math.abs(before.y - point.y) < 0.01 && Math.abs(point.y - after.y) < 0.01;
      if ((sameX || sameY) &&
          (point.x - before.x) * (after.x - point.x) +
          (point.y - before.y) * (after.y - point.y) >= 0) continue;
      simplified.push(point);
    }
    simplified.push(clean[clean.length - 1]);
    function coord(point) {
      return round1(point.x) + ' ' + round1(point.y);
    }
    let d = 'M ' + coord(simplified[0]);
    for (let i = 1; i < simplified.length - 1; i += 1) {
      const prev = simplified[i - 1];
      const corner = simplified[i];
      const next = simplified[i + 1];
      const inLen = Math.hypot(corner.x - prev.x, corner.y - prev.y);
      const outLen = Math.hypot(next.x - corner.x, next.y - corner.y);
      const r = Math.min(radius, inLen / 2, outLen / 2);
      if (r < 1) {
        d += ' L ' + coord(corner);
        continue;
      }
      const enter = {
        x: corner.x + (prev.x - corner.x) * (r / inLen),
        y: corner.y + (prev.y - corner.y) * (r / inLen),
      };
      const leave = {
        x: corner.x + (next.x - corner.x) * (r / outLen),
        y: corner.y + (next.y - corner.y) * (r / outLen),
      };
      d += ' L ' + coord(enter) + ' Q ' + coord(corner) + ' ' + coord(leave);
    }
    d += ' L ' + coord(simplified[simplified.length - 1]);
    return d;
  }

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

    const out = {};
    const parents = {};
    const indeg = {};
    nodeIds.forEach(function (id) {
      out[id] = [];
      parents[id] = [];
      indeg[id] = 0;
    });
    links.forEach(function (link) {
      out[link.from].push(link.to);
      parents[link.to].push(link.from);
      indeg[link.to] += 1;
    });

    // 最长路径分层（Kahn 拓扑；无环数据保证每个节点的前置都在左侧列）
    const rank = {};
    nodeIds.forEach(function (id) {
      rank[id] = 0;
    });
    const queue = nodeIds.filter(function (id) {
      return indeg[id] === 0;
    });
    const topoSeen = new Set();
    while (queue.length) {
      const cur = queue.shift();
      topoSeen.add(cur);
      out[cur].forEach(function (next) {
        rank[next] = Math.max(rank[next], rank[cur] + 1);
        indeg[next] -= 1;
        if (indeg[next] === 0) queue.push(next);
      });
    }
    nodeIds.forEach(function (id) {
      if (!topoSeen.has(id)) rank[id] = Math.max(rank[id], 0);
    });

    // 连通分量：不同分量的节点保持成组，避免互相穿插
    const compOf = {};
    const visited = new Set();
    let compIndex = 0;
    nodeIds.forEach(function (id) {
      if (visited.has(id)) return;
      const stack = [id];
      visited.add(id);
      while (stack.length) {
        const cur = stack.pop();
        compOf[cur] = compIndex;
        parents[cur].concat(out[cur]).forEach(function (next) {
          if (!visited.has(next)) {
            visited.add(next);
            stack.push(next);
          }
        });
      }
      compIndex += 1;
    });

    // 节点与虚拟通道点（跨列长边在中间列占一个通道位置，避免压过节点）
    const items = [];
    const realByNode = new Map();
    nodeIds.forEach(function (id) {
      const item = {
        key: 'n:' + id,
        nodeId: id,
        dummy: false,
        layer: rank[id],
        comp: compOf[id],
        seed: order.get(id),
        width: LAYOUT.nodeW,
        up: [],
        down: [],
        outSegs: [],
        inSegs: [],
      };
      items.push(item);
      realByNode.set(id, item);
    });

    const chains = links.map(function (link, edgeIndex) {
      const fromItem = realByNode.get(link.from);
      const toItem = realByNode.get(link.to);
      const mids = [];
      const cyclic = toItem.layer <= fromItem.layer;
      if (!cyclic) {
        for (let l = fromItem.layer + 1; l < toItem.layer; l += 1) {
          const dummy = {
            key: 'd:' + edgeIndex + ':' + l,
            nodeId: null,
            dummy: true,
            layer: l,
            comp: fromItem.comp,
            seed: order.get(link.from) + 0.5,
            width: 0,
            edgeIndex: edgeIndex,
            up: [],
            down: [],
          };
          items.push(dummy);
          mids.push(dummy);
        }
      }
      return {
        edgeIndex: edgeIndex,
        link: link,
        fromItem: fromItem,
        toItem: toItem,
        mids: mids,
        cyclic: cyclic,
        seq: [fromItem].concat(mids, [toItem]),
        segs: [],
      };
    });

    let layerCount = 0;
    items.forEach(function (item) {
      layerCount = Math.max(layerCount, item.layer + 1);
    });
    const layers = [];
    for (let l = 0; l < layerCount; l += 1) layers.push([]);
    items.forEach(function (item) {
      layers[item.layer].push(item);
    });

    const segments = [];
    chains.forEach(function (chain) {
      if (chain.cyclic) return;
      for (let i = 0; i < chain.seq.length - 1; i += 1) {
        const seg = {
          chain: chain,
          edgeIndex: chain.edgeIndex,
          upper: chain.seq[i],
          lower: chain.seq[i + 1],
          tailY: 0,
          headY: 0,
          laneX: null,
          laneOrder: 0,
          laneCount: 0,
        };
        chain.segs.push(seg);
        segments.push(seg);
        seg.upper.down.push(seg);
        seg.lower.up.push(seg);
        if (!seg.upper.dummy) seg.upper.outSegs.push(seg);
        if (!seg.lower.dummy) seg.lower.inSegs.push(seg);
      }
    });

    /* ---- 列内上下排序：重心法 + 相邻交换，减少交叉 ---- */
    layers.forEach(function (layer) {
      layer.sort(function (a, b) {
        return a.comp - b.comp || a.seed - b.seed || (a.key < b.key ? -1 : a.key > b.key ? 1 : 0);
      });
    });

    function boundaryCross(layerIdx) {
      if (layerIdx < 0 || layerIdx >= layers.length - 1) return 0;
      const upper = layers[layerIdx];
      const lower = layers[layerIdx + 1];
      const posU = new Map();
      const posL = new Map();
      upper.forEach(function (item, idx) { posU.set(item.key, idx); });
      lower.forEach(function (item, idx) { posL.set(item.key, idx); });
      const pairs = [];
      segments.forEach(function (seg) {
        if (seg.upper.layer === layerIdx) {
          pairs.push([posU.get(seg.upper.key), posL.get(seg.lower.key)]);
        }
      });
      let crossings = 0;
      for (let i = 0; i < pairs.length; i += 1) {
        for (let j = i + 1; j < pairs.length; j += 1) {
          if ((pairs[i][0] - pairs[j][0]) * (pairs[i][1] - pairs[j][1]) < 0) crossings += 1;
        }
      }
      return crossings;
    }

    function totalCross() {
      let sum = 0;
      for (let l = 0; l < layers.length - 1; l += 1) sum += boundaryCross(l);
      return sum;
    }

    function barySweep(l, useUp) {
      const layer = layers[l];
      if (!layer || !layer.length) return;
      const neighbor = layers[useUp ? l - 1 : l + 1];
      const neighborPos = new Map();
      if (neighbor) neighbor.forEach(function (item, idx) { neighborPos.set(item.key, idx); });
      const entries = layer.map(function (item, idx) {
        const conns = useUp ? item.up : item.down;
        let sum = 0;
        let count = 0;
        conns.forEach(function (seg) {
          const target = useUp ? seg.upper : seg.lower;
          if (neighborPos.has(target.key)) {
            sum += neighborPos.get(target.key);
            count += 1;
          }
        });
        return { item: item, idx: idx, comp: item.comp, bary: count ? sum / count : idx };
      });
      entries.sort(function (a, b) {
        return a.comp - b.comp || a.bary - b.bary || a.idx - b.idx;
      });
      layers[l] = entries.map(function (entry) { return entry.item; });
    }

    let bestTotal = totalCross();
    let bestOrders = layers.map(function (layer) { return layer.slice(); });
    for (let iter = 0; iter < 8; iter += 1) {
      for (let l = 1; l < layers.length; l += 1) barySweep(l, true);
      for (let l = layers.length - 2; l >= 0; l -= 1) barySweep(l, false);
      let improved = true;
      let guard = 0;
      while (improved && guard < 30) {
        improved = false;
        guard += 1;
        for (let l = 0; l < layers.length; l += 1) {
          const layer = layers[l];
          for (let i = 0; i + 1 < layer.length; i += 1) {
            if (layer[i].comp !== layer[i + 1].comp) continue;
            const before = boundaryCross(l - 1) + boundaryCross(l);
            const temp = layer[i];
            layer[i] = layer[i + 1];
            layer[i + 1] = temp;
            const after = boundaryCross(l - 1) + boundaryCross(l);
            if (after < before) {
              improved = true;
            } else {
              layer[i + 1] = layer[i];
              layer[i] = temp;
            }
          }
        }
      }
      const total = totalCross();
      if (total < bestTotal) {
        bestTotal = total;
        bestOrders = layers.map(function (layer) { return layer.slice(); });
      }
    }
    for (let l = 0; l < layers.length; l += 1) layers[l] = bestOrders[l];

    /* ---- 纵向坐标：保序最小间距松弛 ---- */
    function minDistance(a, b) {
      const halfA = a.dummy ? LAYOUT.dummyHalf : LAYOUT.nodeH / 2;
      const halfB = b.dummy ? LAYOUT.dummyHalf : LAYOUT.nodeH / 2;
      let gap;
      if (!a.dummy && !b.dummy) gap = LAYOUT.gapY;
      else if (a.dummy && b.dummy) gap = LAYOUT.dummyDummyGap;
      else gap = LAYOUT.dummyGap;
      if (a.comp !== b.comp) gap += 14;
      return halfA + halfB + gap;
    }

    const centerY = new Map();
    layers.forEach(function (layer) {
      if (!layer.length) return;
      const pack = [];
      let y = 0;
      layer.forEach(function (item, idx) {
        if (idx > 0) y += minDistance(layer[idx - 1], item);
        pack.push(y);
      });
      const mid = (pack[0] + pack[pack.length - 1]) / 2;
      layer.forEach(function (item, idx) { centerY.set(item.key, pack[idx] - mid); });
    });

    function projectLayer(layer, desired) {
      const n = layer.length;
      if (!n) return;
      const forward = new Array(n);
      const backward = new Array(n);
      for (let i = 0; i < n; i += 1) {
        const want = desired[i];
        forward[i] = i === 0 ? want : Math.max(want, forward[i - 1] + minDistance(layer[i - 1], layer[i]));
      }
      for (let i = n - 1; i >= 0; i -= 1) {
        const want = desired[i];
        backward[i] = i === n - 1 ? want : Math.min(want, backward[i + 1] - minDistance(layer[i], layer[i + 1]));
      }
      for (let i = 0; i < n; i += 1) {
        centerY.set(layer[i].key, (forward[i] + backward[i]) / 2);
      }
    }

    function relaxY(layerIdx, useUp) {
      const layer = layers[layerIdx];
      if (!layer || !layer.length) return;
      const desired = layer.map(function (item, idx) {
        const conns = useUp ? item.up : item.down;
        if (!conns.length) return centerY.get(item.key);
        let sum = 0;
        let count = 0;
        conns.forEach(function (seg) {
          const target = useUp ? seg.upper : seg.lower;
          const value = centerY.get(target.key);
          if (Number.isFinite(value)) {
            sum += value;
            count += 1;
          }
        });
        return count ? sum / count : centerY.get(item.key);
      });
      projectLayer(layer, desired);
    }

    for (let iter = 0; iter < 8; iter += 1) {
      for (let l = 1; l < layers.length; l += 1) relaxY(l, true);
      for (let l = layers.length - 2; l >= 0; l -= 1) relaxY(l, false);
    }
    for (let l = 1; l < layers.length; l += 1) relaxY(l, true);
    let minTop = Infinity;
    let maxBottom = -Infinity;
    items.forEach(function (item) {
      const cy = centerY.get(item.key);
      const half = item.dummy ? LAYOUT.dummyHalf : LAYOUT.nodeH / 2;
      minTop = Math.min(minTop, cy - half);
      maxBottom = Math.max(maxBottom, cy + half);
    });
    const contentHeight = Math.max(maxBottom - minTop, LAYOUT.nodeH);
    const worldH = Math.max(420, Math.round(contentHeight + LAYOUT.padTop + LAYOUT.padBottom));
    const offsetY = (worldH - contentHeight) / 2 - minTop;
    items.forEach(function (item) {
      item.y = centerY.get(item.key) + offsetY;
      item.cy = item.y;
    });

    /* ---- 端口分配：按目标上下顺序展开，分支不缠在一起 ---- */
    function portSpread(count, center) {
      if (count <= 1) return [center];
      const span = Math.min(LAYOUT.nodeH * 0.58, (count - 1) * 12);
      const result = [];
      for (let i = 0; i < count; i += 1) {
        result.push(center - span / 2 + span * (i / (count - 1)));
      }
      return result;
    }

    items.forEach(function (item) {
      if (item.dummy) return;
      item.outSegs.sort(function (a, b) {
        return a.lower.y - b.lower.y || a.lower.layer - b.lower.layer || a.edgeIndex - b.edgeIndex;
      });
      item.inSegs.sort(function (a, b) {
        return a.upper.y - b.upper.y || a.upper.layer - b.upper.layer || a.edgeIndex - b.edgeIndex;
      });
      const outPorts = portSpread(item.outSegs.length, item.y);
      item.outSegs.forEach(function (seg, idx) { seg.tailY = outPorts[idx]; });
      const inPorts = portSpread(item.inSegs.length, item.y);
      item.inSegs.forEach(function (seg, idx) { seg.headY = inPorts[idx]; });
    });
    segments.forEach(function (seg) {
      if (seg.upper.dummy) seg.tailY = seg.upper.y;
      if (seg.lower.dummy) seg.headY = seg.lower.y;
    });

    /* ---- 列间通道：同一列间距内分配不同纵向轨道，避免并线重叠 ---- */
    const gapLaneCount = new Array(Math.max(0, layers.length - 1)).fill(0);
    function lanePairCross(a, b) {
      const aMin = Math.min(a.tailY, a.headY);
      const aMax = Math.max(a.tailY, a.headY);
      const bMin = Math.min(b.tailY, b.headY);
      const bMax = Math.max(b.tailY, b.headY);
      let count = 0;
      if (b.tailY > aMin + 0.5 && b.tailY < aMax - 0.5) count += 1;
      if (a.headY > bMin + 0.5 && a.headY < bMax - 0.5) count += 1;
      return count;
    }

    for (let l = 0; l < layers.length - 1; l += 1) {
      const needLane = segments.filter(function (seg) {
        return seg.upper.layer === l && Math.abs(seg.headY - seg.tailY) > 0.5;
      });
      needLane.sort(function (a, b) {
        const aMin = Math.min(a.tailY, a.headY);
        const bMin = Math.min(b.tailY, b.headY);
        return aMin - bMin || Math.abs(b.headY - b.tailY) - Math.abs(a.headY - a.tailY) ||
          a.edgeIndex - b.edgeIndex;
      });
      const lanes = [];
      needLane.forEach(function (seg) {
        const minY = Math.min(seg.tailY, seg.headY);
        const maxY = Math.max(seg.tailY, seg.headY);
        let placed = -1;
        for (let i = 0; i < lanes.length; i += 1) {
          if (lanes[i].lastEnd + 12 <= minY) {
            placed = i;
            break;
          }
        }
        if (placed === -1) {
          lanes.push({ lastEnd: maxY, segs: [seg] });
          placed = lanes.length - 1;
        } else {
          lanes[placed].lastEnd = maxY;
          lanes[placed].segs.push(seg);
        }
        seg.laneOrder = placed;
      });
      function laneScore(laneList) {
        let sum = 0;
        for (let i = 0; i < laneList.length; i += 1) {
          for (let j = i + 1; j < laneList.length; j += 1) {
            laneList[i].segs.forEach(function (a) {
              laneList[j].segs.forEach(function (b) {
                sum += lanePairCross(a, b);
              });
            });
          }
        }
        return sum;
      }
      let score = laneScore(lanes);
      let improved = true;
      let passes = 0;
      while (improved && passes < 16) {
        improved = false;
        passes += 1;
        for (let i = 0; i + 1 < lanes.length; i += 1) {
          const swapped = lanes.slice();
          const temp = swapped[i];
          swapped[i] = swapped[i + 1];
          swapped[i + 1] = temp;
          const nextScore = laneScore(swapped);
          if (nextScore < score) {
            lanes[i] = swapped[i];
            lanes[i + 1] = swapped[i + 1];
            score = nextScore;
            improved = true;
          }
        }
      }
      lanes.forEach(function (lane, idx) {
        lane.segs.forEach(function (seg) {
          seg.laneOrder = idx;
          seg.laneCount = lanes.length;
        });
      });
      gapLaneCount[l] = lanes.length;
    }

    /* ---- 横向列位置、轨道位置与节点坐标 ---- */
    const layerX = [];
    let xCursor = LAYOUT.padX;
    for (let l = 0; l < layers.length; l += 1) {
      layerX.push(xCursor);
      if (l < layers.length - 1) {
        const laneCount = gapLaneCount[l] || 0;
        const needed = laneCount > 0 ? (laneCount - 1) * LAYOUT.laneSpacing + LAYOUT.lanePad * 2 : 0;
        xCursor += LAYOUT.nodeW + Math.max(LAYOUT.gapX, needed);
      }
    }
    segments.forEach(function (seg) {
      if (seg.laneOrder == null || seg.laneCount <= 0) return;
      const l = seg.upper.layer;
      const gapLeft = layerX[l] + LAYOUT.nodeW;
      const gapRight = layerX[l + 1];
      const count = seg.laneCount;
      const usable = Math.max(0, gapRight - gapLeft - LAYOUT.lanePad * 2);
      const spacing = count > 1 ? usable / (count - 1) : 0;
      seg.laneX = count > 1
        ? gapLeft + LAYOUT.lanePad + seg.laneOrder * spacing
        : (gapLeft + gapRight) / 2;
    });

    items.forEach(function (item) {
      if (item.dummy) {
        item.cx = layerX[item.layer] + LAYOUT.nodeW / 2;
      } else {
        item.cx = layerX[item.layer];
      }
    });

    const worldW = Math.max(640, Math.round(layerX[layers.length - 1] + LAYOUT.nodeW + LAYOUT.padX));

    /* ---- 生成节点（自动位置 + 手动位置覆盖与碰撞避让） ---- */
    const positions = {};
    items.forEach(function (item) {
      if (item.dummy) return;
      positions[item.nodeId] = { x: item.cx, y: item.cy - LAYOUT.nodeH / 2 };
    });

    const manual = cleanPositions(track.positions, nodeIds);
    const manualIds = Object.keys(manual);
    let worldWFinal = worldW;
    let worldHFinal = worldH;
    manualIds.forEach(function (id) {
      positions[id] = manual[id];
      worldWFinal = Math.max(worldWFinal, Math.ceil(manual[id].x + LAYOUT.nodeW + LAYOUT.padX));
      worldHFinal = Math.max(worldHFinal, Math.ceil(manual[id].y + LAYOUT.nodeH + LAYOUT.padBottom));
    });
    const placed = manualIds.map(function (id) { return positions[id]; });
    nodeIds.filter(function (id) { return !manual[id]; }).forEach(function (id) {
      const point = positions[id];
      while (placed.some(function (other) {
        return point.x < other.x + LAYOUT.nodeW && point.x + LAYOUT.nodeW > other.x &&
          point.y < other.y + LAYOUT.nodeH && point.y + LAYOUT.nodeH > other.y;
      })) {
        point.y += LAYOUT.nodeH + LAYOUT.gapY;
      }
      placed.push(point);
      worldHFinal = Math.max(worldHFinal, Math.ceil(point.y + LAYOUT.nodeH + LAYOUT.padBottom));
      worldWFinal = Math.max(worldWFinal, Math.ceil(point.x + LAYOUT.nodeW + LAYOUT.padX));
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
    nodes.forEach(function (node) { nodeById.set(node.id, node); });

    /* ---- 连线：自动布局用分层正交走线；有手动位置时走避障网格 ---- */
    const hasCyclic = chains.some(function (chain) { return chain.cyclic; });
    let edges = [];

    if (manualIds.length || hasCyclic) {
      edges = routeManualEdges(links, nodes, nodeById, worldWFinal, worldHFinal);
    } else {
      chains.forEach(function (chain) {
        const points = [];
        chain.segs.forEach(function (seg) {
          const tailAnchor = seg.upper.dummy
            ? { x: seg.upper.cx, y: seg.upper.cy }
            : { x: nodeById.get(seg.upper.nodeId).x + LAYOUT.nodeW, y: seg.tailY };
          const headAnchor = seg.lower.dummy
            ? { x: seg.lower.cx, y: seg.lower.cy }
            : { x: nodeById.get(seg.lower.nodeId).x, y: seg.headY };
          points.push(tailAnchor);
          if (seg.laneX != null) {
            points.push({ x: seg.laneX, y: seg.tailY });
            points.push({ x: seg.laneX, y: seg.headY });
          }
          points.push(headAnchor);
        });
        edges.push({
          fromTopic: chain.link.from,
          toTopic: chain.link.to,
          d: polylineFromPoints(points, LAYOUT.corner),
          waypoints: points,
        });
      });
    }

    return { nodes: nodes, edges: edges, worldW: worldWFinal, worldH: worldHFinal };
  }

  /* 手动位置（编辑器拖拽）时的正交避障路由：网格 A*，不穿节点 */
  function routeManualEdges(links, nodes, nodeById, worldW, worldH) {
    const margin = 6;
    const stub = 10;
    const boxes = nodes.map(function (node) {
      return {
        id: node.id,
        left: node.x - margin,
        right: node.x + node.w + margin,
        top: node.y - margin,
        bottom: node.y + node.h + margin,
      };
    });
    const outSeg = {};
    const inSeg = {};
    nodes.forEach(function (node) {
      outSeg[node.id] = [];
      inSeg[node.id] = [];
    });
    const edgeList = links.map(function (link, idx) {
      const fromNode = nodeById.get(link.from);
      const toNode = nodeById.get(link.to);
      const item = {
        edge: link,
        index: idx,
        fromNode: fromNode,
        toNode: toNode,
        tailY: 0,
        headY: 0,
      };
      outSeg[link.from].push(item);
      inSeg[link.to].push(item);
      return item;
    });
    function spread(count, center) {
      if (count <= 1) return [center];
      const span = Math.min(LAYOUT.nodeH * 0.58, (count - 1) * 12);
      const result = [];
      for (let i = 0; i < count; i += 1) result.push(center - span / 2 + span * (i / (count - 1)));
      return result;
    }
    nodes.forEach(function (node) {
      const outs = outSeg[node.id];
      outs.sort(function (a, b) {
        return (a.toNode.y + a.toNode.h / 2) - (b.toNode.y + b.toNode.h / 2) || a.index - b.index;
      });
      const outYs = spread(outs.length, node.y + node.h / 2);
      outs.forEach(function (item, idx) { item.tailY = outYs[idx]; });
      const ins = inSeg[node.id];
      ins.sort(function (a, b) {
        return (a.fromNode.y + a.fromNode.h / 2) - (b.fromNode.y + b.fromNode.h / 2) || a.index - b.index;
      });
      const inYs = spread(ins.length, node.y + node.h / 2);
      ins.forEach(function (item, idx) { item.headY = inYs[idx]; });
    });
    edgeList.forEach(function (item) {
      item.tailX = item.fromNode.x + item.fromNode.w;
      item.headX = item.toNode.x;
      item.start = { x: item.tailX + stub, y: item.tailY };
      item.end = { x: item.headX - stub, y: item.headY };
    });

    const xsRaw = [0, worldW];
    const ysRaw = [0, worldH];
    boxes.forEach(function (box) {
      xsRaw.push(box.left, box.right);
      ysRaw.push(box.top, box.bottom);
    });
    edgeList.forEach(function (item) {
      xsRaw.push(item.tailX, item.headX, item.start.x, item.end.x);
      ysRaw.push(item.tailY, item.headY, item.start.y, item.end.y);
    });
    function uniqueSorted(values) {
      const sorted = values.slice().sort(function (a, b) { return a - b; });
      const result = [];
      sorted.forEach(function (value) {
        if (!result.length || value - result[result.length - 1] > 0.001) result.push(value);
      });
      return result;
    }
    const gridX = uniqueSorted(xsRaw);
    const gridY = uniqueSorted(ysRaw);
    const cols = gridX.length;
    const rows = gridY.length;
    function nearestIndex(arr, value) {
      let best = 0;
      let bestDiff = Infinity;
      for (let i = 0; i < arr.length; i += 1) {
        const diff = Math.abs(arr[i] - value);
        if (diff < bestDiff) {
          bestDiff = diff;
          best = i;
        }
      }
      return best;
    }
    function segmentHitsBox(x1, y1, x2, y2) {
      for (let bi = 0; bi < boxes.length; bi += 1) {
        const box = boxes[bi];
        if (y1 > box.top + 0.01 && y1 < box.bottom - 0.01 &&
            Math.max(x1, x2) > box.left + 0.01 && Math.min(x1, x2) < box.right - 0.01) return true;
        if (x1 > box.left + 0.01 && x1 < box.right - 0.01 &&
            Math.max(y1, y2) > box.top + 0.01 && Math.min(y1, y2) < box.bottom - 0.01) return true;
      }
      return false;
    }
    const blockedH = [];
    const blockedV = [];
    for (let yi = 0; yi < rows; yi += 1) {
      blockedH[yi] = new Array(Math.max(0, cols - 1)).fill(false);
      blockedV[yi] = new Array(cols).fill(false);
    }
    for (let yi = 0; yi < rows; yi += 1) {
      for (let xi = 0; xi < cols - 1; xi += 1) {
        blockedH[yi][xi] = segmentHitsBox(gridX[xi], gridY[yi], gridX[xi + 1], gridY[yi]);
      }
    }
    for (let yi = 0; yi < rows - 1; yi += 1) {
      for (let xi = 0; xi < cols; xi += 1) {
        blockedV[yi][xi] = segmentHitsBox(gridX[xi], gridY[yi], gridX[xi], gridY[yi + 1]);
      }
    }
    const usedH = [];
    const usedV = [];
    for (let yi = 0; yi < rows; yi += 1) {
      usedH[yi] = new Array(Math.max(0, cols - 1)).fill(0);
      usedV[yi] = new Array(cols).fill(0);
    }
    const stateCount = rows * cols * 3;
    const dist = new Float64Array(stateCount);
    const prev = new Int32Array(stateCount);
    function heapPush(heap, state, score) {
      const states = heap.states;
      const scores = heap.scores;
      let i = states.length;
      states.push(state);
      scores.push(score);
      while (i > 0) {
        const p = (i - 1) >> 1;
        if (scores[p] <= score) break;
        states[i] = states[p];
        scores[i] = scores[p];
        i = p;
      }
      states[i] = state;
      scores[i] = score;
    }
    function heapPop(heap) {
      const states = heap.states;
      const scores = heap.scores;
      const topState = states[0];
      const topScore = scores[0];
      const lastState = states.pop();
      const lastScore = scores.pop();
      if (states.length) {
        let i = 0;
        const n = states.length;
        while (true) {
          let child = i * 2 + 1;
          if (child >= n) break;
          if (child + 1 < n && scores[child + 1] < scores[child]) child += 1;
          if (scores[child] >= lastScore) break;
          states[i] = states[child];
          scores[i] = scores[child];
          i = child;
        }
        states[i] = lastState;
        scores[i] = lastScore;
      }
      return { state: topState, score: topScore };
    }
    const dirs = [[-1, 0], [1, 0], [0, -1], [0, 1]];
    function findPath(item) {
      dist.fill(Infinity);
      prev.fill(-1);
      const sXi = nearestIndex(gridX, item.start.x);
      const sYi = nearestIndex(gridY, item.start.y);
      const eXi = nearestIndex(gridX, item.end.x);
      const eYi = nearestIndex(gridY, item.end.y);
      const heap = { states: [], scores: [] };
      const startState = (sYi * cols + sXi) * 3 + 2;
      dist[startState] = 0;
      function heuristic(xi, yi) {
        return Math.abs(gridX[xi] - gridX[eXi]) + Math.abs(gridY[yi] - gridY[eYi]);
      }
      heapPush(heap, startState, heuristic(sXi, sYi));
      let bestState = -1;
      while (heap.states.length) {
        const popped = heapPop(heap);
        const state = popped.state;
        const cell = Math.floor(state / 3);
        const dir = state % 3;
        const xi = cell % cols;
        const yi = Math.floor(cell / cols);
        const g = dist[state];
        if (popped.score > g + heuristic(xi, yi) + 0.01) continue;
        if (xi === eXi && yi === eYi) {
          bestState = state;
          break;
        }
        for (let di = 0; di < dirs.length; di += 1) {
          const nxi = xi + dirs[di][0];
          const nyi = yi + dirs[di][1];
          if (nxi < 0 || nyi < 0 || nxi >= cols || nyi >= rows) continue;
          let nextDir;
          if (dirs[di][0] !== 0) {
            nextDir = 0;
            if (blockedH[yi][Math.min(xi, nxi)]) continue;
          } else {
            nextDir = 1;
            if (blockedV[Math.min(yi, nyi)][xi]) continue;
          }
          const stepDist = Math.abs(gridX[nxi] - gridX[xi]) + Math.abs(gridY[nyi] - gridY[yi]);
          const bend = dir !== 2 && dir !== nextDir ? 26 : 0;
          let reuse = 0;
          if (nextDir === 0) reuse = usedH[yi][Math.min(xi, nxi)] * 24;
          else reuse = usedV[Math.min(yi, nyi)][xi] * 24;
          const nextState = (nyi * cols + nxi) * 3 + nextDir;
          const ng = g + stepDist + bend + reuse;
          if (ng + 0.001 < dist[nextState]) {
            dist[nextState] = ng;
            prev[nextState] = state;
            heapPush(heap, nextState, ng + heuristic(nxi, nyi));
          }
        }
      }
      if (bestState < 0) return null;
      const cells = [];
      let cursor = bestState;
      while (cursor !== -1) {
        const cell = Math.floor(cursor / 3);
        cells.push({
          xi: cell % cols,
          yi: Math.floor(cell / cols),
          x: gridX[cell % cols],
          y: gridY[Math.floor(cell / cols)],
        });
        cursor = prev[cursor];
      }
      cells.reverse();
      for (let i = 1; i < cells.length; i += 1) {
        const a = cells[i - 1];
        const b = cells[i];
        if (a.yi === b.yi) usedH[a.yi][Math.min(a.xi, b.xi)] += 1;
        else usedV[Math.min(a.yi, b.yi)][a.xi] += 1;
      }
      return cells;
    }

    const edges = [];
    edgeList.forEach(function (item) {
      const cells = findPath(item);
      const points = [{ x: item.tailX, y: item.tailY }, item.start];
      if (cells && cells.length) {
        cells.forEach(function (cell) { points.push({ x: cell.x, y: cell.y }); });
      }
      points.push(item.end, { x: item.headX, y: item.headY });
      edges.push({
        fromTopic: item.edge.from,
        toTopic: item.edge.to,
        d: polylineFromPoints(points, LAYOUT.corner),
        waypoints: points,
      });
    });
    return edges;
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
    hoverTopic: null,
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
          '" data-to-topic="' + esc(edge.toTopic) + '" d="' + edge.d + '"></path>' +
          '<path class="route-edge-halo" d="' + edge.d + '"></path>'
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
    const focusTopic = state.hoverTopic || state.activeTopic;
    const near = new Set();
    if (focusTopic) {
      near.add(focusTopic);
      layout.edges.forEach(function (edge) {
        if (edge.fromTopic === focusTopic) near.add(edge.toTopic);
        if (edge.toTopic === focusTopic) near.add(edge.fromTopic);
      });
    }

    Array.prototype.forEach.call(els.nodesLayer.querySelectorAll('.route-node'), function (node) {
      const id = node.dataset.topic;
      const active = id === state.activeTopic;
      const hover = id === state.hoverTopic;
      const isNear = !!focusTopic && near.has(id) && id !== focusTopic;
      const dim = focusTopic ? !near.has(id) : !matches.main.has(id);
      node.classList.toggle('is-dim', dim);
      node.classList.toggle('is-active', active);
      node.classList.toggle('is-hover', hover);
      node.classList.toggle('is-near', isNear);
      node.setAttribute('aria-pressed', active ? 'true' : 'false');
    });

    Array.prototype.forEach.call(els.edgeGroup.querySelectorAll('.route-edge'), function (edge) {
      const fromTopic = edge.dataset.fromTopic;
      const toTopic = edge.dataset.toTopic;
      const active =
        !!focusTopic && (fromTopic === focusTopic || toTopic === focusTopic);
      const dim = focusTopic
        ? !active
        : !matches.main.has(fromTopic) && !matches.main.has(toTopic);
      edge.classList.toggle('is-dim', dim && !active);
      edge.classList.toggle('is-active', active);
      edge.style.markerEnd = active ? 'url(#routeArrowActive)' : 'url(#routeArrow)';
    });

    Array.prototype.forEach.call(
      els.timeline.querySelectorAll('.tl-card, .tl-ref'),
      function (card) {
        const id = card.dataset.topic;
        const active = id === state.activeTopic;
        const isNear = !!focusTopic && near.has(id) && id !== focusTopic;
        const dim = focusTopic ? !near.has(id) : !matches.main.has(id);
        card.classList.toggle('is-dim', dim);
        card.classList.toggle('is-active', active);
        card.classList.toggle('is-near', isNear);
        if (card.classList.contains('tl-card')) {
          card.setAttribute('aria-pressed', active ? 'true' : 'false');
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
    state.hoverTopic = null;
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
    state.hoverTopic = null;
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
    state.hoverTopic = null;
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

    function setHoverTopic(topicId) {
      if (state.hoverTopic === topicId) return;
      state.hoverTopic = topicId;
      if (state.layout) applyStates();
    }

    els.nodesLayer.addEventListener('pointerover', function (event) {
      if (event.pointerType === 'touch') return;
      const node = event.target.closest('.route-node');
      if (!node) return;
      setHoverTopic(node.dataset.topic);
    });

    els.nodesLayer.addEventListener('pointerout', function (event) {
      if (event.pointerType === 'touch') return;
      const node = event.target.closest('.route-node');
      if (!node) return;
      if (event.relatedTarget && node.contains(event.relatedTarget)) return;
      if (state.hoverTopic === node.dataset.topic) setHoverTopic(null);
    });

    els.nodesLayer.addEventListener('focusin', function (event) {
      const node = event.target.closest('.route-node');
      if (!node) return;
      setHoverTopic(node.dataset.topic);
    });

    els.nodesLayer.addEventListener('focusout', function (event) {
      const node = event.target.closest('.route-node');
      if (!node) return;
      const next = event.relatedTarget;
      if (next && next.closest && next.closest('.route-node')) return;
      if (state.hoverTopic === node.dataset.topic) setHoverTopic(null);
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
