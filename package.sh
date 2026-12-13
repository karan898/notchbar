#!/usr/bin/env bash
set -euo pipefail

project_dir="$(cd -- "$(dirname -- "${BASH_SOURCE[0]}")" && pwd)"
uuid="$(python3 -c 'import json,sys; print(json.load(open(sys.argv[1]))["uuid"])' "$project_dir/metadata.json")"
output="$project_dir/${uuid}.zip"
staging_dir="$(mktemp -d)"
trap 'rm -rf "$staging_dir"' EXIT
cp "$project_dir/extension.js" "$project_dir/prefs.js" "$project_dir/metadata.json" "$project_dir/LICENSE" "$staging_dir/"
mkdir -p "$staging_dir/schemas"
cp "$project_dir"/schemas/*.gschema.xml "$staging_dir/schemas/"
cd "$staging_dir"
rm -f "$output"
zip -q -r "$output" .
printf 'Created %s\n' "$output"
