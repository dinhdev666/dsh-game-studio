#!/usr/bin/env bash
# references-save.sh — upstream helper for recovering images pasted into the upstream runtime.
#
# DSH Game Studio does not read upstream runtime session logs. This helper is kept so the
# upstream-derived prototype workflow can ask for pasted images honestly: it reports that the
# images were not assessed and tells the caller to save them under references/ instead.
#
# Usage: bash .dsh/scripts/references-save.sh <N> [<N> ...] [--root DIR]
# Exit codes: 0 nothing to recover; 3 not assessed (always in DSH).

set -u
LC_ALL=C
export LC_ALL

case "${1:-}" in
  -h|--help) sed -n '2,/^$/p' "$0" | sed 's/^# \{0,1\}//'; exit 0 ;;
esac
printf 'not_assessed\t%s\n' "automatic recovery of pasted images from upstream runtime session logs is not available in DSH; save the image under references/ and add a notes.md line"
exit 3
