/* 岗位学习路线：树 / 分支结构编辑器（节点 + 前置/分支链接 + 岗位权重草稿） */
(function () {
  'use strict';

  const EXPORT_FORMAT = 'embedded-learning-guide/routes@2';
  const EXPORT_FORMAT_V1 = 'embedded-learning-guide/routes@1';

  const data = window.ROADMAP_DATA || {};
  const app = window.RouteApp || null;

  const topicById = new Map();
  (data.topics || []).forEach(function (topic) {
    if (topic && topic.id) topicById.set(topic.id, topic);
  });
  const topicList = (data.topics || []).filter(function (topic) {
    return topic && topic.id;
  });
  const clusterById = new Map();
  (data.clusters || []).forEach(function (cluster) {
    if (cluster && cluster.id) clusterById.set(cluster.id, cluster);
  });
  const bandById = new Map();
  (data.bands || []).forEach(function (band) {
    if (band && band.id) bandById.set(band.id, band);
  });
  const weightLabels = data.weightLabels || { '1': '了解', '2': '常用', '3': '核心' };
  const priorityLabels = data.priorityLabels || { required: '必学', recommended: '推荐', optional: '选学' };

  const globalNeighbors = new Map();
  function addAdj(map, a, b) {
    if (!map.has(a)) map.set(a, []);
    const list = map.get(a);
    if (list.indexOf(b) === -1) list.push(b);
  }
  (data.edges || []).forEach(function (edge) {
    if (!edge || !edge.from || !edge.to) return;
    addAdj(globalNeighbors, edge.from, edge.to);
    addAdj(globalNeighbors, edge.to, edge.from);
  });

  function esc(value) {
    return String(value == null ? '' : value)
      .replace(/&/g, '&amp;')
      .replace(/</g, '&lt;')
      .replace(/>/g, '&gt;')
      .replace(/"/g, '&quot;')
      .replace(/'/g, '&#39;');
  }

  function validWeight(w) {
    return w === 1 || w === 2 || w === 3;
  }

  function weightLabel(w) {
    return weightLabels[String(Number(w))] || '';
  }

  function clusterLabel(clusterId) {
    const cluster = clusterById.get(clusterId);
    return (cluster && cluster.label) || clusterId || '';
  }

  function topicColor(topic) {
    const cluster = topic && clusterById.get(topic.cluster);
    const band = cluster && bandById.get(cluster.band);
    return {
      color: (band && band.color) || '#6a766f',
      rgb: (band && band.rgb) || '106, 118, 111',
    };
  }

  function cloneTree(tree) {
    return {
      nodes: Array.isArray(tree && tree.nodes) ? tree.nodes.slice() : [],
      links: (tree && Array.isArray(tree.links) ? tree.links : []).map(function (link) {
        return { from: link.from, to: link.to };
      }),
    };
  }

  function cleanWeights(source) {
    const out = {};
    if (!source || typeof source !== 'object') return out;
    Object.keys(source).forEach(function (tid) {
      const w = source[tid];
      if (topicById.has(tid) && validWeight(w)) out[tid] = w;
    });
    return out;
  }

  function cleanTreeForSave(nodes, links) {
    const nodeSet = new Set();
    const cleanNodes = [];
    (nodes || []).forEach(function (tid) {
      if (typeof tid === 'string' && topicById.has(tid) && !nodeSet.has(tid)) {
        nodeSet.add(tid);
        cleanNodes.push(tid);
      }
    });
    const cleanLinks = [];
    const seen = new Set();
    (links || []).forEach(function (link) {
      if (!link || typeof link !== 'object') return;
      if (!nodeSet.has(link.from) || !nodeSet.has(link.to) || link.from === link.to) return;
      const key = link.from + '->' + link.to;
      if (seen.has(key)) return;
      seen.add(key);
      cleanLinks.push({ from: link.from, to: link.to });
    });
    return { nodes: cleanNodes, links: cleanLinks };
  }

  function isAcyclic(nodes, links) {
    const indeg = {};
    const out = {};
    (nodes || []).forEach(function (id) {
      if (!Object.prototype.hasOwnProperty.call(indeg, id)) {
        indeg[id] = 0;
        out[id] = [];
      }
    });
    (links || []).forEach(function (link) {
      if (!out[link.from] || indeg[link.to] === undefined) return;
      out[link.from].push(link.to);
      indeg[link.to] += 1;
    });
    const queue = Object.keys(indeg).filter(function (id) {
      return indeg[id] === 0;
    });
    let visited = 0;
    while (queue.length) {
      const cur = queue.shift();
      visited += 1;
      (out[cur] || []).forEach(function (nxt) {
        indeg[nxt] -= 1;
        if (indeg[nxt] === 0) queue.push(nxt);
      });
    }
    return visited === Object.keys(indeg).length;
  }

  function pathExists(links, from, to) {
    if (from === to) return true;
    const out = new Map();
    (links || []).forEach(function (link) {
      if (!out.has(link.from)) out.set(link.from, []);
      out.get(link.from).push(link.to);
    });
    const seen = new Set();
    const queue = [from];
    while (queue.length) {
      const cur = queue.shift();
      if (cur === to) return true;
      if (seen.has(cur)) continue;
      seen.add(cur);
      (out.get(cur) || []).forEach(function (nxt) {
        if (!seen.has(nxt)) queue.push(nxt);
      });
    }
    return false;
  }

  /* 旧 v1 stages → 树：与 route.js / 迁移脚本保持一致，用于旧草稿与旧导出兼容 */
  function treeFromStages(stages) {
    const nodes = [];
    const stageOf = {};
    const indexOf = {};
    (stages || []).forEach(function (stage, si) {
      (stage && Array.isArray(stage.topics) ? stage.topics : []).forEach(function (tid) {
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

  function normalizeLinksForCompare(nodes, links) {
    const order = new Map();
    (nodes || []).forEach(function (tid, index) {
      order.set(tid, index);
    });
    return (links || [])
      .map(function (link) {
        return { from: link.from, to: link.to };
      })
      .sort(function (a, b) {
        const ai = order.has(a.from) ? order.get(a.from) : 1e9;
        const bi = order.has(b.from) ? order.get(b.from) : 1e9;
        if (ai !== bi) return ai - bi;
        const aj = order.has(a.to) ? order.get(a.to) : 1e9;
        const bj = order.has(b.to) ? order.get(b.to) : 1e9;
        return aj - bj;
      });
  }

  function normalizeTreeForCompare(nodes, links) {
    return {
      nodes: (nodes || []).slice(),
      links: normalizeLinksForCompare(nodes, links),
    };
  }

  function sortedWeights(weights) {
    const out = {};
    Object.keys(weights || {})
      .sort()
      .forEach(function (key) {
        out[key] = weights[key];
      });
    return out;
  }

  function treeSameAsPublished(nodes, links, weights, published) {
    const a = normalizeTreeForCompare(nodes, links);
    const b = normalizeTreeForCompare(
      (published && published.nodes) || [],
      (published && published.links) || []
    );
    if (JSON.stringify(a) !== JSON.stringify(b)) return false;
    const cleanA = sortedWeights(cleanWeights(weights));
    const cleanB = sortedWeights(cleanWeights(published && published.weights));
    return JSON.stringify(cleanA) === JSON.stringify(cleanB);
  }

  /* ---------- 模块状态 ---------- */

  let containerEl = null;
  let shell = null;
  let mounted = false;
  let docKeydownHandler = null;
  let flashTimer = null;

  const state = {
    id: '',
    label: '',
    group: '',
    isStarter: false,
    nodes: [],
    links: [],
    weights: {},
    positions: {},
    customTopics: [],
    selectedTopic: '',
    linkSource: '',
    published: { nodes: [], links: [], weights: {} },
    isDraft: false,
    newPickerOpen: false,
    newQuery: '',
    relPicker: null, // { topicId, mode: 'child' | 'parent' }
    newParentByTopic: {},
    flash: null,
    modal: null,
  };

  const refs = {};

  function bindRefs() {
    refs.title = shell.querySelector('[data-role="editor-title"]');
    refs.trackSelect = shell.querySelector('[data-role="track-select"]');
    refs.status = shell.querySelector('[data-role="status"]');
    refs.resetBtn = shell.querySelector('[data-action="reset"]');
    refs.board = shell.querySelector('[data-role="board"]');
    refs.modal = shell.querySelector('[data-role="modal"]');
    refs.modalTitle = shell.querySelector('[data-role="modal-title"]');
    refs.modalNote = shell.querySelector('[data-role="modal-note"]');
    refs.modalText = shell.querySelector('[data-role="modal-text"]');
    refs.modalFoot = shell.querySelector('[data-role="modal-foot"]');
  }

  /* ---------- 数据载入与草稿同步 ---------- */

  function loadTrack(id, useDraft) {
    if (!app || !app.getEditorData) return;
    const info = app.getEditorData(id, useDraft);
    if (!info) return;
    closeModal();
    const tree = cloneTree(info);
    state.id = info.id;
    state.label = info.label;
    state.group = info.group || '';
    state.isStarter = !!info.isStarter;
    state.nodes = tree.nodes;
    state.links = tree.links;
    state.customTopics = (info.customTopics || []).map(function (topic) {
      topicById.set(topic.id, { id: topic.id, label: topic.label, cluster: 'custom', docs: [], isCustom: true });
      return { id: topic.id, label: topic.label };
    });
    state.weights = cleanWeights(info.weights);
    state.positions = Object.assign({}, info.positions || {});
    state.selectedTopic = '';
    state.linkSource = '';
    const pub = info.published || {};
    const pubTree = cloneTree(pub);
    state.published = {
      nodes: pubTree.nodes,
      links: pubTree.links,
      weights: cleanWeights(pub.weights),
    };
    state.isDraft = !!info.isDraft;
    state.newPickerOpen = false;
    state.newQuery = '';
    state.relPicker = null;
    state.newParentByTopic = {};
    state.nodes.forEach(function (tid) {
      if (!validWeight(state.weights[tid])) state.weights[tid] = 2;
    });
    if (refs.trackSelect) refs.trackSelect.value = state.id;
    renderBoard();
  }

  function syncDraft() {
    if (!state.id || !app) return false;
    state.nodes.forEach(function (tid) {
      if (!validWeight(state.weights[tid])) state.weights[tid] = 2;
    });
    const tree = cleanTreeForSave(state.nodes, state.links);
    if (!tree.nodes.length) {
      flashStatus('路线至少需要保留一个节点；如要放弃改动可「恢复为已发布」。', true);
      return false;
    }
    if (!isAcyclic(tree.nodes, tree.links)) {
      flashStatus('路线链接存在有向环，改动未保存。', true);
      return false;
    }
    const weights = sortedWeights(cleanWeights(state.weights));
    if (!Object.keys(state.positions).length && treeSameAsPublished(tree.nodes, tree.links, weights, state.published)) {
      if (app.hasDraft(state.id)) app.clearDraft(state.id);
      state.isDraft = false;
    } else {
      const saved = app.saveDraft(state.id, {
        nodes: tree.nodes,
        links: tree.links,
        weights: weights,
        positions: state.positions,
        customTopics: state.customTopics.filter(function (topic) { return tree.nodes.indexOf(topic.id) !== -1; }),
      });
      if (!saved) {
        flashStatus('草稿保存失败，请检查路线结构或浏览器存储权限。', true);
        return false;
      }
      state.isDraft = true;
    }
    updateControls();
    return true;
  }

  function flashStatus(text, isError) {
    state.flash = { text: text, isError: !!isError };
    updateStatus();
    if (flashTimer) clearTimeout(flashTimer);
    flashTimer = setTimeout(function () {
      flashTimer = null;
      state.flash = null;
      updateStatus();
    }, 5200);
  }

  function updateStatus() {
    if (!refs.status) return;
    refs.status.classList.remove('is-dirty', 'is-error');
    if (state.flash) {
      refs.status.textContent = state.flash.text;
      refs.status.classList.add(state.flash.isError ? 'is-error' : 'is-dirty');
      return;
    }
    if (state.isDraft) {
      refs.status.textContent = '正在使用本机草稿，可能遮住更新后的默认路线；可先导出备份，再恢复默认。';
      refs.status.classList.add('is-dirty');
    } else {
      refs.status.textContent = '当前排布与已发布版本一致';
    }
  }

  function updateControls() {
    if (refs.title) {
      refs.title.textContent = '编辑「' + state.label + '」学习路线';
    }
    if (refs.resetBtn) refs.resetBtn.disabled = !state.isDraft;
    updateStatus();
  }

  /* ---------- 树编辑操作 ---------- */

  function hasNode(tid) {
    return state.nodes.indexOf(tid) !== -1;
  }

  function parentsOf(tid) {
    const list = [];
    state.links.forEach(function (link) {
      if (link.to === tid && list.indexOf(link.from) === -1) list.push(link.from);
    });
    return list;
  }

  function childrenOf(tid) {
    const list = [];
    state.links.forEach(function (link) {
      if (link.from === tid && list.indexOf(link.to) === -1) list.push(link.to);
    });
    return list;
  }

  function linkExists(from, to) {
    return state.links.some(function (link) {
      return link.from === from && link.to === to;
    });
  }

  function addLink(from, to) {
    if (!hasNode(from) || !hasNode(to)) {
      return { ok: false, message: '添加失败：节点不在当前路线中。' };
    }
    if (from === to) {
      return { ok: false, message: '不能把节点连接到自己。' };
    }
    if (linkExists(from, to)) {
      return { ok: false, message: '这条前置关系已经存在。' };
    }
    if (pathExists(state.links, to, from)) {
      return {
        ok: false,
        message: '不能添加这条关系：会形成有向环（' + topicLabel(to) + ' 已经能沿箭头走到 ' + topicLabel(from) + '）。',
      };
    }
    state.links.push({ from: from, to: to });
    return { ok: true };
  }

  function removeLink(from, to) {
    state.links = state.links.filter(function (link) {
      return !(link.from === from && link.to === to);
    });
  }

  function topicLabel(tid) {
    const topic = topicById.get(tid);
    return (topic && topic.label) || tid;
  }

  function setRoot(tid) {
    if (!hasNode(tid)) return;
    state.links = state.links.filter(function (link) {
      return link.to !== tid;
    });
  }

  function removeTopic(tid) {
    if (!hasNode(tid)) return;
    if (state.nodes.length <= 1) {
      flashStatus('路线至少需要保留一个节点。', true);
      return;
    }
    state.nodes = state.nodes.filter(function (id) {
      return id !== tid;
    });
    state.links = state.links.filter(function (link) {
      return link.from !== tid && link.to !== tid;
    });
    if (state.relPicker && state.relPicker.topicId === tid) state.relPicker = null;
  }

  function moveTopic(tid, delta) {
    const index = state.nodes.indexOf(tid);
    if (index === -1) return false;
    const target = index + delta;
    if (target < 0 || target >= state.nodes.length) return false;
    const item = state.nodes.splice(index, 1)[0];
    state.nodes.splice(target, 0, item);
    return true;
  }

  function addNewTopic(tid, parentId, asRoot) {
    if (!topicById.has(tid)) return false;
    if (hasNode(tid)) {
      flashStatus('该技术点已经在当前路线中。', true);
      return false;
    }
    state.nodes.push(tid);
    if (!validWeight(state.weights[tid])) state.weights[tid] = 2;
    if (!asRoot) {
      if (!parentId || !hasNode(parentId)) {
        state.nodes.pop();
        flashStatus('请先选择要挂载的父节点。', true);
        return false;
      }
      const result = addLink(parentId, tid);
      if (!result.ok) {
        state.nodes.pop();
        flashStatus(result.message, true);
        return false;
      }
    }
    return true;
  }

  /* ---------- 渲染 ---------- */

  function buildTrackOptions() {
    const tracks = app.getTracks ? app.getTracks() : [];
    const groups = app.groups || [];
    const starter = tracks.find(function (track) {
      return track.isStarter;
    });
    let html = '';
    if (starter) {
      html +=
        '<optgroup label="入门路线"><option value="' +
        esc(starter.id) +
        '">' +
        esc(starter.label) +
        '</option></optgroup>';
    }
    const grouped = new Map();
    groups.forEach(function (group) {
      grouped.set(group.id, []);
    });
    const others = [];
    tracks
      .filter(function (track) {
        return !track.isStarter;
      })
      .forEach(function (track) {
        if (track.group && grouped.has(track.group)) grouped.get(track.group).push(track);
        else others.push(track);
      });
    groups.forEach(function (group) {
      const list = grouped.get(group.id) || [];
      if (!list.length) return;
      html +=
        '<optgroup label="' +
        esc(group.label) +
        '">' +
        list
          .map(function (track) {
            return '<option value="' + esc(track.id) + '">' + esc(track.label) + '</option>';
          })
          .join('') +
        '</optgroup>';
    });
    if (others.length) {
      html +=
        '<optgroup label="其他岗位">' +
        others
          .map(function (track) {
            return '<option value="' + esc(track.id) + '">' + esc(track.label) + '</option>';
          })
          .join('') +
        '</optgroup>';
    }
    return html;
  }

  function shellTemplate() {
    return (
      '<div class="editor-top">' +
        '<div>' +
          '<p class="editor-kicker">Route Editor · 自定义树形路线</p>' +
          '<h1 data-role="editor-title">编辑学习路线</h1>' +
          '<p class="editor-desc">' +
          '直接拖动地图节点调整位置；点击节点修改权重和关系，或从选中节点连向另一个节点。改动自动保存为本机草稿，导出后可合并进数据源。' +
          '</p>' +
        '</div>' +
        '<div class="editor-actions">' +
          '<button type="button" class="editor-btn editor-btn--accent" data-action="preview">← 返回路线预览</button>' +
          '<button type="button" class="editor-btn" data-action="reset">恢复为已发布</button>' +
          '<button type="button" class="editor-btn" data-action="export">导出 JSON</button>' +
          '<button type="button" class="editor-btn" data-action="import">导入 JSON</button>' +
          '<button type="button" class="editor-btn" data-action="add-topic">＋ 添加技术点</button>' +
        '</div>' +
      '</div>' +
      '<div class="editor-controls">' +
        '<label class="editor-track-pick">编辑对象' +
          '<select class="editor-select" data-role="track-select" aria-label="选择要编辑的路线">' +
          buildTrackOptions() +
          '</select>' +
        '</label>' +
        '<span class="editor-status" data-role="status" aria-live="polite"></span>' +
        '<span class="editor-controls-spacer"></span>' +
      '</div>' +
      '<div class="editor-board" data-role="board"></div>' +
      '<div class="editor-modal" data-role="modal" hidden>' +
        '<div class="editor-modal-card" role="dialog" aria-modal="true" aria-labelledby="editorModalTitle">' +
          '<div class="editor-modal-head">' +
            '<h2 id="editorModalTitle" data-role="modal-title"></h2>' +
            '<button type="button" class="editor-icon-btn" data-action="modal-close" aria-label="关闭弹窗">×</button>' +
          '</div>' +
          '<p class="editor-modal-note" data-role="modal-note"></p>' +
          '<textarea class="editor-modal-text" data-role="modal-text" spellcheck="false" aria-label="路线 JSON"></textarea>' +
          '<div class="editor-modal-foot" data-role="modal-foot"></div>' +
        '</div>' +
      '</div>'
    );
  }

  function pickerMatches(query, excludeSet) {
    const tokens = String(query || '')
      .trim()
      .toLowerCase()
      .split(/\s+/)
      .filter(Boolean);
    return topicList.filter(function (topic) {
      if (excludeSet && excludeSet.has(topic.id)) return false;
      if (!tokens.length) return true;
      const hay = [
        topic.label,
        clusterLabel(topic.cluster),
        topic.desc,
        topic.search,
        topic.id,
        priorityLabels[topic.priority] || '',
      ]
        .join(' ')
        .toLowerCase();
      return tokens.every(function (token) {
        return hay.indexOf(token) !== -1;
      });
    });
  }

  function topicMetaText(topic) {
    const parts = [];
    const cluster = clusterLabel(topic.cluster);
    if (cluster) parts.push(cluster);
    const priority = priorityLabels[topic.priority];
    if (priority) parts.push(priority);
    const docs = Array.isArray(topic.docs) ? topic.docs.length : 0;
    if (docs) parts.push(docs + ' 篇教程');
    return parts.join(' · ');
  }

  function newTopicPickerHtml() {
    const inRoute = new Set(state.nodes);
    const list = pickerMatches(state.newQuery, inRoute);
    const parentSelectOptions = state.nodes
      .map(function (tid) {
        const label = topicLabel(tid);
        return '<option value="' + esc(tid) + '">' + esc(label) + '</option>';
      })
      .join('');
    let listHtml = '';
    if (!list.length) {
      listHtml =
        '<p class="ed-picker-empty">' +
        (state.nodes.length >= topicList.length
          ? '全部技术点都已在当前路线中。'
          : '没有匹配的未入路线技术点，换个关键词试试。') +
        '</p>';
    } else {
      listHtml = list
        .map(function (topic) {
          const selected = state.newParentByTopic[topic.id];
          const options = state.nodes
            .map(function (tid) {
              const active = selected ? selected === tid : tid === state.nodes[state.nodes.length - 1];
              return (
                '<option value="' + esc(tid) + '"' + (active ? ' selected' : '') + '>' +
                esc(topicLabel(tid)) +
                '</option>'
              );
            })
            .join('');
          return (
            '<div class="ed-picker-item ed-new-item" data-topic="' + esc(topic.id) + '">' +
              '<span class="ed-picker-main">' +
                '<span class="ed-picker-title">' + esc(topic.label) + '</span>' +
                '<span class="ed-picker-meta">' + esc(topicMetaText(topic)) + '</span>' +
              '</span>' +
              '<span class="ed-new-actions">' +
                '<button type="button" class="ed-btn-small" data-action="new-root" data-topic="' +
                esc(topic.id) + '" title="作为新的起点（根节点）加入路线">设为起点</button>' +
                (state.nodes.length
                  ? '<select class="ed-select ed-new-parent" data-role="new-parent-select" data-topic="' +
                    esc(topic.id) + '" aria-label="选择父节点">' + options + '</select>' +
                    '<button type="button" class="ed-btn-small" data-action="new-child" data-topic="' +
                    esc(topic.id) + '" title="挂到所选节点下面作为子节点">作为子节点</button>'
                  : '') +
              '</span>' +
            '</div>'
          );
        })
        .join('');
    }
    return (
      '<section class="ed-picker ed-picker--new" aria-label="添加技术点到路线">' +
        '<div class="ed-picker-head">' +
          '<strong class="ed-picker-caption">技术点库</strong>' +
          '<input type="search" class="ed-picker-search" data-picker="new" value="' +
          esc(state.newQuery) +
          '" placeholder="搜索 ' + topicList.length + ' 个技术点（只显示未在路线中的），回车不关闭" autocomplete="off" aria-label="搜索要添加的技术点">' +
          '<button type="button" class="ed-icon-btn" data-action="picker-close" aria-label="关闭技术点库" title="关闭技术点库">×</button>' +
        '</div>' +
        '<p class="ed-picker-hint">「设为起点」会新增一个无前置根节点；「作为子节点」会把它挂到所选节点下方，默认权重为「常用」，添加后可再调整。</p>' +
        '<div class="ed-picker-head"><label for="ed-custom-name">自定义节点</label>' +
          '<input id="ed-custom-name" class="ed-picker-search" data-role="custom-topic-name" maxlength="60" placeholder="输入技术点名称" autocomplete="off">' +
          '<button type="button" class="ed-btn-small" data-action="new-custom">添加到地图</button></div>' +
        '<div class="ed-picker-list" data-picker-list="new">' + listHtml + '</div>' +
      '</section>'
    );
  }

  function relPickerHtml(topicId, mode, candidateIds) {
    const candidates = candidateIds
      .map(function (cid) {
        const topic = topicById.get(cid);
        if (!topic) return '';
        const causesCycle = mode === 'child' ? pathExists(state.links, cid, topicId) : pathExists(state.links, topicId, cid);
        return (
          '<button type="button" class="ed-rel-candidate' + (causesCycle ? ' is-blocked' : '') +
          '" data-action="rel-candidate" data-topic="' + esc(topicId) +
          '" data-mode="' + esc(mode) + '" data-candidate="' + esc(cid) + '"' +
          (causesCycle ? ' title="点击会形成有向环，将被阻止"' : '') + '>' +
            esc(topic.label) +
            '<small>' + (causesCycle ? '会成环' : clusterLabel(topic.cluster)) + '</small>' +
          '</button>'
        );
      })
      .join('');
    const caption = mode === 'child' ? '选择要添加的子节点' : '选择要添加的前置节点';
    return (
      '<div class="ed-rel-picker" data-rel-picker="' + esc(mode) + '">' +
        '<span class="ed-rel-picker-caption">' + caption + '</span>' +
        '<div class="ed-rel-candidates">' +
          (candidates || '<span class="ed-rel-empty">当前路线里没有其他可选节点，可先用顶部「添加技术点」新增。</span>') +
        '</div>' +
        '<button type="button" class="ed-icon-btn" data-action="rel-picker-close" aria-label="关闭链接选择器" title="关闭">×</button>' +
      '</div>'
    );
  }

  function nodeCardHtml(tid, index) {
    const topic = topicById.get(tid);
    if (!topic) return '';
    const style = topicColor(topic);
    const weight = validWeight(state.weights[tid]) ? state.weights[tid] : 2;
    const parents = parentsOf(tid);
    const children = childrenOf(tid);
    let weightBtns = '';
    [1, 2, 3].forEach(function (w) {
      weightBtns +=
        '<button type="button" class="ed-weight-btn' + (weight === w ? ' is-active' : '') +
        '" data-action="weight" data-weight="' + w + '" data-topic="' + esc(tid) +
        '" aria-pressed="' + (weight === w ? 'true' : 'false') +
        '" title="设为「' + esc(weightLabel(w)) + '」">' + esc(weightLabel(w)) + '</button>';
    });

    function chip(linkFrom, linkTo, otherId) {
      const other = topicById.get(otherId);
      if (!other) return '';
      return (
        '<button type="button" class="ed-rel-chip" data-action="link-remove" data-from="' +
        esc(linkFrom) + '" data-to="' + esc(linkTo) +
        '" title="点击移除这条前置关系" aria-label="移除与 ' + esc(other.label) + ' 的链接">' +
        esc(other.label) + '<span aria-hidden="true">×</span></button>'
      );
    }

    const parentChips = parents
      .map(function (pid) {
        return chip(pid, tid, pid);
      })
      .join('');
    const childChips = children
      .map(function (cid) {
        return chip(tid, cid, cid);
      })
      .join('');

    const badges = [];
    if (!parents.length) badges.push('<span class="ed-badge ed-badge--root">起点</span>');
    if (parents.length > 1) badges.push('<span class="ed-badge ed-badge--merge">汇合 ×' + parents.length + '</span>');
    if (children.length > 1) badges.push('<span class="ed-badge ed-badge--branch">分支 ×' + children.length + '</span>');

    const showChildPicker = state.relPicker && state.relPicker.topicId === tid && state.relPicker.mode === 'child';
    const showParentPicker = state.relPicker && state.relPicker.topicId === tid && state.relPicker.mode === 'parent';
    const childCandidates = state.nodes.filter(function (cid) {
      return cid !== tid && !linkExists(tid, cid);
    });
    const parentCandidates = state.nodes.filter(function (pid) {
      return pid !== tid && !linkExists(pid, tid);
    });

    return (
      '<article class="ed-node" data-topic-id="' + esc(tid) + '" style="--node-color:' +
      esc(style.color) + ';--node-rgb:' + esc(style.rgb) + '">' +
        '<div class="ed-node-head">' +
          '<span class="ed-node-order" aria-hidden="true">' + (index + 1) + '</span>' +
          '<div class="ed-node-title-wrap">' +
            '<h2 class="ed-node-title">' + esc(topic.label) + '</h2>' +
            '<p class="ed-node-meta">' + esc(topicMetaText(topic)) + '</p>' +
          '</div>' +
          '<div class="ed-node-badges">' + badges.join('') + '</div>' +
          '<div class="ed-node-tools">' +
            '<button type="button" class="ed-icon-btn" data-action="topic-up" data-topic="' + esc(tid) +
            '" title="在同级顺序中上移（影响同层横向排序）" aria-label="' + esc(topic.label) +
            ' 上移"' + (index === 0 ? ' disabled' : '') + '>↑</button>' +
            '<button type="button" class="ed-icon-btn" data-action="topic-down" data-topic="' + esc(tid) +
            '" title="在同级顺序中下移（影响同层横向排序）" aria-label="' + esc(topic.label) +
            ' 下移"' + (index === state.nodes.length - 1 ? ' disabled' : '') + '>↓</button>' +
            '<button type="button" class="ed-btn-small" data-action="set-root" data-topic="' + esc(tid) +
            '" title="断开全部前置链接，把该节点设为起点"' + (parents.length ? '' : ' disabled') +
            '>设为起点</button>' +
            '<button type="button" class="ed-icon-btn ed-icon-btn--danger" data-action="topic-remove" data-topic="' +
            esc(tid) + '" title="从路线移出（保留技术点库与岗位权重），同时清除相连链接" aria-label="从路线移出 ' +
            esc(topic.label) + '">×</button>' +
          '</div>' +
        '</div>' +
        '<div class="ed-node-body">' +
          '<span class="ed-weight" role="group" aria-label="' + esc(topic.label) + ' 的岗位权重">' +
            weightBtns +
          '</span>' +
          '<div class="ed-node-relations">' +
            '<div class="ed-rel-block">' +
              '<div class="ed-rel-head">' +
                '<span class="ed-rel-label">前置（父节点）</span>' +
                '<button type="button" class="ed-btn-small" data-action="rel-pick" data-mode="parent" data-topic="' +
                esc(tid) + '">＋ 添加前置</button>' +
              '</div>' +
              '<div class="ed-rel-chips">' +
                (parentChips || '<span class="ed-rel-empty">无前置 · 当前为起点</span>') +
              '</div>' +
              (showParentPicker ? relPickerHtml(tid, 'parent', parentCandidates) : '') +
            '</div>' +
            '<div class="ed-rel-block">' +
              '<div class="ed-rel-head">' +
                '<span class="ed-rel-label">后续（子节点）</span>' +
                '<button type="button" class="ed-btn-small" data-action="rel-pick" data-mode="child" data-topic="' +
                esc(tid) + '">＋ 添加子节点</button>' +
              '</div>' +
              '<div class="ed-rel-chips">' +
                (childChips || '<span class="ed-rel-empty">无后续 · 当前分支在这里结束</span>') +
              '</div>' +
              (showChildPicker ? relPickerHtml(tid, 'child', childCandidates) : '') +
            '</div>' +
          '</div>' +
        '</div>' +
      '</article>'
    );
  }

  function boardHtml() {
    const layout = app.buildLayout({ nodes: state.nodes, links: state.links, weights: state.weights, positions: state.positions });
    const nodesHtml = layout.nodes.map(function (node) {
      return '<button type="button" class="ed-map-node' + (node.id === state.selectedTopic ? ' is-selected' : '') +
        '" data-action="graph-select" data-topic="' + esc(node.id) + '" style="left:' + node.x + 'px;top:' + node.y +
        'px;width:' + node.w + 'px;height:' + node.h + 'px;--node-color:' + esc(topicColor(node.topic).color) + '">' +
        '<span>' + esc(node.topic.label) + '</span><small>' + esc(weightLabel(node.weight)) + '</small></button>';
    }).join('');
    const edgesHtml = layout.edges.map(function (edge) {
      const attrs = ' data-from="' + esc(edge.fromTopic) + '" data-to="' + esc(edge.toTopic) + '" d="' + esc(edge.d) + '"';
      return '<path class="ed-map-edge"' + attrs + ' marker-end="url(#editorArrow)"></path>' +
        '<path class="ed-map-edge-hit" data-action="link-remove"' + attrs + '><title>点击删除这条前置关系</title></path>';
    }).join('');
    const selected = state.nodes.indexOf(state.selectedTopic);
    return (
      (state.newPickerOpen ? newTopicPickerHtml() : '') +
      '<div class="ed-tree-intro">' +
        '<p class="ed-tree-count">当前路线：<strong>' + state.nodes.length + '</strong> 个节点 · <strong>' +
        state.links.length + '</strong> 条学习关系。拖动节点调整位置；点击节点编辑；点击箭头删除关系。</p>' +
        '<p class="ed-tree-hint">' + (state.linkSource ? '请选择后续节点，或取消连线。' : '箭头表示建议先后，不同分支可并行；避免给相互独立的内容强加顺序。') + '</p>' +
        '<button type="button" class="ed-btn-small" data-action="graph-link"' + (!state.selectedTopic && !state.linkSource ? ' disabled' : '') + '>' +
        (state.linkSource ? '取消连线' : '从选中节点连线') + '</button>' +
        '<button type="button" class="ed-btn-small" data-action="graph-autolayout">恢复自动排布</button>' +
      '</div>' +
      '<div class="ed-map-layout"><div class="ed-map-scroll" data-role="graph-scroll"><div class="ed-map-world" style="width:' + layout.worldW + 'px;height:' + layout.worldH + 'px">' +
        '<svg class="ed-map-edges" width="' + layout.worldW + '" height="' + layout.worldH + '"><defs><marker id="editorArrow" viewBox="0 0 10 10" refX="8" refY="5" markerWidth="7" markerHeight="7" orient="auto"><path d="M0 0 L10 5 L0 10 z"></path></marker></defs><g>' + edgesHtml + '</g></svg>' + nodesHtml +
      '</div></div>' + (selected >= 0 ? '<aside class="ed-map-inspector"><button type="button" class="editor-icon-btn ed-map-inspector-close" data-action="graph-inspector-close" aria-label="关闭节点详情">×</button>' + nodeCardHtml(state.selectedTopic, selected) + '</aside>' : '') + '</div>'
    );
  }

  function renderBoard(focusSelector) {
    if (!refs.board) return;
    const oldScroll = refs.board.querySelector('[data-role="graph-scroll"]');
    const left = oldScroll ? oldScroll.scrollLeft : 0;
    const top = oldScroll ? oldScroll.scrollTop : 0;
    refs.board.innerHTML = boardHtml();
    const newScroll = refs.board.querySelector('[data-role="graph-scroll"]');
    if (newScroll) { newScroll.scrollLeft = left; newScroll.scrollTop = top; }
    updateControls();
    if (focusSelector && shell) {
      const el = shell.querySelector(focusSelector);
      if (el && !el.disabled) {
        el.focus();
        if (el.select && el.tagName === 'INPUT') {
          try {
            el.select();
          } catch (err) {
            /* 忽略 */
          }
        }
      }
    }
  }

  function finishAddingTopic(topicId, message) {
    if (!syncDraft()) {
      state.nodes = state.nodes.filter(function (id) { return id !== topicId; });
      state.links = state.links.filter(function (link) { return link.from !== topicId && link.to !== topicId; });
      state.customTopics = state.customTopics.filter(function (topic) { return topic.id !== topicId; });
      renderBoard();
      return;
    }
    state.selectedTopic = topicId;
    state.newPickerOpen = false;
    state.newQuery = '';
    renderBoard();
    const scroll = refs.board.querySelector('[data-role="graph-scroll"]');
    const node = Array.from(refs.board.querySelectorAll('.ed-map-node')).find(function (item) { return item.dataset.topic === topicId; });
    if (scroll && node) {
      scroll.scrollLeft = Math.max(0, node.offsetLeft - (scroll.clientWidth - node.offsetWidth) / 2);
      scroll.scrollTop = Math.max(0, node.offsetTop - (scroll.clientHeight - node.offsetHeight) / 2);
    }
    flashStatus(message, false);
  }

  function updateNewPickerList() {
    if (!shell) return;
    const listEl = shell.querySelector('.ed-picker-list[data-picker-list="new"]');
    if (!listEl) return;
    const inRoute = new Set(state.nodes);
    const list = pickerMatches(state.newQuery, inRoute);
    if (!list.length) {
      listEl.innerHTML =
        '<p class="ed-picker-empty">' +
        (state.nodes.length >= topicList.length
          ? '全部技术点都已在当前路线中。'
          : '没有匹配的未入路线技术点，换个关键词试试。') +
        '</p>';
      return;
    }
    listEl.innerHTML = list
      .map(function (topic) {
        const selected = state.newParentByTopic[topic.id];
        const options = state.nodes
          .map(function (tid) {
            const active = selected ? selected === tid : tid === state.nodes[state.nodes.length - 1];
            return (
              '<option value="' + esc(tid) + '"' + (active ? ' selected' : '') + '>' +
              esc(topicLabel(tid)) +
              '</option>'
            );
          })
          .join('');
        return (
          '<div class="ed-picker-item ed-new-item" data-topic="' + esc(topic.id) + '">' +
            '<span class="ed-picker-main">' +
              '<span class="ed-picker-title">' + esc(topic.label) + '</span>' +
              '<span class="ed-picker-meta">' + esc(topicMetaText(topic)) + '</span>' +
            '</span>' +
            '<span class="ed-new-actions">' +
              '<button type="button" class="ed-btn-small" data-action="new-root" data-topic="' +
              esc(topic.id) + '">设为起点</button>' +
              (state.nodes.length
                ? '<select class="ed-select ed-new-parent" data-role="new-parent-select" data-topic="' +
                  esc(topic.id) + '" aria-label="选择父节点">' + options + '</select>' +
                  '<button type="button" class="ed-btn-small" data-action="new-child" data-topic="' +
                  esc(topic.id) + '">作为子节点</button>'
                : '') +
            '</span>' +
          '</div>'
        );
      })
      .join('');
  }

  /* ---------- 导出 / 导入 / 恢复 ---------- */

  function buildExportPayload() {
    const tracks = app.getTracks ? app.getTracks() : [];
    const starter = tracks.find(function (track) {
      return track.isStarter;
    });
    const roles = tracks.filter(function (track) {
      return !track.isStarter;
    });
    function pack(track) {
      const info = app.getEditorData(track.id) || {};
      (info.customTopics || []).forEach(function (topic) {
        topicById.set(topic.id, { id: topic.id, label: topic.label, cluster: 'custom', docs: [], isCustom: true });
      });
      const tree = cleanTreeForSave(info.nodes, info.links);
      return {
        id: track.id,
        nodes: tree.nodes,
        links: tree.links,
        weights: sortedWeights(cleanWeights(info.weights)),
        positions: info.positions || {},
        customTopics: info.customTopics || [],
      };
    }
    return {
      format: EXPORT_FORMAT,
      exportedAt: new Date().toISOString(),
      starter: starter ? pack(starter) : null,
      roles: roles.map(pack),
    };
  }

  function validateImportEntry(raw, expectedId, errors, warnings) {
    const id = expectedId;
    if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
      errors.push('路线 ' + id + ' 不是对象');
      return null;
    }
    if (raw.id !== undefined && raw.id !== id) {
      errors.push('路线 id 不匹配：期望 ' + id + '，实际 ' + raw.id);
      return null;
    }

    const customTopics = raw.customTopics === undefined ? [] : raw.customTopics;
    if (!Array.isArray(customTopics)) { errors.push(id + ' 的 customTopics 不是数组'); return null; }
    const customById = new Map();
    for (const topic of customTopics) {
      const existing = topic && topicById.get(topic.id);
      if (!topic || typeof topic.id !== 'string' || !/^custom-[a-z0-9-]{8,80}$/.test(topic.id) ||
          typeof topic.label !== 'string' || topic.label !== topic.label.trim() || !topic.label || topic.label.length > 60 ||
          /[\x00-\x1f\x7f]/.test(topic.label) || customById.has(topic.id) ||
          (existing && (!existing.isCustom || existing.label !== topic.label))) {
        errors.push(id + ' 的自定义节点无效或标识冲突'); return null;
      }
      customById.set(topic.id, { id: topic.id, label: topic.label });
    }
    function knownTopic(tid) {
      const topic = topicById.get(tid);
      return !!(topic && !topic.isCustom) || customById.has(tid);
    }
    let nodes = [];
    let links = [];
    const legacy = !Array.isArray(raw.nodes) && Array.isArray(raw.stages);
    if (Array.isArray(raw.nodes)) {
      if (!raw.nodes.length) {
        errors.push('路线 ' + id + ' 的 nodes 不能为空');
        return null;
      }
      const seenNodes = new Set();
      raw.nodes.forEach(function (tid, idx) {
        if (typeof tid !== 'string' || !knownTopic(tid)) {
          errors.push(id + ' 的 nodes 第 ' + (idx + 1) + ' 项不是已知技术点：' + String(tid));
          return;
        }
        if (seenNodes.has(tid)) {
          errors.push(id + ' 的 nodes 重复引用技术点：' + tid);
          return;
        }
        seenNodes.add(tid);
        nodes.push(tid);
      });
      if (!Array.isArray(raw.links)) {
        errors.push('路线 ' + id + ' 缺少 links 数组');
        return null;
      }
      const nodeSet = new Set(nodes);
      const seenLinks = new Set();
      raw.links.forEach(function (link, idx) {
        if (!link || typeof link !== 'object' || Array.isArray(link)) {
          errors.push(id + ' 的 links 第 ' + (idx + 1) + ' 项不是对象');
          return;
        }
        const from = link.from;
        const to = link.to;
        if (typeof from !== 'string' || typeof to !== 'string') {
          errors.push(id + ' 的 links 第 ' + (idx + 1) + ' 项缺少 from / to');
          return;
        }
        if (!nodeSet.has(from) || !nodeSet.has(to)) {
          errors.push(id + ' 的链接端点不在 nodes 中：' + from + ' -> ' + to);
          return;
        }
        if (from === to) {
          errors.push(id + ' 存在自环链接：' + from);
          return;
        }
        const key = from + '->' + to;
        if (seenLinks.has(key)) {
          errors.push(id + ' 存在重复链接：' + from + ' -> ' + to);
          return;
        }
        seenLinks.add(key);
        links.push({ from: from, to: to });
      });
    } else if (Array.isArray(raw.stages)) {
      if (!raw.stages.length) {
        errors.push('路线 ' + id + ' 的 stages 不能为空');
        return null;
      }
      const seenNodes = new Set();
      raw.stages.forEach(function (stage, idx) {
        if (!stage || typeof stage !== 'object' || Array.isArray(stage)) {
          errors.push(id + ' 的第 ' + (idx + 1) + ' 个旧版分组格式无效');
          return;
        }
        if (stage.topics !== undefined && !Array.isArray(stage.topics)) {
          errors.push(id + ' 的第 ' + (idx + 1) + ' 个旧版分组 topics 不是数组');
          return;
        }
        (stage.topics || []).forEach(function (tid) {
          if (typeof tid !== 'string' || !topicById.has(tid)) {
            errors.push(id + ' 的旧版分组引用了未知技术点：' + String(tid));
            return;
          }
          if (seenNodes.has(tid)) {
            warnings.push(id + ' 重复引用了技术点：' + tid + '（旧格式转换时已忽略重复项）');
            return;
          }
          seenNodes.add(tid);
        });
      });
      if (errors.length) return null;
      const converted = treeFromStages(raw.stages);
      nodes = converted.nodes;
      links = converted.links;
      if (!nodes.length) {
        errors.push('路线 ' + id + ' 没有有效的技术点');
        return null;
      }
      warnings.push(id + ' 使用旧版分组格式（stages），已按内置规则转换为树形节点与链接');
    } else {
      errors.push('路线 ' + id + ' 缺少 nodes 数组（或可转换的旧版 stages 数组）');
      return null;
    }

    if (!isAcyclic(nodes, links)) {
      const cyclic = findCycleNodes(nodes, links);
      errors.push(
        '路线 ' + id + ' 的链接存在有向环' + (cyclic.length ? '：' + cyclic.join('、') : '')
      );
      return null;
    }

    const weights = cleanWeights(raw.weights);
    customById.forEach(function (topic, tid) { if (raw.weights && validWeight(raw.weights[tid])) weights[tid] = raw.weights[tid]; });
    if (raw.weights !== undefined && (!raw.weights || typeof raw.weights !== 'object' || Array.isArray(raw.weights))) {
      errors.push('路线 ' + id + ' 的 weights 不是对象');
      return null;
    }
    if (raw.weights && typeof raw.weights === 'object' && !Array.isArray(raw.weights)) {
      Object.keys(raw.weights).forEach(function (tid) {
        if (!knownTopic(tid)) {
          warnings.push(id + ' 的权重引用了未知技术点：' + tid + '（已忽略）');
          return;
        }
        if (!validWeight(raw.weights[tid])) {
          errors.push(id + ' 的技术点 ' + tid + ' 权重无效：' + String(raw.weights[tid]));
        }
      });
    }
    if (errors.length) return null;
    nodes.forEach(function (tid) {
      if (!validWeight(weights[tid])) {
        if (legacy) {
          weights[tid] = 2;
        } else {
          errors.push(id + ' 的节点 ' + tid + ' 缺少有效权重（需要 1 / 2 / 3）');
        }
      }
    });
    if (errors.length) return null;
    const positions = {};
    if (raw.positions !== undefined) {
      if (!raw.positions || typeof raw.positions !== 'object' || Array.isArray(raw.positions)) {
        errors.push('路线 ' + id + ' 的 positions 不是对象');
        return null;
      }
      Object.keys(raw.positions).forEach(function (tid) {
        const point = raw.positions[tid];
        if (nodes.indexOf(tid) === -1 || !point || !Number.isFinite(point.x) || !Number.isFinite(point.y) ||
            point.x < 0 || point.y < 0 || point.x > 10000 || point.y > 10000) {
          errors.push(id + ' 的节点坐标无效：' + tid);
        } else positions[tid] = { x: point.x, y: point.y };
      });
    }
    if (errors.length) return null;
    return { id: id, nodes: nodes, links: links, weights: sortedWeights(weights), positions: positions,
      customTopics: Array.from(customById.values()).filter(function (topic) { return nodes.indexOf(topic.id) !== -1; }) };
  }

  function findCycleNodes(nodes, links) {
    const indeg = {};
    const out = {};
    nodes.forEach(function (id) {
      indeg[id] = 0;
      out[id] = [];
    });
    links.forEach(function (link) {
      if (out[link.from] && indeg[link.to] !== undefined) {
        out[link.from].push(link.to);
        indeg[link.to] += 1;
      }
    });
    const queue = nodes.filter(function (id) {
      return indeg[id] === 0;
    });
    const visited = new Set();
    while (queue.length) {
      const cur = queue.shift();
      visited.add(cur);
      out[cur].forEach(function (nxt) {
        indeg[nxt] -= 1;
        if (indeg[nxt] === 0) queue.push(nxt);
      });
    }
    return nodes.filter(function (id) {
      return !visited.has(id);
    });
  }

  function parseImportPayload(text) {
    let root;
    try {
      root = JSON.parse(text);
    } catch (err) {
      return { error: 'JSON 解析失败：' + (err && err.message ? err.message : '格式无效') };
    }
    if (!root || typeof root !== 'object' || Array.isArray(root)) {
      return { error: 'JSON 顶层必须是一个对象。' };
    }
    if (root.format !== undefined && root.format !== EXPORT_FORMAT && root.format !== EXPORT_FORMAT_V1) {
      return {
        error:
          '不支持的格式：' + String(root.format) + '（需要 ' + EXPORT_FORMAT + '，兼容旧版 ' +
          EXPORT_FORMAT_V1 + '）',
      };
    }
    const tracks = app.getTracks ? app.getTracks() : [];
    const starter = tracks.find(function (track) {
      return track.isStarter;
    });
    const roleIds = new Set(
      tracks
        .filter(function (track) {
          return !track.isStarter;
        })
        .map(function (track) {
          return track.id;
        })
    );
    const errors = [];
    const warnings = [];
    const entries = [];

    const looksSingle =
      root.id !== undefined &&
      (Array.isArray(root.nodes) || Array.isArray(root.stages)) &&
      root.starter === undefined &&
      root.roles === undefined;

    if (root.starter !== undefined || root.roles !== undefined) {
      if (root.starter != null) {
        if (!starter) {
          warnings.push('已移除的零基础入门路线未导入');
        } else {
          const entry = validateImportEntry(root.starter, starter.id, errors, warnings);
          if (entry) entries.push(entry);
        }
      }
      if (root.roles !== undefined) {
        if (!Array.isArray(root.roles)) {
          errors.push('roles 必须是数组');
        } else {
          const seenRoles = new Set();
          root.roles.forEach(function (raw, idx) {
            if (!raw || typeof raw !== 'object') {
              errors.push('roles 第 ' + (idx + 1) + ' 项不是对象');
              return;
            }
            const rid = raw.id;
            if (typeof rid !== 'string' || !roleIds.has(rid)) {
              errors.push('roles 中包含未知岗位：' + String(rid));
              return;
            }
            if (seenRoles.has(rid)) {
              errors.push('roles 中重复出现岗位：' + rid);
              return;
            }
            seenRoles.add(rid);
            const entry = validateImportEntry(raw, rid, errors, warnings);
            if (entry) entries.push(entry);
          });
        }
      }
      if (!root.starter && root.roles === undefined) {
        errors.push('未找到可导入的 starter 或 roles');
      }
    } else if (looksSingle) {
      const rid = root.id;
      const known = starter && rid === starter.id ? true : roleIds.has(rid);
      if (!known) {
        errors.push('未知的路线 id：' + String(rid));
      } else {
        const entry = validateImportEntry(root, rid, errors, warnings);
        if (entry) entries.push(entry);
      }
    } else {
      errors.push('未找到 starter / roles，或单条路线的 id + nodes/links。');
    }

    if (errors.length) return { error: errors.join('；'), warnings: warnings };
    if (!entries.length) return { error: '没有可导入的路线。', warnings: warnings };
    return { entries: entries, warnings: warnings };
  }

  function setModalFeedback(message, isError) {
    if (!refs.modalFoot) return;
    const feedback = refs.modalFoot.querySelector('[data-role="modal-feedback"]');
    if (!feedback) return;
    feedback.textContent = message || '';
    feedback.classList.toggle('is-error', !!isError);
  }

  function openModal(kind) {
    if (!refs.modal) return;
    state.modal = { kind: kind };
    refs.modal.hidden = false;
    refs.modal.dataset.kind = kind;
    let buttons = '';
    let focusSelector = '';
    if (kind === 'export') {
      const payload = buildExportPayload();
      const count = (payload.starter ? 1 : 0) + payload.roles.length;
      refs.modalTitle.textContent = '导出路线 JSON';
      refs.modalNote.textContent =
        '以下是全部 ' + count + ' 条路线及本机草稿。自定义节点仅保存在草稿和导出文件中；如需全站使用，请先在 scripts/roadmap_topics.json 的 topics 中补全分类、描述和教程，再将路线合入并运行构建脚本。';
      refs.modalText.hidden = false;
      refs.modalText.readOnly = true;
      refs.modalText.placeholder = '';
      refs.modalText.value = JSON.stringify(payload, null, 2) + '\n';
      buttons =
        '<button type="button" class="editor-btn" data-action="modal-close">关闭</button>' +
        '<button type="button" class="editor-btn" data-action="modal-copy">复制 JSON</button>' +
        '<button type="button" class="editor-btn editor-btn--accent" data-action="modal-download">下载 JSON</button>';
      focusSelector = '[data-role="modal-text"]';
    } else if (kind === 'import') {
      refs.modalTitle.textContent = '导入路线 JSON';
      refs.modalNote.textContent =
        '粘贴之前导出的 routes@2 JSON，支持单条包含 id + nodes/links 的路线对象；也兼容导入旧版 routes@1（stages）或单条含 stages 的路线，会按内置规则转换为树。校验不通过（未知技术点、自环、重复链接、有向环、无效权重等）时不会应用。导入只会写入本机草稿，不会直接修改仓库文件。';
      refs.modalText.hidden = false;
      refs.modalText.readOnly = false;
      refs.modalText.placeholder = '在此粘贴导出的 JSON…';
      refs.modalText.value = '';
      buttons =
        '<button type="button" class="editor-btn" data-action="modal-close">取消</button>' +
        '<button type="button" class="editor-btn editor-btn--accent" data-action="import-apply">确认导入</button>';
      focusSelector = '[data-role="modal-text"]';
    } else {
      refs.modalTitle.textContent = '恢复为已发布版本？';
      refs.modalNote.textContent =
        '将清空「' +
        state.label +
        '」当前保存在本机浏览器的路线草稿，恢复到已发布版本。此操作无法撤销，其他路线的草稿不受影响。';
      refs.modalText.hidden = true;
      refs.modalText.readOnly = false;
      refs.modalText.placeholder = '';
      refs.modalText.value = '';
      buttons =
        '<button type="button" class="editor-btn" data-action="modal-close">取消</button>' +
        '<button type="button" class="editor-btn editor-btn--accent" data-action="reset-confirm">确认恢复</button>';
      focusSelector = '[data-action="reset-confirm"]';
    }
    refs.modalFoot.innerHTML =
      '<span class="editor-modal-feedback" data-role="modal-feedback" aria-live="polite"></span>' +
      buttons;
    const focusEl = shell.querySelector(focusSelector);
    if (focusEl) {
      focusEl.focus();
      if (kind === 'export' && focusEl.select) {
        try {
          focusEl.select();
        } catch (err) {
          /* 忽略 */
        }
      }
    }
  }

  function closeModal() {
    if (!state.modal) return;
    state.modal = null;
    if (refs.modal) {
      refs.modal.hidden = true;
      delete refs.modal.dataset.kind;
    }
    if (refs.modalText) {
      refs.modalText.value = '';
      refs.modalText.hidden = false;
      refs.modalText.readOnly = false;
      refs.modalText.placeholder = '';
    }
    if (refs.modalFoot) refs.modalFoot.innerHTML = '';
  }

  function copyModalText() {
    const text = refs.modalText ? refs.modalText.value : '';
    if (!text) {
      setModalFeedback('没有可复制的内容。', true);
      return;
    }
    let settled = false;
    function done(ok) {
      if (settled) return;
      settled = true;
      if (ok) {
        setModalFeedback('已复制到剪贴板，可以粘贴保存。', false);
      } else {
        try {
          refs.modalText.focus();
          refs.modalText.select();
        } catch (err) {
          /* 忽略 */
        }
        setModalFeedback('浏览器不允许直接写入剪贴板，已选中文本，请按 Ctrl+C 复制。', true);
      }
    }
    function fallback() {
      let ok = false;
      try {
        refs.modalText.focus();
        refs.modalText.select();
        ok = document.execCommand('copy');
      } catch (err) {
        ok = false;
      }
      done(ok);
    }
    if (navigator.clipboard && typeof navigator.clipboard.writeText === 'function') {
      try {
        navigator.clipboard.writeText(text).then(
          function () {
            done(true);
          },
          function () {
            fallback();
          }
        );
      } catch (err) {
        fallback();
      }
    } else {
      fallback();
    }
  }

  function downloadModalText() {
    const text = refs.modalText ? refs.modalText.value : '';
    if (!text) {
      setModalFeedback('没有可下载的内容。', true);
      return;
    }
    try {
      const blob = new Blob([text], { type: 'application/json;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const link = document.createElement('a');
      link.href = url;
      link.download = 'embedded-learning-routes.json';
      link.style.display = 'none';
      document.body.appendChild(link);
      link.click();
      link.remove();
      setTimeout(function () {
        URL.revokeObjectURL(url);
      }, 1500);
      setModalFeedback(
        '已触发下载 embedded-learning-routes.json（若浏览器拦截，请改用「复制 JSON」）。',
        false
      );
    } catch (err) {
      setModalFeedback(
        '下载失败：' + (err && err.message ? err.message : '浏览器不支持') + '，请改用「复制 JSON」。',
        true
      );
    }
  }

  function applyImport() {
    const result = parseImportPayload(refs.modalText ? refs.modalText.value : '');
    if (result.error) {
      setModalFeedback(result.error, true);
      return;
    }
    let touchedCurrent = false;
    let applied = 0;
    let failed = 0;
    result.entries.forEach(function (entry) {
      const info = app.getEditorData(entry.id);
      if (!info) return;
      const published = info.published || { nodes: [], links: [], weights: {} };
      if (!Object.keys(entry.positions || {}).length && treeSameAsPublished(entry.nodes, entry.links, entry.weights, published)) {
        if (app.hasDraft(entry.id) && !app.clearDraft(entry.id)) { failed += 1; return; }
      } else {
        const saved = app.saveDraft(entry.id, {
          nodes: entry.nodes,
          links: entry.links,
          weights: entry.weights,
          positions: entry.positions,
          customTopics: entry.customTopics,
        });
        if (saved) applied += 1;
        else { failed += 1; return; }
      }
      if (entry.id === state.id) touchedCurrent = true;
    });
    closeModal();
    if (touchedCurrent) loadTrack(state.id);
    else {
      renderBoard();
      updateControls();
    }
    let msg =
      '已导入 ' +
      result.entries.length +
      ' 条路线（保存在本机草稿' +
      (applied ? '，其中 ' + applied + ' 条与已发布不同' : '，均与已发布一致') +
      '）';
    if (failed) msg = '导入失败 ' + failed + ' 条，成功保存 ' + applied + ' 条；请检查浏览器存储空间和自定义节点冲突。';
    if (result.warnings && result.warnings.length) {
      msg += '；' + result.warnings.join('；');
    }
    flashStatus(msg, failed > 0);
  }

  function applyReset() {
    if (!state.id) return;
    app.clearDraft(state.id);
    closeModal();
    loadTrack(state.id);
    flashStatus('已恢复为已发布版本，当前路线草稿已清空。', false);
  }

  /* ---------- 交互事件 ---------- */

  function handleClick(event) {
    if (state.modal && refs.modal && event.target === refs.modal) {
      closeModal();
      return;
    }
    const targetEl = event.target && event.target.closest ? event.target.closest('[data-action]') : null;
    if (!targetEl || !shell.contains(targetEl) || targetEl.disabled) return;
    const action = targetEl.dataset.action;
    const topicId = targetEl.dataset.topic || '';

    if (action === 'graph-select') {
      if (state.dragged) { state.dragged = false; return; }
      if (state.linkSource) {
        const result = addLink(state.linkSource, topicId);
        if (!result.ok) { flashStatus(result.message, true); return; }
        state.linkSource = '';
        syncDraft();
      }
      state.selectedTopic = topicId;
      state.relPicker = null;
      renderBoard();
      return;
    }
    if (action === 'graph-inspector-close') {
      state.selectedTopic = '';
      state.relPicker = null;
      renderBoard();
      return;
    }
    if (action === 'graph-link') {
      state.linkSource = state.linkSource ? '' : state.selectedTopic;
      renderBoard();
      return;
    }
    if (action === 'graph-autolayout') {
      state.positions = {};
      syncDraft();
      renderBoard();
      return;
    }

    if (action === 'preview') {
      closeModal();
      app.closeEditor();
      return;
    }
    if (action === 'reset') {
      if (!state.isDraft) return;
      openModal('reset');
      return;
    }
    if (action === 'export') {
      openModal('export');
      return;
    }
    if (action === 'import') {
      openModal('import');
      return;
    }
    if (action === 'add-topic') {
      state.newPickerOpen = !state.newPickerOpen;
      state.relPicker = null;
      if (state.newPickerOpen) state.newQuery = '';
      renderBoard(state.newPickerOpen ? '.ed-picker-search[data-picker="new"]' : null);
      if (state.newPickerOpen && refs.board) {
        refs.board.scrollIntoView({ block: 'nearest' });
      }
      return;
    }
    if (action === 'picker-close') {
      state.newPickerOpen = false;
      state.newQuery = '';
      renderBoard('[data-action="add-topic"]');
      return;
    }
    if (action === 'new-root') {
      if (!topicId) return;
      if (!addNewTopic(topicId, null, true)) return;
      finishAddingTopic(topicId, '已把「' + topicLabel(topicId) + '」作为新起点加入路线。');
      return;
    }
    if (action === 'new-child') {
      if (!topicId) return;
      const row = targetEl.closest('.ed-new-item');
      const select = row ? row.querySelector('[data-role="new-parent-select"]') : null;
      const parentId = select ? select.value : '';
      if (!parentId) {
        flashStatus('请先选择要挂载的父节点。', true);
        return;
      }
      if (!addNewTopic(topicId, parentId, false)) return;
      finishAddingTopic(topicId, '已把「' + topicLabel(topicId) + '」添加到「' + topicLabel(parentId) + '」下面。');
      return;
    }
    if (action === 'new-custom') {
      const input = shell.querySelector('[data-role="custom-topic-name"]');
      const label = input ? input.value.trim() : '';
      if (!label || label.length > 60 || /[\x00-\x1f\x7f]/.test(label)) { flashStatus('请输入 1 至 60 个字符的节点名称。', true); return; }
      if (Array.from(topicById.values()).some(function (topic) { return (!topic.isCustom || hasNode(topic.id)) && topic.label.toLowerCase() === label.toLowerCase(); })) {
        flashStatus('已有同名技术点，请从技术点库选择。', true); return;
      }
      const id = 'custom-' + Date.now().toString(36) + '-' + Math.random().toString(36).slice(2, 12);
      const topic = { id: id, label: label };
      state.customTopics.push(topic);
      topicById.set(id, { id: id, label: label, cluster: 'custom', docs: [], isCustom: true });
      if (!addNewTopic(id, null, true)) return;
      finishAddingTopic(id, '已添加自定义节点「' + label + '」，可继续设置前置关系。');
      return;
    }
    if (action === 'rel-pick') {
      if (!hasNode(topicId)) return;
      const mode = targetEl.dataset.mode === 'parent' ? 'parent' : 'child';
      if (state.relPicker && state.relPicker.topicId === topicId && state.relPicker.mode === mode) {
        state.relPicker = null;
      } else {
        state.relPicker = { topicId: topicId, mode: mode };
      }
      renderBoard(null);
      return;
    }
    if (action === 'rel-picker-close') {
      state.relPicker = null;
      renderBoard(null);
      return;
    }
    if (action === 'rel-candidate') {
      const mode = targetEl.dataset.mode === 'parent' ? 'parent' : 'child';
      const candidate = targetEl.dataset.candidate;
      if (!hasNode(topicId) || !hasNode(candidate)) return;
      const from = mode === 'parent' ? candidate : topicId;
      const to = mode === 'parent' ? topicId : candidate;
      const result = addLink(from, to);
      if (!result.ok) {
        flashStatus(result.message, true);
        renderBoard(null);
        return;
      }
      state.relPicker = null;
      syncDraft();
      renderBoard('[data-topic-id="' + topicId + '"] [data-action="rel-pick"][data-mode="' + mode + '"]');
      return;
    }
    if (action === 'link-remove') {
      const from = targetEl.dataset.from;
      const to = targetEl.dataset.to;
      if (!from || !to) return;
      removeLink(from, to);
      if (state.relPicker) state.relPicker = null;
      syncDraft();
      renderBoard(null);
      return;
    }
    if (action === 'weight') {
      const weight = Number(targetEl.dataset.weight);
      if (!validWeight(weight) || !hasNode(topicId)) return;
      state.weights[topicId] = weight;
      syncDraft();
      renderBoard(
        '.ed-node[data-topic-id="' + topicId + '"] .ed-weight-btn[data-weight="' + weight + '"]'
      );
      return;
    }
    if (action === 'topic-up' || action === 'topic-down') {
      const delta = action === 'topic-up' ? -1 : 1;
      if (!moveTopic(topicId, delta)) return;
      syncDraft();
      renderBoard(
        '.ed-node[data-topic-id="' + topicId + '"] [data-action="' + action + '"]'
      );
      return;
    }
    if (action === 'set-root') {
      if (!hasNode(topicId)) return;
      setRoot(topicId);
      if (state.relPicker) state.relPicker = null;
      syncDraft();
      renderBoard('.ed-node[data-topic-id="' + topicId + '"] [data-action="set-root"]');
      flashStatus('已把「' + topicLabel(topicId) + '」设为起点（断开全部前置链接）。', false);
      return;
    }
    if (action === 'topic-remove') {
      if (!hasNode(topicId)) return;
      removeTopic(topicId);
      delete state.positions[topicId];
      state.selectedTopic = '';
      syncDraft();
      renderBoard(null);
      return;
    }
    if (action === 'modal-close') {
      closeModal();
      return;
    }
    if (action === 'modal-copy') {
      copyModalText();
      return;
    }
    if (action === 'modal-download') {
      downloadModalText();
      return;
    }
    if (action === 'reset-confirm') {
      applyReset();
      return;
    }
    if (action === 'import-apply') {
      applyImport();
    }
  }

  function handleInput(event) {
    const target = event.target;
    if (!target || !target.matches) return;
    if (target.matches('.ed-picker-search[data-picker="new"]')) {
      state.newQuery = target.value;
      updateNewPickerList();
    }
  }

  function handleChange(event) {
    const target = event.target;
    if (!target || !target.matches) return;
    if (target.matches('[data-role="new-parent-select"]')) {
      const tid = target.dataset.topic;
      if (tid) state.newParentByTopic[tid] = target.value;
      return;
    }
    if (target === refs.trackSelect) {
      const next = target.value;
      if (!next || next === state.id) return;
      closeModal();
      if (app.selectRole) app.selectRole(next);
      loadTrack(next);
    }
  }

  /* ---------- 挂载 / 卸载 ---------- */

  function mount(container, options) {
    if (mounted) unmount();
    if (!app) {
      container.innerHTML =
        '<div class="editor-shell"><p class="editor-empty">路线脚本尚未加载，无法进入编辑模式。</p></div>';
      return;
    }
    containerEl = container;
    shell = document.createElement('div');
    shell.className = 'editor-shell';
    shell.innerHTML = shellTemplate();
    container.innerHTML = '';
    container.appendChild(shell);
    bindRefs();
    shell.addEventListener('click', handleClick);
    shell.addEventListener('input', handleInput);
    shell.addEventListener('change', handleChange);
    let drag = null;
    shell.addEventListener('pointerdown', function (event) {
      const node = event.target.closest('.ed-map-node');
      if (!node || (event.pointerType === 'mouse' && event.button !== 0)) return;
      drag = { id: node.dataset.topic, node: node, startX: event.clientX, startY: event.clientY,
        x: parseFloat(node.style.left), y: parseFloat(node.style.top), moved: false };
      node.setPointerCapture(event.pointerId);
    });
    shell.addEventListener('pointermove', function (event) {
      if (!drag) return;
      const dx = event.clientX - drag.startX;
      const dy = event.clientY - drag.startY;
      if (Math.hypot(dx, dy) < 4 && !drag.moved) return;
      drag.moved = true;
      drag.node.style.left = Math.max(0, Math.min(10000, drag.x + dx)) + 'px';
      drag.node.style.top = Math.max(0, Math.min(10000, drag.y + dy)) + 'px';
      const positions = Object.assign({}, state.positions);
      positions[drag.id] = { x: parseFloat(drag.node.style.left), y: parseFloat(drag.node.style.top) };
      const layout = app.buildLayout({ nodes: state.nodes, links: state.links, weights: state.weights, positions: positions });
      layout.edges.forEach(function (edge) {
        refs.board.querySelectorAll('[data-from="' + edge.fromTopic + '"][data-to="' + edge.toTopic + '"]').forEach(function (path) {
          if (path.tagName.toLowerCase() === 'path') path.setAttribute('d', edge.d);
        });
      });
    });
    function finishDrag(event) {
      if (!drag) return;
      const current = drag;
      drag = null;
      if (!current.moved) return;
      if (event.type === 'pointercancel') { renderBoard(); return; }
      state.dragged = true;
      setTimeout(function () { state.dragged = false; }, 0);
      const position = { x: Math.round(parseFloat(current.node.style.left)), y: Math.round(parseFloat(current.node.style.top)) };
      const layout = app.buildLayout({ nodes: state.nodes, links: state.links, weights: state.weights, positions: state.positions });
      const collision = layout.nodes.some(function (node) {
        return node.id !== current.id && position.x < node.x + node.w && position.x + 210 > node.x &&
          position.y < node.y + node.h && position.y + 86 > node.y;
      });
      if (collision) { flashStatus('节点不能重叠，请换一个位置。', true); renderBoard(); return; }
      state.positions[current.id] = position;
      state.selectedTopic = current.id;
      syncDraft();
      renderBoard();
    }
    shell.addEventListener('pointerup', finishDrag);
    shell.addEventListener('pointercancel', finishDrag);
    docKeydownHandler = function (event) {
      if (event.key === 'Escape' && state.modal) {
        event.preventDefault();
        closeModal();
      }
    };
    document.addEventListener('keydown', docKeydownHandler);
    mounted = true;
    loadTrack((options && options.trackId) || app.getCurrentRoleId(), options && options.useDraft);
  }

  function unmount() {
    if (docKeydownHandler) {
      document.removeEventListener('keydown', docKeydownHandler);
      docKeydownHandler = null;
    }
    if (flashTimer) {
      clearTimeout(flashTimer);
      flashTimer = null;
    }
    if (shell && shell.parentNode) shell.parentNode.removeChild(shell);
    shell = null;
    containerEl = null;
    state.modal = null;
    state.flash = null;
    state.relPicker = null;
    state.newPickerOpen = false;
    state.newQuery = '';
    mounted = false;
  }

  window.RouteEditor = {
    mount: mount,
    unmount: unmount,
  };
})();
