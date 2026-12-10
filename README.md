# Anti-Slop

A reference library of AI writing patterns.

Language models trained on very different texts still produce prose that sounds alike. The same phrases, sentence shapes, transitions and openers show up across topics and formats. Anti-Slop documents these patterns, shows how they appear in writing, and notes how they vary between models.

## Read the library

The full library is in [Anti-Slop Library.md](Anti-Slop%20Library.md).

## What it covers

The library currently has 23 patterns:

1. Contrastive parallelism / mirrored contrast
2. Teaser sentences / delayed context
3. Contextually incongruent wording
4. Anthropomorphic AI language
5. Rule-of-three
6. Vagueness
7. Conjunction-led sentence openers
8. Repetitive sentence openings
9. Repetitive vocabulary
10. Punctuation and sentence-length monotony
11. Filler transitions
12. Participial phrase overuse
13. Roundabout framing
14. Overgeneralization
15. Formulaic hooks and openers
16. Conditional negation
17. Incomplete sentence constructions
18. Passive voice and third-person detachment
19. Dramatic disclaimers
20. Conclusions, outros, endings
21. LLM leftovers and context bleeding
22. Mannered prose
23. Postpositive modifiers

It tracks two kinds of patterns: those common across models such as Claude, GPT and Gemini, and those tied to a specific model or version.

## Anti-Slop Checker

[`tool/`](tool/) contains a checker that runs in the browser. Paste your writing and it gives you five tabs:

- **Check:** paste text and run the analysis.
- **Heatmap:** your text shaded by sentence, with an AI pattern score from 0 to 100. Hover a highlighted sentence to see the matched library patterns, the library's explanation and its editing question.
- **Dashboard:** rings and charts for the score, share of sentences flagged, share of text inside patterns, a per-pattern breakdown by percentage, match strength, sentence heat and heat by paragraph.
- **Patterns:** each pattern found, with its matches and the library's guidance.
- **Library:** the full Anti-Slop library, searchable, with a marker on patterns found in your text.

The checker reads `Anti-Slop Library.md` when the page loads. Pattern names, descriptions, guidance, phrase lists, vocabulary lists, opener lists and the sentence-length limit all come from that file, so editing the library changes what the tool looks for. Structures the library describes in prose (repeated openers, triads, passive voice and similar) are checked by rules in `tool/engine.js`. The page's "How detection works" panel lists the limits. Text is analysed in the browser and is not sent anywhere.

To run it, open `tool/index.html`. To publish it, turn on GitHub Pages for the repository and open `/tool/`. If you open the page straight from disk, run `node tool/sync-library.mjs` after editing the library to refresh the bundled copy. `node tool/selftest.js` runs a basic check.

## How to use the library

- Use it to recognise patterns. Don't use it as a list of banned phrases.
- The examples are illustrative. Models can swap in new wording and keep the same underlying construction, so filtering exact phrases won't remove a pattern.
- Most of these constructions are legitimate in human writing. The problem is how often they appear and how predictably they are placed.
- Some patterns include editorial questions to ask while revising. Others only describe the behaviour. This is deliberate, so writers don't trade one formula for another.

## Status

This is a living document. New patterns, variations and model-specific observations will be added as models change.
