#!/bin/bash
# Not the score. Packs the agent's repo for `programbench eval` (run on the host by run.sh); lands in <trial>/verifier/.
# The reference ./executable and any binary the agent built are left out; eval rebuilds from compile.sh.
mkdir -p /logs/verifier
tar -czf /logs/verifier/submission.tar.gz --exclude=./executable -C /workspace . \
  && echo 1 > /logs/verifier/reward.txt || echo 0 > /logs/verifier/reward.txt
ls -la /logs/verifier
