#!/bin/sh
# shot.sh <name>: a screenshot of the page into the record.
cd "$WT" && node dev/paseo.ts browser screenshot --filename="$(dirname "$0")/../shots/$1.png" 2>&1 | tail -1
