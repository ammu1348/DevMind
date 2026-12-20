# DevMind V2 Phase 6 pilot v4 (5 prompts)

API estimate: historical OFF about 10 calls, v2-static ON about 15,
v2-combined ON about 15. Pilot total about 40 Gemini calls.
Do not rerun a finished mode without approval.

Run from DevMind\server (TEST window), one mode at a time:
  node eval/run_eval.js --mode=historical --fixer=off --limit=5
  node eval/run_eval.js --mode=v2-static --fixer=on --limit=5
  node eval/run_eval.js --mode=v2-combined --fixer=on --limit=5
  node eval/aggregate.js

Results: eval-pilot-historical-off.json, eval-pilot-v2-static-on.json,
eval-pilot-v2-combined-on.json, then eval-comparison.json.
Historical result files are never overwritten.
Browser runtime/functional execution stays offline/local, never on Render.
