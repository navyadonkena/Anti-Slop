/*
 * Anti-Slop engine
 *
 * Reads "Anti-Slop Library.md" (the source of truth), builds detectors from it,
 * scans a text, and returns hits, a per-sentence heat value and an overall score.
 *
 * What comes from the library at load time:
 *   - pattern numbers, titles, descriptions, editorial guidance
 *   - phrase lists and templates (tables, bullets, quoted examples)
 *   - vocabulary lists (Pattern 9), opener lists (Pattern 7), thresholds quoted in the text
 * What is written here as code (and cites the pattern it implements):
 *   - structural checks the library describes in prose (sentence length, repeated openers,
 *     triads, passive voice, etc.) and regex generalisations of the library's formulas.
 *
 * Works in the browser (window.AntiSlop) and in Node (require).
 */
(function (root, factory) {
  if (typeof module === 'object' && module.exports) module.exports = factory();
  else root.AntiSlop = factory();
})(typeof self !== 'undefined' ? self : this, function () {
  'use strict';

  /* ------------------------------------------------------------------ */
  /* Library parsing                                                     */
  /* ------------------------------------------------------------------ */

  function clean(s) {
    return s
      .replace(/\\([\\`*_{}\[\]()#+\-.!|<>])/g, '$1')
      .replace(/\*\*/g, '')
      .replace(/(^|[^\w])\*(?=\S)|(?<=\S)\*(?=[^\w]|$)/g, '$1')
      .replace(/`/g, '')
      .replace(/\s+/g, ' ')
      .trim();
  }

  function splitRow(line) {
    return line
      .trim()
      .replace(/^\|/, '')
      .replace(/\|$/, '')
      .split(/(?<!\\)\|/)
      .map(function (c) { return clean(c); });
  }

  function parseSection(lines) {
    var sec = {
      description: [], guidance: [], alsoKnownAs: '',
      tables: [], bullets: [], labelled: {}, headings: [], subs: []
    };
    var curSub = null;
    var heading = '';
    var lastLabel = '';
    var pendingLabel = null;
    var i = 0;
    while (i < lines.length) {
      var raw = lines[i];
      var line = raw.trim();
      if (!line) { i++; continue; }

      var h = line.match(/^#{1,6}\s*(.+)$/);
      if (h) {
        heading = clean(h[1]); sec.headings.push(heading); pendingLabel = null;
        curSub = { heading: heading, paras: [] }; sec.subs.push(curSub);
        i++; continue;
      }

      if (line.charAt(0) === '|') {
        var tbl = { label: lastLabel, heading: heading, headers: null, rows: [] };
        while (i < lines.length && lines[i].trim().charAt(0) === '|') {
          var cells = splitRow(lines[i]);
          if (!/^[-: ]+$/.test(cells.join('').replace(/\s/g, '')) ) {
            if (!tbl.headers) tbl.headers = cells; else tbl.rows.push(cells);
          }
          i++;
        }
        sec.tables.push(tbl);
        continue;
      }

      var b = line.match(/^[*\-+]\s+(.*)$/);
      if (b) {
        var text = clean(b[1]);
        sec.bullets.push({ text: text, heading: heading });
        if (/editorial|how to identify|recognition cues/i.test(heading + ' ' + lastLabel)) sec.guidance.push(text);
        i++; continue;
      }

      // paragraph (may be a bold label such as **Words:**)
      var plain = clean(line);
      var labelOnly = line.match(/^\*\*(.+?)\*\*\s*$/);
      if (labelOnly) {
        lastLabel = clean(labelOnly[1]);
        pendingLabel = lastLabel.replace(/:$/, '').toLowerCase();
        if (/recognition cues/i.test(lastLabel)) heading = lastLabel;
        i++; continue;
      }
      var aka = plain.match(/^Also known as:\s*(.+)$/i);
      if (aka) { sec.alsoKnownAs = aka[1]; i++; continue; }
      if (pendingLabel) { sec.labelled[pendingLabel] = plain; pendingLabel = null; }
      if (curSub && curSub.paras.length < 2) curSub.paras.push(plain);
      if (/editorial (guidance|guidelines|suggestion)/i.test(heading) && !/^\*/.test(line)) sec.guidance.push(plain);
      if (!sec.tables.length && !sec.bullets.length && !/^#|^\|/.test(line) && sec.description.length < 3) sec.description.push(plain);
      i++;
    }
    return sec;
  }

  function parseLibrary(md) {
    var lines = md.replace(/\r/g, '').split('\n');
    var heads = [];
    for (var i = 0; i < lines.length; i++) {
      var m = lines[i].match(/^\s*(?:#{1,6}\s*)?\*{0,2}\s*Pattern\s+(\d+)\s*:\s*(.+?)\s*\*{0,2}\s*$/);
      if (m) heads.push({ i: i, n: +m[1], title: clean(m[2]) });
    }
    var patterns = {};
    heads.forEach(function (hd, k) {
      var end = k + 1 < heads.length ? heads[k + 1].i : lines.length;
      for (var j = hd.i + 1; j < end; j++) {
        if (/^\s*---\s*$/.test(lines[j]) || /^\s*#{1,2}\s*\**\s*Important notes/i.test(lines[j])) { end = j; break; }
      }
      var sec = parseSection(lines.slice(hd.i + 1, end));
      sec.n = hd.n; sec.title = hd.title;
      patterns[hd.n] = sec;
    });
    var intro = (md.match(/Anti-Slop is an evolving reference library[^\n]*/) || [''])[0];
    return { patterns: patterns, count: heads.length, intro: intro };
  }

  /* ------------------------------------------------------------------ */
  /* Template harvesting (library text -> regex)                         */
  /* ------------------------------------------------------------------ */

  function esc(s) { return s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&'); }
  var WILD = "[^.!?\\n]{1,60}?";
  var LOOSE = ".{0,60}?";

  function splitFragments(cell) {
    var s = cell.replace(/<br\s*\/?>/gi, '\n');
    var quoted = [];
    s.replace(/[“"]([^”"]{2,220})[”"]/g, function (_, q) { quoted.push(q); return _; });
    if (quoted.length) { quoted.forEach(function (q, i) { quoted[i] = q; }); quoted.isQuoted = true; return quoted; }
    var out = [];
    s.split(/\n| \/ /).forEach(function (p) {
      p = p.trim();
      if (!p) return;
      p.split(/(?<=[….?!])\s+(?=[A-Z])|(?<=\b[XYZ])\s+(?=[A-Z])|(?<=[a-z'’)])\s+(?=[A-Z][a-z])/).forEach(function (f) {
        f = f.trim();
        if (f) out.push(f);
      });
    });
    return out;
  }

  function templateToSource(frag) {
    var t = frag.replace(/[’‘]/g, "'").replace(/[“”]/g, '"').trim();
    t = t.replace(/^"+|"+$/g, '').trim();
    var ellipsisEnd = /(\.{3}|…)\s*[.?!]*\s*$/.test(t);
    t = t.replace(/\s*(\.{2,}|…)+\s*[.?!]*\s*$/, '').replace(/[.?!:;,]+$/, '').trim();
    t = t.replace(/\s+\+\s+/g, ' ').replace(/\s+/g, ' ');
    if (!t) return null;
    var pieces = [];
    var literal = 0;
    t.split(' ').forEach(function (tok) {
      if (/^[XYZ]%[,.;:?!]*$/.test(tok)) { pieces.push({ num: true, trail: tok.slice(2) }); return; }
      if (/^[XYZ][,.;:?!]*$/.test(tok)) { pieces.push({ wild: true, trail: tok.slice(1) }); return; }
      if (/^\[[^\]]+\][,.;:?!]*$/.test(tok)) { pieces.push({ word: true, trail: tok.replace(/^\[[^\]]+\]/, '') }); return; }
      if (/^(\.{3}|…)+$/.test(tok)) { pieces.push({ loose: true }); return; }
      var parts = tok.split(/(\.{3}|…)/);
      parts.forEach(function (p) {
        if (!p) return;
        if (/^(\.{3}|…)$/.test(p)) pieces.push({ loose: true });
        else { pieces.push({ lit: p }); literal++; }
      });
    });
    while (pieces.length && (pieces[pieces.length - 1].wild || pieces[pieces.length - 1].loose)) pieces.pop();
    var leadingWild = pieces.length && pieces[0].wild;
    while (pieces.length && (pieces[0].wild || pieces[0].loose)) pieces.shift();
    if (literal < 1) return null;
    var firstLit = pieces.filter(function (p) { return p.lit !== undefined; })[0];
    var src = '';
    pieces.forEach(function (p, idx) {
      var sep = idx ? '\\s+' : '';
      if (p.lit !== undefined) src += sep + esc(p.lit);
      else if (p.wild) src += sep + WILD + esc(p.trail || '');
      else if (p.word) src += sep + "[\\w'-]+" + esc(p.trail || '');
      else if (p.num) src += sep + '[\\d.]+%' + esc(p.trail || '');
      else if (p.loose) src += '\\s*' + LOOSE;
    });
    return {
      src: src, ellipsis: ellipsisEnd, text: frag.trim(), literal: literal, leadingWild: !!leadingWild,
      contraction: !!(firstLit && /'/.test(firstLit.lit))
    };
  }

  function harvestTables(sec, spec) {
    var items = [];
    sec.tables.forEach(function (tbl, ti) {
      if (spec.table && spec.table(tbl, ti) === false) return;
      tbl.rows.forEach(function (row) {
        spec.cols.forEach(function (c) {
          if (row[c] === undefined) return;
          var frs = splitFragments(row[c]);
          frs.forEach(function (f) { items.push({ frag: f, table: tbl, quoted: !!frs.isQuoted }); });
        });
      });
    });
    return items;
  }

  function harvestBullets(sec, headingRe) {
    return sec.bullets
      .filter(function (b) { return !headingRe || headingRe.test(b.heading); })
      .map(function (b) {
        var q = b.text.match(/^[“"](.+?)[”"]\.?$/);
        return { frag: q ? q[1] : b.text };
      });
  }

  /* ------------------------------------------------------------------ */
  /* Text helpers                                                        */
  /* ------------------------------------------------------------------ */

  var ABBREV = /\b(?:e\.g|i\.e|etc|vs|mr|mrs|ms|dr|prof|inc|ltd|no|approx|fig|st)\.$/i;

  function normalise(text) {
    return text.replace(/[’‘]/g, "'").replace(/[“”]/g, '"');
  }

  function wordCount(s) {
    var m = s.match(/[A-Za-z0-9À-ɏ][A-Za-z0-9À-ɏ'’-]*/g);
    return m ? m.length : 0;
  }

  function splitSentences(text) {
    var sentences = [];
    var re = /[^\n]*(?:\n|$)/g;
    var pos = 0, para = 0, section = 0, blank = true;
    var m;
    while (pos < text.length) {
      var nl = text.indexOf('\n', pos);
      var lineEnd = nl === -1 ? text.length : nl;
      var line = text.slice(pos, lineEnd);
      var trimmed = line.trim();
      if (!trimmed) { blank = true; pos = lineEnd + 1; continue; }
      if (blank) { para++; blank = false; }
      var isHeading = /^\s{0,3}#{1,6}\s/.test(line);
      if (isHeading) section++;
      var offset = 0;
      var mk = line.match(/^\s*(?:[-*+•]\s+|\d+[.)]\s+|#{1,6}\s+|>\s+)/);
      if (mk) offset = mk[0].length;
      var body = line.slice(offset);
      var segRe = /[^.!?…]+(?:[.!?…]+["')\]”’]*|$)|[.!?…]+["')\]”’]*/g;
      var segs = [];
      var sm;
      while ((sm = segRe.exec(body))) {
        segs.push({ s: sm.index, e: sm.index + sm[0].length });
      }
      var merged = [];
      segs.forEach(function (sg) {
        var prev = merged[merged.length - 1];
        var textSeg = body.slice(sg.s, sg.e);
        if (prev) {
          var prevText = body.slice(prev.s, prev.e).trim();
          var startsLower = /^\s*[a-z0-9]/.test(textSeg) && !/^\s*[A-Z]/.test(textSeg);
          if (ABBREV.test(prevText) || startsLower || /^\s*["'”’)\]]/.test(textSeg) && prevText.length < 2) {
            prev.e = sg.e; return;
          }
        }
        merged.push({ s: sg.s, e: sg.e });
      });
      merged.forEach(function (sg) {
        var t = body.slice(sg.s, sg.e);
        var lead = t.length - t.replace(/^\s+/, '').length;
        var tr = t.trim();
        if (!tr) return;
        var start = pos + offset + sg.s + lead;
        sentences.push({
          start: start, end: start + tr.length, text: tr,
          words: wordCount(tr), para: para, section: section, heading: isHeading, index: sentences.length
        });
      });
      pos = lineEnd + 1;
    }
    return sentences;
  }

  /* ------------------------------------------------------------------ */
  /* Weights, coverage                                                   */
  /* ------------------------------------------------------------------ */

  // How well each pattern can be detected by rules (honest labels shown in the UI).
  var COVERAGE = {
    1: 'good', 2: 'good', 3: 'limited', 4: 'partial', 5: 'partial', 6: 'partial', 7: 'good', 8: 'good',
    9: 'good', 10: 'good', 11: 'good', 12: 'good', 13: 'good', 14: 'good', 15: 'good', 16: 'partial',
    17: 'limited', 18: 'partial', 19: 'good', 20: 'partial', 21: 'good', 22: 'partial', 23: 'partial'
  };

  // Words in the Pattern 9 list that are also ordinary, high-frequency English.
  // The library says frequency is the issue, so these count at a low weight.
  var COMMON_VOCAB = [
    'actually', 'tell', 'real', 'fits', 'sits', 'gap', 'layer', 'explore', 'discover', 'imagine', 'remember',
    'dynamic', 'rapid', 'rapidly', 'evolving', 'transform', 'navigate', 'harmony', 'climate', 'canvas', 'journey',
    'fabric', 'terrain', 'venture', 'decode', 'quietly', 'timeless', 'reshape', 'traverse', 'pitfalls', 'weave', 'embrace'
  ];

  function stemRegex(word) {
    var w = word.toLowerCase();
    if (/\s|-/.test(w)) return esc(w).replace(/\\-/g, '[- ]');
    if (/e$/.test(w)) return esc(w.slice(0, -1)) + '(?:e|es|ed|ing|ely)';
    if (/y$/.test(w)) return esc(w.slice(0, -1)) + '(?:y|ies|ied|ying)';
    return esc(w) + '(?:s|es|ed|ing|ly)?';
  }

  /* ------------------------------------------------------------------ */
  /* Detector construction                                               */
  /* ------------------------------------------------------------------ */

  function buildRules(lib) {
    var P = lib.patterns;
    var tpl = []; // {n, src, w, anchor: 'any'|'start'|'whole', lastParaOnly, label}
    var vocab = []; // {n, re, w, label}
    var openers = [];

    function addTemplates(n, items, o) {
      items.forEach(function (it) {
        var t = templateToSource(it.frag);
        if (!t) return;
        var w = typeof o.w === 'function' ? o.w(it) : o.w;
        var anchor = typeof o.anchor === 'function' ? o.anchor(it, t) : (o.anchor || 'any');
        // Short fragments such as "The real" or "It needs" would match ordinary prose.
        var need = anchor === 'whole' ? 1 : anchor === 'start' ? 2 : (t.contraction ? 2 : 3);
        if (t.leadingWild) need += 1;
        if (t.literal < need) return;
        tpl.push({ n: n, src: t.src, w: w, anchor: anchor, lastParaOnly: !!o.lastParaOnly, text: t.text, prefix: t.ellipsis });
      });
    }

    if (P[2]) addTemplates(2, harvestTables(P[2], { cols: [0, 1] }), { w: function (it) { var t = templateToSource(it.frag); return t && t.literal <= 3 ? 0.9 : 1.5; } });
    if (P[3]) addTemplates(3, harvestTables(P[3], { cols: [0] }).filter(function (x) { return x.table.headers && /expression/i.test(x.table.headers[0]); }), { w: 0.8 });
    if (P[6]) addTemplates(6, harvestTables(P[6], { cols: [0] }).filter(function (x) { return /^["“]/.test(x.frag) || true; }), { w: 0.8 });
    if (P[11]) addTemplates(11, harvestBullets(P[11], /example/i), {
      w: 1.2, anchor: function (it, t) { return t.ellipsis ? 'start' : 'whole'; }
    });
    if (P[14]) addTemplates(14, harvestBullets(P[14]), { w: 1.0 });
    if (P[15]) {
      addTemplates(15, harvestTables(P[15], { cols: [1] }), {
        anchor: 'start',
        w: function (it) { return /context-dependent/i.test(it.table.label) ? 0.5 : 2.0; }
      });
      addTemplates(15, harvestBullets(P[15], /other variations/i), { anchor: 'start', w: 1.2 });
    }
    if (P[19]) addTemplates(19, harvestTables(P[19], { cols: [1] }), { w: 1.0 });
    if (P[20]) addTemplates(20, harvestTables(P[20], { cols: [1] }).filter(function (x) { return x.quoted; }), { w: 1.3, lastParaOnly: true, anchor: 'start' });
    if (P[21]) addTemplates(21, harvestTables(P[21], { cols: [2] }), { w: 1.6 });

    // Pattern 9: vocabulary lists
    if (P[9]) {
      var lab = P[9].labelled;
      var pick = function (key) {
        var k = Object.keys(lab).filter(function (x) { return x.indexOf(key) === 0; })[0];
        return k ? lab[k] : '';
      };
      var words = pick('words').replace(/\.$/, '').split(/,\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
      var metaphors = pick('metaphorical').replace(/\.$/, '').split(/,\s*/).map(function (s) { return s.trim(); }).filter(Boolean);
      var phrases = pick('recurring').split(/,\s*(?=[A-Z\[])/).map(function (s) { return s.trim(); }).filter(Boolean);
      words.forEach(function (w) {
        var common = COMMON_VOCAB.indexOf(w.toLowerCase()) !== -1;
        vocab.push({ n: 9, re: new RegExp('\\b' + stemRegex(w) + '\\b', 'gi'), w: common ? 0.25 : 1.0, label: w });
      });
      metaphors.forEach(function (w) {
        var common = COMMON_VOCAB.indexOf(w.toLowerCase()) !== -1;
        vocab.push({ n: 9, re: new RegExp('\\b' + stemRegex(w) + '\\b', 'gi'), w: common ? 0.25 : 0.8, label: w });
      });
      phrases.forEach(function (ph) {
        var frag = ph.replace(/\[Topic\]/g, 'X').replace(/\[Noun\]/gi, '[n]').replace(/\[adjective\]/gi, '[a]');
        var t = templateToSource(frag.replace(/\?$/, ''));
        if (!t) return;
        var src = t.src.replace(/\[\\w'-\]\+/g, "[\\w'-]+");
        tpl.push({ n: 9, src: src, w: 0.9, anchor: 'any', text: ph, prefix: false });
      });
    }

    // Pattern 7: opener list from the table
    if (P[7] && P[7].tables[0]) {
      P[7].tables[0].rows.forEach(function (r) { if (r[0]) openers.push(r[0].replace(/[’]/g, "'")); });
      openers.sort(function (a, b) { return b.length - a.length; });
    }

    // Pattern 12: participle words from bullets like "..., enabling..."
    var participles = [];
    if (P[12]) {
      P[12].bullets.forEach(function (b) {
        var m = b.text.match(/^\.{3}, ([a-z ]+?)\.{3}$/i) || b.text.match(/^…, ([a-z ]+?)…$/i);
        if (m) participles.push(m[1].trim());
      });
    }

    // Pattern 4 verbs from the table (first verb after the subject in each example)
    // Thresholds stated in prose.
    var lengthLimit = 25; // "Break sentences exceeding 25–30 words"
    if (P[10]) {
      var all = P[10].bullets.map(function (b) { return b.text; }).join(' ');
      var lm = all.match(/exceeding (\d+)[–-](\d+) words/);
      if (lm) lengthLimit = +lm[1];
    }

    return { tpl: tpl, vocab: vocab, openers: openers, participles: participles, lengthLimit: lengthLimit };
  }

  /* ------------------------------------------------------------------ */
  /* Analysis                                                            */
  /* ------------------------------------------------------------------ */

  function analyze(text, lib, rules) {
    rules = rules || buildRules(lib);
    var norm = normalise(text);
    var sents = splitSentences(text);
    var hits = [];
    var totalWords = wordCount(text);
    var lastPara = sents.length ? sents[sents.length - 1].para : 0;

    function add(n, start, end, w, label, kind) {
      if (end <= start) return;
      hits.push({ n: n, start: start, end: end, w: w, label: text.slice(start, end), kind: kind || '' });
    }
    function scan(n, re, w, kind, filter) {
      re.lastIndex = 0;
      var m;
      while ((m = re.exec(norm))) {
        if (m[0].length === 0) { re.lastIndex++; continue; }
        if (filter && !filter(m)) continue;
        add(n, m.index, m.index + m[0].length, w, null, kind);
      }
    }
    var G = function (src, f) { return new RegExp(src, f || 'gi'); };

    var bodySents = sents.filter(function (s) { return !s.heading; });

    /* Library-harvested templates */
    rules.tpl.forEach(function (t) {
      if (t.lastParaOnly) {
        bodySents.filter(function (s) { return s.para === lastPara && totalWords > 80; }).forEach(function (s) {
          var m = new RegExp('^' + t.src, 'i').exec(norm.slice(s.start, s.end));
          if (m) add(t.n, s.start, s.start + m[0].length, t.w, null, 'phrase');
        });
        return;
      }
      if (t.anchor === 'any') {
        var re;
        try { re = new RegExp('\\b' + t.src + (/\w$/.test(t.src) ? '\\b' : ''), 'gi'); } catch (e) { return; }
        scan(t.n, re, t.w, 'phrase');
      } else {
        var rs;
        try { rs = new RegExp(t.anchor === 'whole' ? '^' + t.src + '\\W*$' : '^' + t.src, 'i'); } catch (e) { return; }
        bodySents.forEach(function (s) {
          var seg = norm.slice(s.start, s.end);
          var m = rs.exec(seg);
          if (m) add(t.n, s.start, s.start + (t.anchor === 'whole' ? seg.length : m[0].length), t.w, null, 'phrase');
        });
      }
    });

    /* Pattern 9 vocabulary */
    rules.vocab.forEach(function (v) { scan(9, v.re, v.w, 'vocab'); });

    /* Pattern 1: contrastive parallelism (formulas in the library table) */
    var beForm = "(?:it|this|that|they|we|you|these)(?:'s|'re| is| are)?";
    scan(1, G('\\b' + beForm + " (?:not|isn't|aren't|wasn't)\\b[^.!?\\n]{1,90}?[.;—–]\\s*" + "(?:it|this|that|they|we|you|these)(?:'s|'re| is| are)\\b"), 1.1, 'contrast');
    scan(1, G("\\b(?:isn't|is not|aren't|are not)\\s+(?:just |only |merely )?(?:about )?[^.!?\\n]{1,60}?[.,;]\\s*(?:it'?s|it is|they'?re|this is)\\b"), 1.1, 'contrast');
    scan(1, G('\\bnot (?:just |only |merely |simply )?[^.!?\\n,;]{1,60}?,? but (?:also )?'), 1.0, 'contrast');
    scan(1, G('\\b(?:rather than|instead of)\\b'), 0.4, 'contrast');
    bodySents.forEach(function (s) {
      if (/^[^,.!?]{2,40}, not (?:just |only )?[^,.!?]{2,40}[.!?]?$/i.test(norm.slice(s.start, s.end)) && s.words <= 9) {
        add(1, s.start, s.end, 1.0, null, 'contrast');
      }
    });

    /* Pattern 4: anthropomorphic AI language (verbs from the library table) */
    scan(4, G("\\b(?:AI|the AI|(?:the )?(?:models?|system|tool|platform|dashboard|software|algorithm|assistant|chatbot|LLMs?))\\s+(?:never |always |really |truly )?(?:understands?|sees?|looks? at|tells?|explains?|remembers?|forgets?|decides?|chooses?|knows?|thinks?|learns?)\\b"), 0.9, 'anthropomorphic');

    /* Pattern 5: rule of three */
    var covered = [];
    function isCovered(a, b) { return covered.some(function (c) { return a < c[1] && b > c[0]; }); }
    var item = "[A-Za-z][A-Za-z-]*(?: [A-Za-z][A-Za-z-]*){0,2}";
    var re4 = G('(?:' + item + ', ){3,}(?:and|or) ' + item);
    var m4;
    while ((m4 = re4.exec(norm))) {
      if (m4[0].length < 70) { add(5, m4.index, m4.index + m4[0].length, 1.0, null, 'exhaustive list'); covered.push([m4.index, m4.index + m4[0].length]); }
    }
    var re3 = G('\\b(' + item + '), (' + item + '),? (?:and|or) (' + item + ')\\b');
    var m3;
    while ((m3 = re3.exec(norm))) {
      if (m3[0].length > 64) { re3.lastIndex = m3.index + 1; continue; }
      if (isCovered(m3.index, m3.index + m3[0].length)) continue;
      add(5, m3.index, m3.index + m3[0].length, 0.7, null, 'triad');
    }
    scan(5, G('\\bno [^.!?\\n]{1,25}[.,]\\s*no [^.!?\\n]{1,25}[.,]\\s*(?:just|only) [^.!?\\n]{1,30}'), 1.2, 'negation triad');
    scan(5, G('\\bfrom [a-z]+(?: [a-z]+)? to [a-z]+(?: [a-z]+)?(?: to [a-z]+(?: [a-z]+)?)?\\b'), 0.4, 'range sweep', function (m) {
      return !/^from (?:time|day|week|month|year|left|top|start|beginning|here|there)\b/i.test(m[0]);
    });
    for (var si = 0; si + 2 < bodySents.length; si++) {
      var a = bodySents[si], b = bodySents[si + 1], c = bodySents[si + 2];
      if (a.para === b.para && b.para === c.para && a.words <= 7 && b.words <= 7 && c.words <= 7 && a.words >= 2 && b.words >= 2 && c.words >= 2) {
        add(5, a.start, c.end, 1.0, null, 'sentence triad');
        si += 2;
      }
    }

    /* Pattern 6: vague evaluation / referents */
    scan(6, G('\\b(?:a |an |the |is |are )?(?:more |much |far )?(?:better|effective|meaningful|valuable|significant|worthwhile)\\s+(?:solution|approach|way|option|choice|outcome|results?|impact|difference|experience)\\b'), 0.7, 'vague evaluation');
    scan(6, G('\\bworth (?:it|the (?:effort|time|investment))\\b'), 0.7, 'vague evaluation');
    scan(6, G('\\b(?:the good ones|the right one|most of (?:these|those|them))\\b'), 0.8, 'vague referent');

    /* Pattern 7: conjunction-led openers (counted only when repeated) */
    if (rules.openers.length) {
      var oRe = new RegExp('^(' + rules.openers.map(esc).join('|') + ')\\b', 'i');
      var seen = {};
      var list = [];
      bodySents.forEach(function (s) {
        var m = oRe.exec(norm.slice(s.start, s.end));
        if (m) { var k = m[1].toLowerCase(); (seen[k] = seen[k] || []).push({ s: s, len: m[0].length }); }
      });
      Object.keys(seen).forEach(function (k) {
        if (seen[k].length >= 2) seen[k].forEach(function (o) { add(7, o.s.start, o.s.start + o.len, 0.4, null, 'opener'); });
      });
    }

    /* Pattern 8: repetitive sentence openings */
    var first = function (s) { var m = /^[^\w]*([A-Za-z']+)/.exec(norm.slice(s.start, s.end)); return m ? m[1].toLowerCase() : ''; };
    var firstLen = function (s) { var m = /^[^\w]*([A-Za-z']+)/.exec(text.slice(s.start, s.end)); return m ? m[0].length : 0; };
    var firstTwo = function (s) { var m = /^[^\w]*([A-Za-z']+\s+[A-Za-z']+)/.exec(norm.slice(s.start, s.end)); return m ? m[1].toLowerCase() : ''; };
    var flagged8 = {};
    for (var r = 0; r < bodySents.length;) {
      var run = [bodySents[r]];
      while (r + run.length < bodySents.length) {
        var nx = bodySents[r + run.length];
        if (nx.para === run[0].para && first(nx) && first(nx) === first(run[0])) run.push(nx); else break;
      }
      if (run.length >= 3 || (run.length >= 2 && /^(this|most|by|for|if|when|with|many|each)$/.test(first(run[0])))) {
        run.forEach(function (s) { add(8, s.start, s.start + firstLen(s), 0.6, null, 'repeated opener'); flagged8[s.index] = true; });
      }
      r += run.length;
    }
    var sectionCount = {};
    bodySents.forEach(function (s) {
      var f = first(s);
      if (/^(most|this|by|for)$/.test(f)) {
        var key = s.section + ':' + f;
        sectionCount[key] = (sectionCount[key] || 0) + 1;
        if (sectionCount[key] > 1 && !flagged8[s.index]) { add(8, s.start, s.start + firstLen(s), 0.5, null, 'repeated opener'); flagged8[s.index] = true; }
      }
    });
    var twoCount = {};
    bodySents.forEach(function (s) {
      var f = firstTwo(s);
      if (!f) return;
      twoCount[f] = (twoCount[f] || 0) + 1;
      if (twoCount[f] > 2 && !flagged8[s.index]) { add(8, s.start, s.start + Math.min(s.end - s.start, f.length), 0.4, null, 'repeated opener'); flagged8[s.index] = true; }
    });
    for (var q = 0; q + 3 < bodySents.length; q++) {
      var grp = bodySents.slice(q, q + 4);
      if (grp.every(function (g) { return g.para === grp[0].para && g.words >= 10 && g.words <= 30; })) {
        var ws = grp.map(function (g) { return g.words; });
        if (Math.max.apply(null, ws) - Math.min.apply(null, ws) <= 3) {
          add(8, grp[0].start, grp[3].end, 0.6, null, 'length monotony');
          q += 3;
        }
      }
    }

    /* Pattern 10: colons, semicolons, over-long sentences */
    bodySents.forEach(function (s) {
      var seg = norm.slice(s.start, s.end);
      var cm;
      var cre = /(\w):\s+(?=\S)/g;
      while ((cm = cre.exec(seg))) {
        var before = seg.slice(0, cm.index + 1);
        if (/\d$/.test(before) && /^\d/.test(seg.slice(cm.index + 2))) continue;
        if (/https?$/i.test(before)) continue;
        if (wordCount(before) <= 3 && cm.index < 28) continue; // short label ("Note: ...")
        add(10, s.start + cm.index + 1, s.start + cm.index + 2, 0.5, null, 'colon');
      }
      var sc = seg.indexOf(';');
      while (sc !== -1) { add(10, s.start + sc, s.start + sc + 1, 0.5, null, 'semicolon'); sc = seg.indexOf(';', sc + 1); }
      if (s.words > rules.lengthLimit) add(10, s.start, s.end, s.words > 30 ? 1.0 : 0.7, null, 'long sentence (' + s.words + ' words)');
    });

    /* Pattern 12: participial add-ons */
    if (rules.participles.length) {
      scan(12, G(',\\s+(?:' + rules.participles.map(esc).join('|') + ')\\b'), 0.5, 'participle');
    }
    scan(12, G('\\bwhile (?:also )?\\w+ing\\b'), 0.5, 'participle');

    /* Pattern 13: roundabout framing (formulas in the library table) */
    [
      "\\b(?:is|are|was|were) where\\b", "\\b(?:is|are|was|were) why\\b", '\\bthe reason behind\\b',
      "\\bthis is (?:what makes|how|why)\\b", "\\bthat'?s (?:what sets|where|why|how)\\b",
      '\\bserves as a way to\\b', '\\bwhat (?:this|that) means is\\b', '\\bwhat matters is\\b'
    ].forEach(function (src) { scan(13, G(src), 0.8, 'framing'); });

    /* Pattern 16: conditional negation */
    bodySents.forEach(function (s) {
      var seg = norm.slice(s.start, s.end);
      var m = /^(?:do not|don't|never|not every|not all|no single|we don't|we do not)\b/i.exec(seg) ||
        /^without\b[^,]{3,60},/i.exec(seg) ||
        /^(?:unless|if)\b[^,]{3,60}\b(?:isn't|is not|aren't|are not|does not|doesn't|don't)\b/i.exec(seg);
      if (m) add(16, s.start, s.start + m[0].length, 0.6, null, 'negation');
    });
    scan(16, G("\\b(?:doesn't|does not) mean\\b"), 0.6, 'negation');

    /* Pattern 17: incomplete constructions */
    bodySents.forEach(function (s) {
      var seg = norm.slice(s.start, s.end);
      var w = s.words;
      if (/^[A-Z][a-z]+ing\b/.test(seg) && w <= 14 && !/^\w+ing\b[^,]{0,40}\b(?:is|are|was|were|can|will|has|have|means|helps|makes|allows)\b/i.test(seg)) {
        add(17, s.start, s.end, 0.5, null, 'missing subject');
      } else if (/^(?:Requires|Helps|Allows|Enables|Provides|Ensures|Offers|Can (?:improve|help|reduce))\b/.test(seg) && w <= 14) {
        add(17, s.start, s.end, 0.5, null, 'missing subject');
      } else if (/^(?:Because|While|Although|Though|Since|If|When|Whereas|Unless)\b/.test(seg) && seg.indexOf(',') === -1 && w <= 14) {
        add(17, s.start, s.end, 0.5, null, 'dependent clause alone');
      } else if (/^(?:This|That|It)\s+(?:also\s+)?(?:makes|creates|affects|means|changes|helps|allows|gives|shows)\b/.test(seg) && w <= 9) {
        add(17, s.start, s.end, 0.5, null, 'missing context');
      } else if (/^The same applies\b/i.test(seg)) {
        add(17, s.start, s.end, 0.5, null, 'missing context');
      }
    });

    /* Pattern 18: passive voice, third-person detachment */
    var notParticiple = /^(?:need|seed|speed|feed|bleed|breed|hundred|red|bed|shed|wed|fed|tired|excited|interested|concerned|pleased|worried|supposed|bored|surprised|scared|blessed|indeed|embed|proceed|succeed|exceed|agreed)$/i;
    scan(18, G("\\b(?:is|are|was|were|be|been|being|gets?|got)\\s+(?:\\w+ly\\s+)?(\\w{3,}ed|known|made|done|built|given|shown|seen|taken|found|held|kept|written|chosen|driven|broken|sent|told|begun)\\b"), 0.35, 'passive voice', function (m) {
      return !notParticiple.test(m[1]);
    });
    scan(18, G('\\b(?:Businesses|Users|Teams|Organi[sz]ations|Companies|Customers|Marketers|Developers|Employees|Managers) (?:can|should|need to|must|may|will)\\b'), 0.45, 'third-person');
    scan(18, G('\\bThe (?:platform|solution|software|tool|product|system) (?:helps|enables|provides|allows)\\b'), 0.45, 'third-person');

    /* Pattern 19: dramatic disclaimers (generalising the table) */
    scan(19, G("\\bit'?s (?:important|crucial|essential|vital|worth) (?:to |noting|remembering)\\w*"), 1.0, 'disclaimer');
    scan(19, G('\\bkeep in mind that\\b'), 1.0, 'disclaimer');

    /* Pattern 20: conclusions, generalised */
    bodySents.filter(function (s) { return s.para === lastPara && totalWords > 80; }).forEach(function (s) {
      var m = /^(?:ultimately|in the end|looking ahead|as (?:we|the industry|technology|the world) (?:move|continues?|evolves?)\b|the future (?:looks|is) bright|the possibilities are endless|one thing (?:remains|is) clear|the (?:key )?takeaway is|the lesson (?:is|here))/i.exec(norm.slice(s.start, s.end));
      if (m) add(20, s.start, s.start + m[0].length, 1.3, null, 'conclusion');
    });

    /* Pattern 21: instruction and context leftovers, generalised */
    [
      '\\bbased on (?:the )?(?:information|details|data|sources|documentation|context)(?: (?:provided|available|supplied|shared|reviewed))?',
      "\\baccording to the (?:details|information|data) (?:that )?you (?:shared|provided|gave)",
      "\\bas (?:requested|instructed|you asked)\\b", '\\bfrom the sources reviewed\\b',
      '\\bthe following (?:points|section|list) (?:highlights?|covers?|outlines?)\\b', '\\busing the above\\b'
    ].forEach(function (src) { scan(21, G(src), 1.6, 'leftover'); });

    /* Pattern 22: mannered prose (idioms taken from the library's examples) */
    [
      'bedrock of', 'another lever', 'safety net', 'guesswork out of', 'heavy lifting', 'room to man(?:o|oe)uvre', 'room to maneuver',
      'paints? a (?:different )?picture', 'painted a (?:different )?picture', 'out in the cold', 'shockwaves', 'snowball into', 'springboard',
      'seamless pathway', 'robust engine', 'starting line', 'finish line', 'lays? the groundwork', 'opens? the door', 'spread its wings'
    ].forEach(function (src) { scan(22, G('\\b' + src + '\\b'), 1.0, 'idiom'); });

    /* Pattern 23: postpositive modifiers */
    bodySents.forEach(function (s) {
      var seg = norm.slice(s.start, s.end);
      if (s.words >= 3 && s.words <= 10 && (seg.match(/,/g) || []).length === 1 &&
        /^(?:The|A|An|One|Two|Three|Four|Five|\d+)\b[^,]{2,40}, [^,]{3,40}[.!]?$/.test(seg) &&
        !/\b(?:is|are|was|were|has|have|had|can|will|would|should|do|does|did|says?|said|go|goes|went|made|makes?)\b/i.test(seg)) {
        add(23, s.start, s.end, 0.8, null, 'postpositive');
      }
    });

    /* ---- de-duplicate identical spans from the same pattern ---- */
    hits.sort(function (x, y) { return x.start - y.start || y.w - x.w; });
    var uniq = [];
    hits.forEach(function (h) {
      var dup = uniq.some(function (u) { return u.n === h.n && u.start < h.end && u.end > h.start && (u.end - u.start) >= (h.end - h.start) * 0.5 && (h.end - h.start) >= (u.end - u.start) * 0.5; });
      if (!dup) uniq.push(h);
    });
    hits = uniq;

    /* ---- sentence mapping, clusters, heat ---- */
    function sentenceAt(pos) {
      var lo = 0, hi = sents.length - 1, ans = -1;
      while (lo <= hi) {
        var mid = (lo + hi) >> 1;
        if (sents[mid].start <= pos) { ans = mid; lo = mid + 1; } else hi = mid - 1;
      }
      return ans;
    }
    hits.forEach(function (h) { h.sentence = sentenceAt(h.start); });

    // overlapping hits from different patterns count once (max + a quarter of the rest)
    var clusters = [];
    hits.forEach(function (h) {
      var last = clusters[clusters.length - 1];
      if (last && h.start < last.end) { last.items.push(h); last.end = Math.max(last.end, h.end); }
      else clusters.push({ start: h.start, end: h.end, items: [h] });
    });
    var heat = sents.map(function () { return 0; });
    clusters.forEach(function (c) {
      var ws = c.items.map(function (i) { return i.w; }).sort(function (a, b) { return b - a; });
      var eff = ws[0] + 0.25 * ws.slice(1).reduce(function (a, b) { return a + b; }, 0);
      c.items.forEach(function (i) { i.eff = i.w * (eff / c.items.reduce(function (a, b) { return a + b.w; }, 0)); });
      // a match spanning several sentences (a sentence triad, length monotony) shades each of them
      var first = c.items[0].sentence;
      var lastIdx = sentenceAt(Math.max(c.start, c.end - 1));
      if (first >= 0) {
        var span = Math.max(1, lastIdx - first + 1);
        for (var q2 = first; q2 < first + span && q2 < heat.length; q2++) heat[q2] += eff / span;
      }
    });
    var CAP = 3;
    var heatCapped = heat.map(function (h) { return Math.min(h, CAP); });
    var weighted = heatCapped.reduce(function (a, b) { return a + b; }, 0);
    var density = weighted / Math.max(totalWords, 60) * 100;
    var score = Math.round(100 * (1 - Math.exp(-density / 14)));

    /* ---- per-pattern summary ---- */
    var byPattern = {};
    hits.forEach(function (h) {
      var e = byPattern[h.n] = byPattern[h.n] || { n: h.n, count: 0, weight: 0, examples: [], kinds: {} };
      e.count++; e.weight += h.eff || h.w;
      if (e.examples.length < 4 && e.examples.indexOf(h.label) === -1) e.examples.push(h.label);
      if (h.kind) e.kinds[h.kind] = (e.kinds[h.kind] || 0) + 1;
    });
    var summary = Object.keys(byPattern).map(function (k) { return byPattern[k]; }).sort(function (a, b) { return b.weight - a.weight; });

    return {
      score: score, density: density, words: totalWords,
      sentences: sents, heat: heatCapped, hits: hits, summary: summary,
      patternsFound: summary.length
    };
  }

  function scoreLabel(score) {
    if (score < 15) return 'Few signals';
    if (score < 35) return 'Some signals';
    if (score < 55) return 'Noticeable';
    if (score < 75) return 'Heavy';
    return 'Very heavy';
  }

  return { parseLibrary: parseLibrary, buildRules: buildRules, analyze: analyze, splitSentences: splitSentences, scoreLabel: scoreLabel, COVERAGE: COVERAGE };
});
