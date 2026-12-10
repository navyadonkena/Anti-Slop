(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  function h(tag, cls, text) {
    var e = document.createElement(tag);
    if (cls) e.className = cls;
    if (text !== undefined && text !== null) e.textContent = text;
    return e;
  }
  var NS = 'http://www.w3.org/2000/svg';

  var lib = null, rules = null, libSource = '';
  var result = null, text = '', M = null;
  var view = 'heat';
  var selected = null;
  var tab = 'check';

  var TABS = {
    check: 'Check', heatmap: 'Heatmap', dashboard: 'Dashboard', patterns: 'Patterns', library: 'Library'
  };
  var LEVEL_NAME = ['No patterns', 'Light', 'Moderate', 'Strong', 'Very strong'];
  var LEVEL_COLOR = ['var(--line)', 'var(--h1-solid)', 'var(--h2-solid)', 'var(--h3-solid)', 'var(--h4-solid)'];
  var COVERAGE_TEXT = {
    good: 'Detected well by rules',
    partial: 'Partly detectable by rules',
    limited: 'Depends on meaning, so only partly detectable'
  };

  var SAMPLE = [
    '# Unlocking the Power of Automation',
    '',
    "In today's rapidly evolving landscape, businesses need to leverage automation to stay competitive. Here's the thing: automation isn't just about saving time. It's about unlocking your team's potential.",
    '',
    'Automation helps teams move faster, reduce costs, and improve collaboration. Businesses can use it to streamline workflows, boost productivity, and scale operations. This reduces errors. This saves time. This helps teams scale.',
    '',
    '## Why It Matters',
    '',
    "The real challenge is not the technology, but the people. It's important to note that every organisation is different. The dashboard tells you what happens next, while ensuring consistent performance across departments, enabling leaders to make better decisions.",
    '',
    "Based on the information provided, the platform serves as a way to reduce manual work. That's where the real value lies. Studies have shown that automation is widely regarded as a game-changer.",
    '',
    'Ultimately, success comes down to embracing change. As the industry continues to evolve, the possibilities are endless. The future looks bright.'
  ].join('\n');

  /* ---------------- helpers ---------------- */

  function level(v) {
    if (v <= 0) return 0;
    if (v < 0.5) return 1;
    if (v < 1.2) return 2;
    if (v < 2.2) return 3;
    return 4;
  }
  function scoreColor(s) { return 'hsl(' + Math.round(145 - 1.45 * s) + ' 78% 46%)'; }
  function pct(a, b) { return b ? Math.round(a / b * 100) : 0; }
  function shortTitle(t) { return t.replace(/\s*\(.*?\)\s*/g, ' ').trim(); }
  function trimTo(s, n) {
    s = s.replace(/\s+/g, ' ').trim();
    if (s.length <= n) return s;
    var cut = s.slice(0, n);
    var dot = Math.max(cut.lastIndexOf('. '), cut.lastIndexOf('? '));
    if (dot > n * 0.5) return cut.slice(0, dot + 1);
    return cut.replace(/\s+\S*$/, '') + '…';
  }

  function ring(value, o) {
    var size = o.size || 140, sw = o.stroke || 12;
    var r = (size - sw) / 2, c = 2 * Math.PI * r;
    var wrap = h('div', 'ring');
    wrap.style.width = wrap.style.height = size + 'px';
    var svg = document.createElementNS(NS, 'svg');
    svg.setAttribute('width', size); svg.setAttribute('height', size);
    svg.setAttribute('viewBox', '0 0 ' + size + ' ' + size);
    function circle(cls) {
      var ci = document.createElementNS(NS, 'circle');
      ci.setAttribute('cx', size / 2); ci.setAttribute('cy', size / 2); ci.setAttribute('r', r);
      ci.setAttribute('fill', 'none'); ci.setAttribute('stroke-width', sw); ci.setAttribute('class', cls);
      return ci;
    }
    var tr = circle('track');
    var pg = circle('prog');
    pg.setAttribute('stroke', o.color || 'var(--brand)');
    pg.setAttribute('stroke-linecap', 'round');
    pg.setAttribute('stroke-dasharray', c);
    pg.setAttribute('stroke-dashoffset', c);
    svg.appendChild(tr); svg.appendChild(pg);
    wrap.appendChild(svg);
    var center = h('div', 'center');
    var num = h('div', 'num', o.text);
    num.style.fontSize = Math.round(size * 0.27) + 'px';
    center.appendChild(num);
    if (o.of) center.appendChild(h('div', 'of', o.of));
    wrap.appendChild(center);
    setTimeout(function () { pg.setAttribute('stroke-dashoffset', c * (1 - Math.max(0, Math.min(100, value)) / 100)); }, 40);
    wrap.setAttribute('role', 'img');
    wrap.setAttribute('aria-label', (o.label || '') + ' ' + o.text + (o.of || ''));
    return wrap;
  }

  /* ---------------- library text helpers ---------------- */

  function subFor(n, kind) {
    var p = lib.patterns[n];
    if (!p || !p.subs || !kind) return null;
    var map = {
      10: [[/colon|semicolon/, /colon/i], [/long sentence/, /overextended/i]],
      18: [[/passive/, /passive/i], [/third/, /third/i]],
      6: [[/referent/, /referent/i], [/evaluation/, /evaluation/i]]
    }[n];
    if (!map) return null;
    for (var i = 0; i < map.length; i++) {
      if (map[i][0].test(kind)) {
        var s = p.subs.filter(function (x) { return map[i][1].test(x.heading) && x.paras.length; })[0];
        if (s) return s.paras[0];
      }
    }
    return null;
  }
  function explain(n, kind) {
    var p = lib.patterns[n];
    var t = subFor(n, kind) || (p.description[0] || '');
    return trimTo(t, 250);
  }
  function askOf(n) {
    var g = lib.patterns[n].guidance;
    return g && g.length ? trimTo(g[0], 150) : '';
  }
  function templateCount(n) {
    var c = rules.tpl.filter(function (t) { return t.n === n; }).length;
    if (n === 9) c += rules.vocab.length;
    if (n === 7) c += rules.openers.length;
    if (n === 12) c += rules.participles.length;
    return c;
  }

  /* ---------------- metrics ---------------- */

  function computeMetrics() {
    var r = result;
    var body = r.sentences.filter(function (s) { return !s.heading; });
    var flagged = body.filter(function (s) { return r.heat[s.index] > 0; });
    var heatDist = [0, 0, 0, 0, 0];
    body.forEach(function (s) { heatDist[level(r.heat[s.index])]++; });

    // characters inside any matched span
    var ivs = r.hits.map(function (x) { return [x.start, x.end]; }).sort(function (a, b) { return a[0] - b[0]; });
    var merged = [];
    ivs.forEach(function (iv) {
      var l = merged[merged.length - 1];
      if (l && iv[0] <= l[1]) l[1] = Math.max(l[1], iv[1]); else merged.push([iv[0], iv[1]]);
    });
    var covered = 0;
    merged.forEach(function (iv) { covered += (text.slice(iv[0], iv[1]).match(/\S/g) || []).length; });
    var total = (text.match(/\S/g) || []).length;

    var strength = { strong: 0, medium: 0, light: 0 };
    r.hits.forEach(function (x) {
      if (x.w >= 1.2) strength.strong++; else if (x.w >= 0.6) strength.medium++; else strength.light++;
    });
    var totalWeight = r.summary.reduce(function (a, s) { return a + s.weight; }, 0) || 1;

    var paras = {};
    var order = [];
    body.forEach(function (s) {
      if (!paras[s.para]) { paras[s.para] = { para: s.para, n: 0, flagged: 0, heat: 0, first: s.text }; order.push(s.para); }
      var p = paras[s.para];
      p.n++; p.heat += r.heat[s.index]; if (r.heat[s.index] > 0) p.flagged++;
    });
    var paraList = order.map(function (k) { return paras[k]; });

    return {
      body: body, flagged: flagged.length, heatDist: heatDist, coveredPct: pct(covered, total),
      strength: strength, totalWeight: totalWeight, paras: paraList,
      per100: r.words ? Math.round(r.hits.length / r.words * 1000) / 10 : 0,
      totalPatterns: Object.keys(lib.patterns).length
    };
  }

  /* ---------------- navigation ---------------- */

  function goTab(name) {
    tab = name;
    Object.keys(TABS).forEach(function (k) { $('tab-' + k).hidden = k !== name; });
    document.querySelectorAll('.nav-item').forEach(function (b) {
      if (b.dataset.tab === name) b.setAttribute('aria-current', 'page'); else b.removeAttribute('aria-current');
    });
    $('page-title').textContent = TABS[name];
    $('edit-text').hidden = !(result && name !== 'check');
    hidePop(true);
    window.scrollTo(0, 0);
  }

  function enableResults(on) {
    document.querySelectorAll('.nav-item').forEach(function (b) {
      if (['heatmap', 'dashboard', 'patterns'].indexOf(b.dataset.tab) !== -1) b.disabled = !on;
    });
  }

  /* ---------------- heatmap tab ---------------- */

  function renderLegend() {
    var l = $('legend');
    l.textContent = '';
    LEVEL_NAME.forEach(function (name, i) {
      var sp = h('span');
      var sw = h('i');
      sw.style.background = i ? 'var(--h' + i + ')' : 'transparent';
      sp.appendChild(sw); sp.appendChild(document.createTextNode(name));
      l.appendChild(sp);
    });
  }

  function renderStrip() {
    var strip = $('strip');
    strip.textContent = '';
    result.sentences.forEach(function (s, i) {
      var b = h('button');
      b.type = 'button';
      var lv = level(result.heat[i]);
      b.dataset.heat = lv;
      b.style.flex = Math.max(s.words, 1) + ' 1 0';
      b.title = 'Sentence ' + (i + 1) + ' · ' + LEVEL_NAME[lv];
      b.setAttribute('aria-label', 'Sentence ' + (i + 1) + ', ' + LEVEL_NAME[lv]);
      b.addEventListener('click', function () { jumpTo(i); });
      strip.appendChild(b);
    });
  }

  function renderDoc() {
    var doc = $('doc');
    doc.textContent = '';
    var sents = result.sentences, hits = result.hits;
    var cuts = {};
    cuts[0] = 1; cuts[text.length] = 1;
    sents.forEach(function (s) { cuts[s.start] = 1; cuts[s.end] = 1; });
    hits.forEach(function (x) { cuts[x.start] = 1; cuts[x.end] = 1; });
    var points = Object.keys(cuts).map(Number).sort(function (a, b) { return a - b; });
    var si = 0;
    var frag = document.createDocumentFragment();
    for (var k = 0; k + 1 < points.length; k++) {
      var a = points[k], b = points[k + 1];
      if (b <= a) continue;
      while (si < sents.length && sents[si].end <= a) si++;
      var inSent = si < sents.length && sents[si].start <= a && sents[si].end >= b;
      var span = h('span', 'seg', text.slice(a, b));
      span.dataset.a = a; span.dataset.b = b;
      if (inSent) { span.dataset.s = si; span.dataset.heat = level(result.heat[si]); }
      var cover = hits.filter(function (x) { return x.start < b && x.end > a; });
      if (cover.length) {
        span.classList.add('hit');
        span.dataset.p = cover.map(function (x) { return x.n; }).join(',');
      }
      frag.appendChild(span);
    }
    doc.appendChild(frag);
    applySelection();
  }

  function renderPanel() {
    var p = $('panel');
    p.textContent = '';
    var r = result;
    var rw = h('div', 'ring-wrap');
    rw.appendChild(h('h3', null, 'AI pattern score'));
    rw.appendChild(ring(r.score, { size: 176, stroke: 14, color: scoreColor(r.score), text: String(r.score), of: 'out of 100', label: 'AI pattern score' }));
    rw.appendChild(h('p', 'verdict', AntiSlop.scoreLabel(r.score)));
    rw.appendChild(h('p', 'panel-sub',
      r.words < 40 ? 'Short text (' + r.words + ' words), so the score is rough.' :
        r.hits.length + ' matches across ' + r.patternsFound + ' of ' + M.totalPatterns + ' library patterns.'));
    p.appendChild(rw);

    var ms = h('div', 'mini-stats');
    [[pct(M.flagged, M.body.length) + '%', 'sentences flagged'], [String(M.per100), 'matches per 100 words']].forEach(function (x) {
      var m = h('div', 'mini'); m.appendChild(h('b', null, x[0])); m.appendChild(h('span', null, x[1])); ms.appendChild(m);
    });
    p.appendChild(ms);

    var top = h('div');
    top.appendChild(h('h3', null, 'Top patterns'));
    var list = h('div', 'toplist');
    list.style.marginTop = '8px';
    var max = r.summary.length ? r.summary[0].weight : 1;
    r.summary.slice(0, 5).forEach(function (s) {
      var row = h('button', 'toprow'); row.type = 'button';
      row.dataset.n = s.n;
      row.appendChild(h('span', 't', 'P' + s.n + ' · ' + shortTitle(lib.patterns[s.n].title)));
      row.appendChild(h('span', 'v', pct(s.weight, M.totalWeight) + '%'));
      var bar = h('span', 'bar'); var i = h('i'); i.style.width = Math.max(5, Math.round(s.weight / max * 100)) + '%'; bar.appendChild(i);
      row.appendChild(bar);
      row.addEventListener('click', function () { selectPattern(s.n === selected ? null : s.n, true); });
      list.appendChild(row);
    });
    if (!r.summary.length) list.appendChild(h('p', 'muted small', 'No library patterns found.'));
    top.appendChild(list);
    p.appendChild(top);

    var more = h('button', 'btn', 'Open dashboard'); more.type = 'button';
    more.addEventListener('click', function () { goTab('dashboard'); });
    p.appendChild(more);
  }

  function applySelection() {
    var doc = $('doc');
    doc.classList.toggle('filtered', selected !== null);
    doc.querySelectorAll('.seg.hit').forEach(function (el) {
      var ps = (el.dataset.p || '').split(',');
      el.classList.toggle('sel', selected !== null && ps.indexOf(String(selected)) !== -1);
    });
    document.querySelectorAll('.toprow').forEach(function (c) { c.classList.toggle('sel', selected !== null && +c.dataset.n === selected); });
    $('clear-sel').hidden = selected === null;
    $('clear-sel').textContent = selected === null ? '' : 'Showing P' + selected + ' only · show all';
  }

  function jumpTo(i) {
    var group = $('doc').querySelectorAll('.seg[data-s="' + i + '"]');
    if (!group.length) return;
    group[0].scrollIntoView({ block: 'center', behavior: 'smooth' });
    group.forEach(function (g) { g.classList.add('flash'); });
    setTimeout(function () { group.forEach(function (g) { g.classList.remove('flash'); }); }, 1200);
  }

  function selectPattern(n, scroll) {
    selected = n;
    if (tab !== 'heatmap') goTab('heatmap');
    if (n !== null && view === 'heat') setView('patterns');
    applySelection();
    if (n !== null && scroll) {
      var first = $('doc').querySelector('.seg.sel');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function setView(v) {
    view = v;
    $('doc').classList.toggle('view-heat', v === 'heat');
    $('doc').classList.toggle('view-patterns', v === 'patterns');
    $('v-heat').classList.toggle('on', v === 'heat');
    $('v-pat').classList.toggle('on', v === 'patterns');
  }

  /* ---------------- hover popover ---------------- */

  var pop = null, pinned = false, popSentence = -1;

  function groupHitsForPopover(si, a, b) {
    var s = result.sentences[si];
    var focus = result.hits.filter(function (x) { return x.start < b && x.end > a; });
    var inSent = result.hits.filter(function (x) { return x.start < s.end && x.end > s.start; });
    var groups = {}, order = [];
    function add(x, isFocus) {
      var g = groups[x.n];
      if (!g) { g = groups[x.n] = { n: x.n, kinds: [], snippets: [], focus: false, whole: false, w: 0 }; order.push(x.n); }
      if (isFocus) g.focus = true;
      if (x.kind && g.kinds.indexOf(x.kind) === -1) g.kinds.push(x.kind);
      var snip = x.label.replace(/\s+/g, ' ').trim();
      if (x.start < s.start || x.end > s.end) g.multi = true;
      if (x.start <= s.start && x.end >= s.end) g.whole = true;
      else if (g.snippets.indexOf(snip) === -1) g.snippets.push(snip);
      g.w += x.w;
    }
    focus.forEach(function (x) { add(x, true); });
    inSent.forEach(function (x) { add(x, false); });
    return order.map(function (n) { return groups[n]; }).sort(function (x, y) {
      return (y.focus - x.focus) || (y.w - x.w);
    });
  }

  function buildPop(si, a, b) {
    var groups = groupHitsForPopover(si, a, b);
    if (!groups.length) return null;
    pop.textContent = '';
    var lv = level(result.heat[si]);
    var head = h('div', 'pop-head');
    var dot = h('i'); dot.style.background = LEVEL_COLOR[lv] === 'var(--line)' ? '#8f92b8' : LEVEL_COLOR[lv];
    head.appendChild(dot);
    head.appendChild(h('span', null, LEVEL_NAME[lv] + ' · ' + groups.length + (groups.length === 1 ? ' pattern' : ' patterns') + ' in this sentence'));
    pop.appendChild(head);
    groups.slice(0, 3).forEach(function (g) {
      var p = lib.patterns[g.n];
      var item = h('div', 'pop-item');
      var t = h('div', 'pop-title');
      t.appendChild(h('span', 'pn', 'P' + g.n));
      t.appendChild(h('span', null, p.title));
      item.appendChild(t);
      var kind = g.kinds.filter(function (k) { return k && k !== 'phrase' && k !== 'vocab'; })[0];
      if (kind) { var tg = h('span', 'tagline', kind); tg.style.marginLeft = '0'; item.appendChild(tg); }
      var shown = g.multi ? ['Spans several sentences'] : g.whole ? ['Whole sentence'] : g.snippets.slice(0, 2).map(function (x) { return '“' + trimTo(x, 80) + '”'; });
      shown.forEach(function (q) { item.appendChild(h('div', 'pop-quote', q)); });
      item.appendChild(h('p', 'pop-why', explain(g.n, kind || '')));
      var ask = askOf(g.n);
      if (ask) { var ak = h('p', 'pop-ask'); ak.appendChild(h('b', null, 'Ask: ')); ak.appendChild(document.createTextNode(ask)); item.appendChild(ak); }
      pop.appendChild(item);
    });
    if (groups.length > 3) pop.appendChild(h('div', 'pop-more', '+' + (groups.length - 3) + ' more in this sentence. See the Patterns tab.'));
    pop.appendChild(h('div', 'pop-foot', 'From the Anti-Slop library · click to pin'));
    return true;
  }

  function placePop(x, y) {
    var pw = pop.offsetWidth, ph = pop.offsetHeight;
    var vw = document.documentElement.clientWidth, vh = window.innerHeight;
    var left = x + 16, top = y + 20;
    if (left + pw > vw - 12) left = Math.max(12, x - pw - 16);
    if (top + ph > vh - 12) top = Math.max(12, y - ph - 16);
    pop.style.left = left + 'px'; pop.style.top = top + 'px';
  }

  function hidePop(force) {
    if (pinned && !force) return;
    pinned = false; popSentence = -1;
    pop.classList.remove('pinned');
    pop.hidden = true;
    document.querySelectorAll('.seg.hov').forEach(function (e) { e.classList.remove('hov'); });
  }

  function wirePopover() {
    pop = $('pop');
    var doc = $('doc');
    doc.addEventListener('mouseover', function (e) {
      if (pinned) return;
      var seg = e.target.closest('.seg');
      if (!seg || seg.dataset.s === undefined) { hidePop(); return; }
      var si = +seg.dataset.s;
      document.querySelectorAll('.seg.hov').forEach(function (el) { el.classList.remove('hov'); });
      if (!buildPop(si, +seg.dataset.a, +seg.dataset.b)) { hidePop(); return; }
      doc.querySelectorAll('.seg[data-s="' + si + '"]').forEach(function (el) { el.classList.add('hov'); });
      popSentence = si;
      pop.hidden = false;
      placePop(e.clientX, e.clientY);
    });
    doc.addEventListener('mousemove', function (e) { if (!pop.hidden && !pinned) placePop(e.clientX, e.clientY); });
    doc.addEventListener('mouseleave', function () { hidePop(); });
    doc.addEventListener('click', function (e) {
      var seg = e.target.closest('.seg');
      if (!seg || seg.dataset.s === undefined) { hidePop(true); return; }
      var si = +seg.dataset.s;
      if (pinned && popSentence === si) { hidePop(true); return; }
      if (!buildPop(si, +seg.dataset.a, +seg.dataset.b)) { hidePop(true); return; }
      popSentence = si; pinned = true;
      pop.classList.add('pinned'); pop.hidden = false;
      placePop(e.clientX, e.clientY);
    });
    document.addEventListener('click', function (e) {
      if (pinned && !e.target.closest('#doc') && !e.target.closest('#pop')) hidePop(true);
    });
    document.addEventListener('keydown', function (e) { if (e.key === 'Escape') hidePop(true); });
    window.addEventListener('scroll', function () { if (!pinned) hidePop(); }, true);
  }

  /* ---------------- dashboard ---------------- */

  function stackedBar(parts) {
    var total = parts.reduce(function (a, p) { return a + p.value; }, 0);
    var bar = h('div', 'stacked');
    bar.setAttribute('role', 'img');
    bar.setAttribute('aria-label', parts.map(function (p) { return p.label + ' ' + p.value; }).join(', '));
    parts.forEach(function (p) {
      if (!p.value) return;
      var i = h('i'); i.style.width = (p.value / total * 100) + '%'; i.style.background = p.color; i.title = p.label + ': ' + p.value;
      bar.appendChild(i);
    });
    return bar;
  }
  function legendList(parts) {
    var total = parts.reduce(function (a, p) { return a + p.value; }, 0);
    var ul = h('ul', 'legend-list');
    parts.forEach(function (p) {
      var li = h('li');
      var sw = h('i'); sw.style.background = p.color; li.appendChild(sw);
      li.appendChild(h('span', null, p.label));
      li.appendChild(h('span', 'n', p.value + ' · ' + pct(p.value, total) + '%'));
      ul.appendChild(li);
    });
    return ul;
  }

  function renderDashboard() {
    var root = $('dash');
    root.textContent = '';
    var r = result;
    var grid = h('div', 'dash-grid');

    // ring cards
    var rings = h('div', 'rings');
    function ringCard(title, value, o, desc) {
      var c = h('div', 'card ring-card');
      c.appendChild(h('h3', null, title));
      c.appendChild(ring(value, o));
      c.appendChild(h('p', null, desc));
      rings.appendChild(c);
    }
    ringCard('AI pattern score', r.score, { size: 132, color: scoreColor(r.score), text: String(r.score), of: '/ 100', label: 'AI pattern score' }, AntiSlop.scoreLabel(r.score) + '. Density of weighted matches per 100 words.');
    var fp = pct(M.flagged, M.body.length);
    ringCard('Sentences flagged', fp, { size: 132, color: scoreColor(fp), text: fp + '%', label: 'Sentences flagged' }, M.flagged + ' of ' + M.body.length + ' sentences match at least one pattern.');
    ringCard('Text inside patterns', M.coveredPct, { size: 132, color: scoreColor(M.coveredPct * 1.6), text: M.coveredPct + '%', label: 'Text inside patterns' }, 'Share of your characters that sit inside a matched phrase or structure.');
    var found = r.patternsFound;
    ringCard('Patterns found', pct(found, M.totalPatterns), { size: 132, color: 'var(--brand)', text: String(found), of: '/ ' + M.totalPatterns, label: 'Patterns found' }, 'Library patterns with at least one match in your text.');
    grid.appendChild(rings);

    // tiles
    var tiles = h('div', 'tiles');
    function tile(k, v, s, small) {
      var t = h('div', 'card tile');
      t.appendChild(h('div', 'k', k));
      var vv = h('div', 'v', v);
      if (small) vv.style.fontSize = '1.15rem';
      t.appendChild(vv);
      t.appendChild(h('div', 's', s));
      tiles.appendChild(t);
    }
    var topS = r.summary[0];
    tile('Total matches', String(r.hits.length), 'across ' + r.words + ' words');
    tile('Matches per 100 words', String(M.per100), 'higher means denser patterns');
    tile('Strongest pattern', topS ? 'P' + topS.n + ' · ' + shortTitle(lib.patterns[topS.n].title) : 'None', topS ? pct(topS.weight, M.totalWeight) + '% of detected signal' : 'Nothing detected', true);
    tile('Checked and clear', String(M.totalPatterns - found), 'of ' + M.totalPatterns + ' patterns had no match');
    grid.appendChild(tiles);

    // columns
    var cols = h('div', 'cols');
    var left = h('div', 'card');
    var lh = h('h2', null, 'Pattern breakdown');
    lh.appendChild(h('span', 'sub', 'share of detected signal'));
    left.appendChild(lh);
    var rank = h('div', 'rank');
    var max = r.summary.length ? r.summary[0].weight : 1;
    var LIMIT = 8;
    r.summary.forEach(function (s, idx) {
      var row = h('button', 'rank-row'); row.type = 'button';
      row.appendChild(h('span', 'pn', 'P' + s.n));
      row.appendChild(h('span', 't', lib.patterns[s.n].title));
      row.appendChild(h('span', 'v', pct(s.weight, M.totalWeight) + '%'));
      var bar = h('span', 'bar'); var i = h('i'); i.style.width = Math.max(4, Math.round(s.weight / max * 100)) + '%'; bar.appendChild(i);
      row.appendChild(bar);
      row.appendChild(h('span', 'm', s.count + (s.count === 1 ? ' match' : ' matches') + ' · ' + (r.words ? (Math.round(s.count / r.words * 1000) / 10) : 0) + ' per 100 words'));
      row.addEventListener('click', function () { selectPattern(s.n, true); });
      if (idx >= LIMIT) row.hidden = true;
      rank.appendChild(row);
    });
    if (!r.summary.length) rank.appendChild(h('p', 'muted', 'No library patterns were found in this text.'));
    left.appendChild(rank);
    if (r.summary.length > LIMIT) {
      var tg = h('button', 'btn ghost sm', 'Show all ' + r.summary.length + ' patterns'); tg.type = 'button';
      var open = false;
      tg.addEventListener('click', function () {
        open = !open;
        rank.querySelectorAll('.rank-row').forEach(function (rw, i) { if (i >= LIMIT) rw.hidden = !open; });
        tg.textContent = open ? 'Show top ' + LIMIT : 'Show all ' + r.summary.length + ' patterns';
      });
      tg.style.marginTop = '8px';
      left.appendChild(tg);
    }
    cols.appendChild(left);

    var right = h('div', 'stack');
    var c1 = h('div', 'card');
    c1.appendChild(h('h2', null, 'Match strength'));
    var sp = [
      { label: 'Strong (hooks, leftovers, vocabulary)', value: M.strength.strong, color: 'var(--h4-solid)' },
      { label: 'Medium', value: M.strength.medium, color: 'var(--h2-solid)' },
      { label: 'Light (frequency-based)', value: M.strength.light, color: 'var(--h1-solid)' }
    ];
    c1.appendChild(stackedBar(sp)); c1.appendChild(legendList(sp));
    right.appendChild(c1);
    var c2 = h('div', 'card');
    c2.appendChild(h('h2', null, 'Sentence heat'));
    var hp = [4, 3, 2, 1, 0].map(function (lv) { return { label: LEVEL_NAME[lv], value: M.heatDist[lv], color: LEVEL_COLOR[lv] }; });
    c2.appendChild(stackedBar(hp)); c2.appendChild(legendList(hp));
    right.appendChild(c2);
    cols.appendChild(right);
    grid.appendChild(cols);

    // paragraphs
    var pc = h('div', 'card');
    var ph = h('h2', null, 'Heat by paragraph');
    ph.appendChild(h('span', 'sub', 'average heat per sentence'));
    pc.appendChild(ph);
    var paras = h('div', 'paras');
    M.paras.forEach(function (p, i) {
      var avg = p.heat / p.n;
      var row = h('div', 'para-row');
      row.appendChild(h('span', 'muted', '¶' + (i + 1)));
      row.appendChild(h('span', 'pv', trimTo(p.first, 70)));
      var bar = h('span', 'bar'); var b = h('i');
      b.style.width = Math.max(avg > 0 ? 4 : 0, Math.min(100, avg / 2.5 * 100)) + '%';
      b.style.background = LEVEL_COLOR[level(avg)] === 'var(--line)' ? 'var(--line)' : LEVEL_COLOR[level(avg)];
      bar.appendChild(b); row.appendChild(bar);
      row.appendChild(h('span', 'c', p.flagged + '/' + p.n + ' flagged'));
      paras.appendChild(row);
    });
    pc.appendChild(paras);
    grid.appendChild(pc);

    // clear patterns
    var cl = h('div', 'card');
    var ch = h('h2', null, 'Checked and clear');
    ch.appendChild(h('span', 'sub', 'no match in your text'));
    cl.appendChild(ch);
    var chips = h('div', 'clear-chips');
    var foundSet = {};
    r.summary.forEach(function (s) { foundSet[s.n] = 1; });
    Object.keys(lib.patterns).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      if (foundSet[n]) return;
      var c = h('span', 'cchip');
      var svg = document.createElementNS(NS, 'svg'); svg.setAttribute('class', 'ic');
      var use = document.createElementNS(NS, 'use'); use.setAttribute('href', '#i-check'); svg.appendChild(use);
      c.appendChild(svg);
      c.appendChild(document.createTextNode('P' + n + ' ' + shortTitle(lib.patterns[n].title)));
      chips.appendChild(c);
    });
    if (!chips.children.length) chips.appendChild(h('span', 'muted small', 'Every library pattern had at least one match.'));
    cl.appendChild(chips);
    grid.appendChild(cl);

    root.appendChild(grid);
  }

  /* ---------------- patterns tab + library tab ---------------- */

  function aboutBody(n, full) {
    var p = lib.patterns[n];
    var box = h('div');
    if (p.alsoKnownAs) { var ak = h('p', 'muted small', 'Also known as: ' + p.alsoKnownAs); box.appendChild(ak); }
    p.description.forEach(function (d) { box.appendChild(h('p', null, d)); });
    if (full) {
      p.subs.forEach(function (sub) {
        if (!/^\d+\./.test(sub.heading) || !sub.paras.length) return;
        if (p.description.indexOf(sub.paras[0]) !== -1) return;
        box.appendChild(h('h4', null, sub.heading));
        box.appendChild(h('p', null, sub.paras[0]));
      });
    }
    if (p.guidance && p.guidance.length) {
      box.appendChild(h('h4', null, 'Questions to ask while editing'));
      var ul = h('ul');
      p.guidance.slice(0, 8).forEach(function (g) { ul.appendChild(h('li', null, g)); });
      box.appendChild(ul);
    }
    var cnt = templateCount(n);
    box.appendChild(h('h4', null, 'How it is detected'));
    box.appendChild(h('p', 'muted small',
      COVERAGE_TEXT[AntiSlop.COVERAGE[n]] + '. ' +
      (cnt ? cnt + ' phrases, words or templates are read from the library for this pattern.' : 'Detection uses rules written from the library description.')));
    return box;
  }

  function coverageTag(n) {
    var cov = AntiSlop.COVERAGE[n];
    if (cov === 'good') return null;
    var tag = h('span', 'tag' + (cov === 'limited' ? ' limited' : ''), cov === 'limited' ? 'limited detection' : 'partial detection');
    return tag;
  }

  function renderPatternsTab() {
    var root = $('findings');
    root.textContent = '';
    var r = result;
    root.appendChild(h('div', 'sect-title', 'Found in your text (' + r.summary.length + ')'));
    var group = h('div', 'pgroup');
    var max = r.summary.length ? r.summary[0].weight : 1;
    r.summary.forEach(function (s) {
      var card = h('div', 'card pcard');
      var head = h('button', 'pcard-head'); head.type = 'button';
      head.appendChild(h('span', 'pbadge', 'P' + s.n));
      var mid = h('span');
      var title = h('div', 'ptitle', lib.patterns[s.n].title);
      var tg = coverageTag(s.n); if (tg) title.appendChild(tg);
      mid.appendChild(title);
      mid.appendChild(h('div', 'pmeta', pct(s.weight, M.totalWeight) + '% of detected signal'));
      head.appendChild(mid);
      var cnt = h('span', 'pcount'); cnt.appendChild(h('b', null, String(s.count))); cnt.appendChild(h('span', null, s.count === 1 ? 'match' : 'matches'));
      head.appendChild(cnt);
      var bar = h('span', 'bar'); var i = h('i'); i.style.width = Math.max(4, Math.round(s.weight / max * 100)) + '%'; bar.appendChild(i);
      head.appendChild(bar);
      head.title = 'Show in the heatmap';
      head.addEventListener('click', function () { selectPattern(s.n, true); });
      card.appendChild(head);

      var body = h('div', 'pbody');
      var chips = h('div', 'chips');
      s.examples.forEach(function (ex) { chips.appendChild(h('span', 'chip', '“' + trimTo(ex, 70) + '”')); });
      body.appendChild(chips);
      var det = h('details', 'about');
      det.appendChild(h('summary', null, 'What the library says about this pattern'));
      det.appendChild(aboutBody(s.n, false));
      body.appendChild(det);
      card.appendChild(body);
      group.appendChild(card);
    });
    if (!r.summary.length) group.appendChild(h('div', 'card empty', 'No library patterns were found in this text.'));
    root.appendChild(group);
  }

  function renderLibrary(filter) {
    var list = $('lib-list');
    list.textContent = '';
    var q = (filter || '').toLowerCase().trim();
    var found = {};
    if (result) result.summary.forEach(function (s) { found[s.n] = s.count; });
    var shown = 0;
    Object.keys(lib.patterns).map(Number).sort(function (a, b) { return a - b; }).forEach(function (n) {
      var p = lib.patterns[n];
      var hay = (p.title + ' ' + p.description.join(' ') + ' ' + p.guidance.join(' ')).toLowerCase();
      if (q && hay.indexOf(q) === -1) return;
      shown++;
      var d = h('details', 'card lib-item');
      var sum = h('summary');
      sum.appendChild(h('span', 'pbadge', 'P' + n));
      var t = h('span');
      var title = h('div', 'ptitle', p.title);
      var tg = coverageTag(n); if (tg) title.appendChild(tg);
      if (found[n]) title.appendChild(h('span', 'tag found', found[n] + (found[n] === 1 ? ' match in your text' : ' matches in your text')));
      t.appendChild(title);
      t.appendChild(h('div', 'pmeta', trimTo(p.description[0] || '', 130)));
      sum.appendChild(t);
      d.appendChild(sum);
      var body = h('div', 'pbody');
      body.appendChild(aboutBody(n, true));
      d.appendChild(body);
      list.appendChild(d);
    });
    if (!shown) list.appendChild(h('div', 'card empty', 'No patterns match that search.'));
  }

  /* ---------------- run / wiring ---------------- */

  function setStatus(msg) { $('status').textContent = msg || ''; }
  function updateCount() {
    var n = ($('input').value.match(/\S+/g) || []).length;
    $('count').textContent = n ? n + ' words' : '';
  }

  function run() {
    if (!lib) { setStatus('The library is still loading.'); return; }
    text = $('input').value;
    if (!text.trim()) { setStatus('Paste some text first.'); return; }
    setStatus('');
    selected = null;
    result = AntiSlop.analyze(text, lib, rules);
    M = computeMetrics();
    enableResults(true);
    var chip = $('top-chip');
    chip.hidden = false;
    chip.textContent = '';
    var dot = h('i'); dot.style.background = scoreColor(result.score);
    chip.appendChild(dot);
    chip.appendChild(document.createTextNode('Score ' + result.score + ' · ' + AntiSlop.scoreLabel(result.score)));
    renderLegend(); renderStrip(); renderDoc(); renderPanel();
    renderDashboard(); renderPatternsTab(); renderLibrary($('lib-search').value);
    setView(view);
    goTab('heatmap');
  }

  function renderHow() {
    var total = Object.keys(lib.patterns).length;
    var body = $('how-body');
    body.textContent = '';
    var items = [
      ['Source of truth', 'The checker reads "' + libSource + '" every time the page loads. Pattern names, descriptions, editorial guidance, phrase lists, vocabulary lists, opener lists and the sentence-length limit all come from that file (' + total + ' patterns right now).'],
      ['Matching', 'Phrases and templates in the library, such as the teaser, filler-transition, hook, disclaimer and vocabulary lists, are turned into matchers. Where the library describes a structure in prose, such as repeated openers, triads, passive voice or long sentences, the checker applies a rule written from that description.'],
      ['Score', 'Each match has a weight. Strong hook formulas weigh more than common words like “actually”. Weights are summed per sentence, capped, and divided by text length. The score rises quickly at first and levels off near 100.'],
      ['Heatmap', 'Each sentence is shaded by the combined weight of its matches. Hover a sentence to see which library patterns matched and why.'],
      ['Limits', 'Patterns that depend on meaning, such as contextually incongruent wording (3) and incomplete sentences (17), are only partly detectable by rules and are tagged. A high score means the text resembles documented patterns. It does not prove who or what wrote it, and human writing triggers these patterns too.'],
      ['Privacy', 'Your text is analysed in this browser tab and is not sent anywhere.']
    ];
    var ul = h('ul');
    items.forEach(function (it) {
      var li = h('li');
      li.appendChild(h('strong', null, it[0] + '. ')); li.appendChild(document.createTextNode(it[1]));
      ul.appendChild(li);
    });
    body.appendChild(ul);
  }

  function loadLibrary() {
    var fromWindow = function () {
      if (window.ANTI_SLOP_MD) return { md: window.ANTI_SLOP_MD, from: 'bundled copy of Anti-Slop Library.md' };
      throw new Error('The library file could not be loaded.');
    };
    if (/^https?:$/.test(location.protocol)) {
      return fetch('../Anti-Slop%20Library.md', { cache: 'no-cache' })
        .then(function (r) { if (!r.ok) throw new Error('not found'); return r.text(); })
        .then(function (md) { return { md: md, from: 'Anti-Slop Library.md' }; })
        .catch(fromWindow);
    }
    return Promise.resolve().then(fromWindow);
  }

  document.querySelectorAll('.nav-item').forEach(function (b) {
    b.addEventListener('click', function () { if (!b.disabled) goTab(b.dataset.tab); });
  });
  $('analyze').addEventListener('click', run);
  $('sample').addEventListener('click', function () { $('input').value = SAMPLE; updateCount(); run(); });
  $('clear').addEventListener('click', function () { $('input').value = ''; updateCount(); setStatus(''); $('input').focus(); });
  $('paste').addEventListener('click', function () {
    if (navigator.clipboard && navigator.clipboard.readText) {
      navigator.clipboard.readText().then(function (t) { $('input').value = t; updateCount(); if (t.trim()) run(); })
        .catch(function () { setStatus('Your browser blocked clipboard access. Paste into the box with Ctrl+V or Cmd+V.'); $('input').focus(); });
    } else { setStatus('Paste into the box with Ctrl+V or Cmd+V.'); $('input').focus(); }
  });
  $('edit-text').addEventListener('click', function () { goTab('check'); $('input').focus(); });
  $('input').addEventListener('input', updateCount);
  $('input').addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });
  $('input').addEventListener('paste', function () {
    setTimeout(function () { updateCount(); if (lib && $('input').value.trim().length > 80) run(); }, 0);
  });
  $('v-heat').addEventListener('click', function () { setView('heat'); });
  $('v-pat').addEventListener('click', function () { setView('patterns'); });
  $('clear-sel').addEventListener('click', function () { selectPattern(null); });
  $('lib-search').addEventListener('input', function () { if (lib) renderLibrary(this.value); });
  $('how').addEventListener('click', function () { var d = $('how-dialog'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); });
  wirePopover();
  goTab('check');

  setStatus('Loading the Anti-Slop library…');
  loadLibrary().then(function (res) {
    lib = AntiSlop.parseLibrary(res.md);
    rules = AntiSlop.buildRules(lib);
    libSource = res.from;
    $('lib-title').textContent = 'Library loaded';
    $('lib-sub').textContent = lib.count + ' patterns · ' + res.from;
    $('lib-intro').textContent = lib.intro || '';
    renderHow();
    renderLibrary('');
    setStatus('');
  }).catch(function (err) {
    $('lib-title').textContent = 'Library not loaded';
    setStatus('Could not load the Anti-Slop library: ' + err.message);
  });
})();
