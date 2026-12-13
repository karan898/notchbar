#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
uuid="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$project_dir/metadata.json")"
output="$project_dir/${uuid}.zip"
cd "$project_dir"
zip -q -r "$output" extension.js prefs.js metadata.json LICENSE README.md FEATURES.md schemas
printf 'Created %s\n' "$output"
