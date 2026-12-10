// Run with: node tool/selftest.js
const fs = require('fs');
const path = require('path');
const assert = require('assert');
const E = require('./engine.js');

const lib = E.parseLibrary(fs.readFileSync(path.join(__dirname, '..', 'Anti-Slop Library.md'), 'utf8'));
const rules = E.buildRules(lib);

assert(lib.count >= 23, 'expected at least 23 patterns, got ' + lib.count);
for (let n = 1; n <= lib.count; n++) assert(lib.patterns[n] && lib.patterns[n].title, 'missing pattern ' + n);

const ai = "In today's rapidly evolving landscape, businesses need to leverage automation. Here's the thing: it isn't just about saving time. It's about unlocking potential. Based on the information provided, the platform serves as a way to reduce manual work. Ultimately, success comes down to embracing change. The future looks bright.";
const human = "I spent most of last Saturday fixing the garden fence. One panel had rotted at the base, so I replaced the post. My neighbour told me I was using too much water. He was right, and the first batch slumped.";

const a = E.analyze(ai, lib, rules);
const h = E.analyze(human, lib, rules);
assert(a.score > 50, 'AI-style sample should score high, got ' + a.score);
assert(h.score < 20, 'plain human sample should score low, got ' + h.score);
assert(a.score > h.score + 30);
a.hits.forEach(x => assert(x.start >= 0 && x.end <= ai.length && x.end > x.start, 'bad hit span'));
console.log('ok: ' + lib.count + ' patterns, AI sample ' + a.score + ', human sample ' + h.score);
