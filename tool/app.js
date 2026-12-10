(function () {
  'use strict';

  var $ = function (id) { return document.getElementById(id); };
  var lib = null, rules = null, libSource = '';
  var result = null, text = '';
  var mode = 'heat';
  var selected = null;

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
    'Based on the information provided, the platform serves as a way to reduce manual work. That\'s where the real value lies. Studies have shown that automation is widely regarded as a game-changer.',
    '',
    'Ultimately, success comes down to embracing change. As the industry continues to evolve, the possibilities are endless. The future looks bright.'
  ].join('\n');

  function level(h) {
    if (h <= 0) return 0;
    if (h < 0.5) return 1;
    if (h < 1.2) return 2;
    if (h < 2.2) return 3;
    return 4;
  }
  var LEVEL_NAME = ['no patterns', 'light', 'moderate', 'strong', 'very strong'];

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

  function setStatus(msg) { $('status').textContent = msg || ''; }

  function updateCount() {
    var v = $('input').value;
    var n = (v.match(/\S+/g) || []).length;
    $('count').textContent = n ? n + ' words' : '';
  }

  /* ---------------- rendering ---------------- */

  function renderScore() {
    var r = result;
    $('score').textContent = r.score;
    $('score-word').textContent = AntiSlop.scoreLabel(r.score);
    $('meter-fill').style.left = r.score + '%';
    var total = Object.keys(lib.patterns).length;
    if (r.words < 40) {
      $('score-detail').textContent = 'This text is short (' + r.words + ' words), so the score is rough. Try at least 100 words.';
    } else {
      $('score-detail').textContent = r.hits.length + ' pattern matches across ' + r.patternsFound + ' of ' + total +
        ' patterns, in ' + r.words + ' words (' + r.sentences.length + ' sentences).';
    }
  }

  function renderStrip() {
    var strip = $('strip');
    strip.textContent = '';
    result.sentences.forEach(function (s, i) {
      var b = document.createElement('button');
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

  function renderLegend() {
    var l = $('legend');
    l.textContent = '';
    ['no patterns', 'light', 'moderate', 'strong', 'very strong'].forEach(function (name, i) {
      var sp = document.createElement('span');
      var sw = document.createElement('i');
      sw.style.background = i ? 'var(--heat-' + i + ')' : 'transparent';
      sp.appendChild(sw);
      sp.appendChild(document.createTextNode(name));
      l.appendChild(sp);
    });
  }

  function renderDoc() {
    var doc = $('doc');
    doc.textContent = '';
    var sents = result.sentences, hits = result.hits;
    var cuts = {};
    cuts[0] = 1; cuts[text.length] = 1;
    sents.forEach(function (s) { cuts[s.start] = 1; cuts[s.end] = 1; });
    hits.forEach(function (h) { cuts[h.start] = 1; cuts[h.end] = 1; });
    var points = Object.keys(cuts).map(Number).sort(function (a, b) { return a - b; });
    var si = 0;
    var frag = document.createDocumentFragment();
    for (var k = 0; k + 1 < points.length; k++) {
      var a = points[k], b = points[k + 1];
      if (b <= a) continue;
      while (si < sents.length && sents[si].end <= a) si++;
      var inSent = si < sents.length && sents[si].start <= a && sents[si].end >= b;
      var span = document.createElement('span');
      span.className = 'seg';
      span.textContent = text.slice(a, b);
      if (inSent) {
        span.dataset.s = si;
        span.dataset.heat = level(result.heat[si]);
      }
      var cover = hits.filter(function (h) { return h.start < b && h.end > a; });
      if (cover.length) {
        span.classList.add('hit');
        var ns = cover.map(function (h) { return h.n; });
        span.dataset.p = ns.join(',');
        span.title = cover.map(function (h) { return 'Pattern ' + h.n + ': ' + lib.patterns[h.n].title + (h.kind ? ' (' + h.kind + ')' : ''); })
          .filter(function (v, i, arr) { return arr.indexOf(v) === i; }).join('\n');
        span.addEventListener('click', function (e) {
          var ps = (e.currentTarget.dataset.p || '').split(',');
          if (ps[0]) selectPattern(+ps[0], true);
        });
      } else if (inSent && level(result.heat[si])) {
        span.title = 'Sentence heat: ' + LEVEL_NAME[level(result.heat[si])];
      }
      frag.appendChild(span);
    }
    doc.appendChild(frag);
    applySelection();
  }

  function applySelection() {
    var doc = $('doc');
    doc.classList.toggle('filtered', selected !== null);
    doc.querySelectorAll('.seg.hit').forEach(function (el) {
      var ps = (el.dataset.p || '').split(',');
      el.classList.toggle('sel', selected !== null && ps.indexOf(String(selected)) !== -1);
    });
    document.querySelectorAll('.pcard').forEach(function (c) {
      c.classList.toggle('sel', selected !== null && +c.dataset.n === selected);
    });
    $('clear-sel').hidden = selected === null;
  }

  function renderFindings() {
    var box = $('findings');
    box.textContent = '';
    if (!result.summary.length) {
      var e = document.createElement('p');
      e.className = 'empty';
      e.textContent = 'No library patterns were found in this text.';
      box.appendChild(e);
      return;
    }
    var max = result.summary[0].weight || 1;
    result.summary.forEach(function (s) {
      var p = lib.patterns[s.n];
      var card = document.createElement('div');
      card.className = 'pcard';
      card.dataset.n = s.n;

      var head = document.createElement('button');
      head.type = 'button';
      head.className = 'pcard-head';
      var num = document.createElement('span'); num.className = 'pnum'; num.textContent = 'P' + s.n;
      var title = document.createElement('span'); title.className = 'ptitle'; title.textContent = p.title;
      var cov = AntiSlop.COVERAGE[s.n];
      if (cov === 'limited' || cov === 'partial') {
        var tag = document.createElement('span');
        tag.className = 'tag' + (cov === 'limited' ? ' limited' : '');
        tag.textContent = cov === 'limited' ? 'limited detection' : 'partial detection';
        title.appendChild(tag);
      }
      var count = document.createElement('span'); count.className = 'pcount'; count.textContent = s.count + (s.count === 1 ? ' match' : ' matches');
      var bar = document.createElement('span'); bar.className = 'pbar';
      var fill = document.createElement('i'); fill.style.width = Math.max(4, Math.round(s.weight / max * 100)) + '%';
      bar.appendChild(fill);
      head.appendChild(num); head.appendChild(title); head.appendChild(count); head.appendChild(bar);
      head.addEventListener('click', function () { selectPattern(s.n === selected ? null : s.n, true); });
      card.appendChild(head);

      var body = document.createElement('div');
      body.className = 'pbody';
      var chips = document.createElement('div');
      chips.className = 'chips';
      s.examples.forEach(function (ex) {
        var c = document.createElement('span');
        c.className = 'chip';
        c.textContent = '“' + ex.replace(/\s+/g, ' ').trim() + '”';
        chips.appendChild(c);
      });
      body.appendChild(chips);

      var det = document.createElement('details');
      det.className = 'about';
      var sum = document.createElement('summary');
      sum.textContent = 'What the library says about this pattern';
      det.appendChild(sum);
      p.description.slice(0, 2).forEach(function (d) {
        var para = document.createElement('p'); para.textContent = d; det.appendChild(para);
      });
      if (p.guidance && p.guidance.length) {
        var gl = document.createElement('ul');
        p.guidance.slice(0, 6).forEach(function (g) { var li = document.createElement('li'); li.textContent = g; gl.appendChild(li); });
        det.appendChild(gl);
      }
      body.appendChild(det);
      card.appendChild(body);
      box.appendChild(card);
    });
  }

  function jumpTo(i) {
    var el = $('doc').querySelector('.seg[data-s="' + i + '"]');
    if (!el) return;
    el.scrollIntoView({ block: 'center', behavior: 'smooth' });
    var group = $('doc').querySelectorAll('.seg[data-s="' + i + '"]');
    group.forEach(function (g) { g.classList.add('flash'); });
    setTimeout(function () { group.forEach(function (g) { g.classList.remove('flash'); }); }, 1200);
  }

  function selectPattern(n, scroll) {
    selected = n;
    if (n !== null && mode === 'heat') setMode('patterns');
    applySelection();
    if (n !== null && scroll) {
      var first = $('doc').querySelector('.seg.sel');
      if (first) first.scrollIntoView({ block: 'center', behavior: 'smooth' });
    }
  }

  function setMode(m) {
    mode = m;
    $('doc').classList.toggle('view-heat', m === 'heat');
    $('doc').classList.toggle('view-patterns', m === 'patterns');
    $('tab-heat').classList.toggle('on', m === 'heat');
    $('tab-pat').classList.toggle('on', m === 'patterns');
    $('tab-heat').setAttribute('aria-selected', m === 'heat');
    $('tab-pat').setAttribute('aria-selected', m === 'patterns');
  }

  function run() {
    if (!lib) { setStatus('The library is still loading.'); return; }
    text = $('input').value;
    if (!text.trim()) { setStatus('Paste some text first.'); $('results').hidden = true; return; }
    setStatus('');
    selected = null;
    result = AntiSlop.analyze(text, lib, rules);
    $('results').hidden = false;
    renderScore();
    renderStrip();
    renderLegend();
    renderDoc();
    renderFindings();
    applySelection();
    $('results').scrollIntoView({ behavior: 'smooth', block: 'start' });
  }

  function renderHow() {
    var total = Object.keys(lib.patterns).length;
    var body = $('how-body');
    body.textContent = '';
    var items = [
      ['Source of truth', 'The checker reads "' + libSource + '" every time the page loads. Pattern names, descriptions, editorial guidance, phrase lists, vocabulary lists, opener lists and the sentence-length limit all come from that file (' + total + ' patterns right now).'],
      ['Matching', 'Phrases and templates in the library (for example the teaser, filler-transition, hook, disclaimer and vocabulary lists) are turned into matchers. Where the library describes a structure in prose, such as repeated openers, triads, passive voice or long sentences, the checker applies a rule written from that description.'],
      ['Score', 'Each match has a weight (strong hook formulas weigh more than common words like “actually”). Weights are summed per sentence, capped, and divided by text length. The score rises quickly at first and levels off near 100.'],
      ['Heatmap', 'Each sentence is shaded by the combined weight of its matches. The Patterns view underlines the exact matched words instead.'],
      ['Limits', 'Patterns that depend on meaning, such as contextually incongruent wording (3) and incomplete sentences (17), are only partly detectable by rules and are tagged as such. A high score means the text resembles documented patterns, not that an AI wrote it. Human writing triggers these patterns too.'],
      ['Privacy', 'Your text is analysed in this browser tab and is not sent anywhere.']
    ];
    var ul = document.createElement('ul');
    items.forEach(function (it) {
      var li = document.createElement('li');
      var b = document.createElement('strong'); b.textContent = it[0] + '. ';
      li.appendChild(b); li.appendChild(document.createTextNode(it[1]));
      ul.appendChild(li);
    });
    body.appendChild(ul);
  }

  /* ---------------- wiring ---------------- */

  $('analyze').addEventListener('click', run);
  $('sample').addEventListener('click', function () { $('input').value = SAMPLE; updateCount(); run(); });
  $('clear').addEventListener('click', function () {
    $('input').value = ''; updateCount(); $('results').hidden = true; setStatus(''); $('input').focus();
  });
  $('input').addEventListener('input', updateCount);
  $('input').addEventListener('keydown', function (e) { if ((e.ctrlKey || e.metaKey) && e.key === 'Enter') run(); });
  $('input').addEventListener('paste', function () { setTimeout(function () { updateCount(); if (lib && $('input').value.trim().length > 80) run(); }, 0); });
  $('tab-heat').addEventListener('click', function () { setMode('heat'); });
  $('tab-pat').addEventListener('click', function () { setMode('patterns'); });
  $('clear-sel').addEventListener('click', function () { selectPattern(null); });
  $('how').addEventListener('click', function () { var d = $('how-dialog'); if (d.showModal) d.showModal(); else d.setAttribute('open', ''); });

  setStatus('Loading the Anti-Slop library…');
  loadLibrary().then(function (res) {
    lib = AntiSlop.parseLibrary(res.md);
    rules = AntiSlop.buildRules(lib);
    libSource = res.from;
    $('lib-info').textContent = 'Patterns come from ' + res.from + ' (' + lib.count + ' patterns loaded).';
    renderHow();
    setStatus('');
  }).catch(function (err) {
    setStatus('Could not load the Anti-Slop library: ' + err.message);
  });
})();
