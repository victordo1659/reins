"""HermesSub for ProgramBench: Hermes pulls the `anthropic` Python package from PyPI on its first run, and PyPI is not on the agent allowlist.
So the install step (open network) makes one tiny chat call ("hi"): the package is fetched during setup.
The call uses the real token (a fake key left a bad credential behind that made the real run fail with a 401). The token goes in the exec env only.
The credential file the call writes is deleted after. (Deleting state.db too breaks Hermes: collect.py skips the warm-up session by its start time instead.)

Load: PYTHONPATH=bench/public/harbor:bench/programbench/harbor harbor run -a pb_hermes:PbHermes ...
"""

import os

from hermes_sub import HermesSub

WARM = (
    "(hermes chat -q hi -Q --model claude-sonnet-5-5 --provider anthropic >/tmp/warm.log 2>&1 || true; "
    'tail -3 /tmp/warm.log; rm -f "$HERMES_HOME/auth.json" "$HERMES_HOME/auth.lock")'
)


class PbHermes(HermesSub):
    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        if "&& hermes version" in command:
            command = command.replace("&& hermes version", f"&& hermes version && {WARM}")
            env = {**(env or {}), "CLAUDE_CODE_OAUTH_TOKEN": os.environ["CLAUDE_CODE_OAUTH_TOKEN"]}
        if "hermes sessions export /logs/agent/hermes-session.jsonl" in command:
            # Harbor exports one source (oneshot, else cli); on jq that caught only the warm-up and lost the real run's tokens.
            # Export every session (subagents too: their spend counts); collect.py drops the warm-up by its start time.
            command = 'export PATH="$HOME/.local/bin:$PATH" && (hermes sessions export /logs/agent/hermes-session.jsonl --yes 2>&1 || hermes sessions export /logs/agent/hermes-session.jsonl 2>&1); head -n 1 /logs/agent/hermes-session.jsonl || true'
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)
