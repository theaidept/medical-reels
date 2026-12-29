#!/bin/sh
# Rebuilds the samples and every export, using two parallel jobs.
set -e
cd "$(dirname "$0")/.."
node scripts/make-samples.mjs
(LOG=t1.json node scripts/render.mjs vertical-speech:explainer vertical-speech:myth-or-fact vertical-speech:quick-tips wide-speech:explainer) & a=$!
(LOG=t2.json node scripts/render.mjs vertical-speech:step-by-step vertical-speech:question-answer wide-speech:quick-tips vertical-silent:step-by-step vertical-silent:myth-or-fact) & b=$!
wait $a; wait $b
