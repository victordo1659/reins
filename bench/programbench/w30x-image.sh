#!/usr/bin/env bash
# Pre-check: does the xsv image have crates, and does a crate with a dep build with no network (as the agent user).
img=programbench/burntsushi_1776_xsv.f430466:task_cleanroom_v6
docker run --rm --network none --user agent "$img" bash -c '
find /usr/local/cargo/registry -maxdepth 3 | head -20
mkdir -p /tmp/t/src && cd /tmp/t
printf "[package]\nname=\"t\"\nversion=\"0.1.0\"\nedition=\"2021\"\n[dependencies]\ncsv=\"1\"\n" > Cargo.toml
echo "fn main(){}" > src/main.rs
echo "--- build with dep csv, offline:"; cargo build --offline 2>&1 | tail -4
rm Cargo.toml; printf "[package]\nname=\"t\"\nversion=\"0.1.0\"\nedition=\"2021\"\n" > Cargo.toml
echo "--- build, no deps, offline:"; cargo build --offline 2>&1 | tail -3
'
