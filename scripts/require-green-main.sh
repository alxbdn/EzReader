#!/usr/bin/env bash
set -euo pipefail
commit="$1"
results="$(gh api "repos/${GITHUB_REPOSITORY}/actions/workflows/main.yml/runs?head_sha=${commit}&per_page=20" \
  --jq '[.workflow_runs[] | .conclusion // .status] | join(" ")')"
if [[ " $results " == *" success "* ]]; then
  echo "Every test of main is green on ${commit}"
  exit 0
fi
echo "::error::The Main workflow is not green on ${commit} (${results:-it did not run}). Wait for it or repair it, then start again."
exit 1
