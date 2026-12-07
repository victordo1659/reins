FROM programbench/burntsushi_1776_xsv.f430466:task_cleanroom_v6
# Only the apt mirror changes: the image's snapshot.ubuntu.com mirror was down on 2026-12-04, and the harness installs need apt.
# Scoring (programbench eval) uses the untouched image, not this one.
RUN sed -i 's|https://snapshot.ubuntu.com/ubuntu/20260601T000000Z|http://archive.ubuntu.com/ubuntu|g' /etc/apt/sources.list
