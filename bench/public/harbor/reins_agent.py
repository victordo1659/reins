"""Harbor agent for Reins (headless `reins ask`), on the Claude subscription.

Load: PYTHONPATH=bench/public/harbor harbor run -a reins_agent:ReinsAgent ...
Needs bench/public/dist/reins-ai-*.tgz (node bench/public/bundle.mjs) and
CLAUDE_CODE_OAUTH_TOKEN in the host env. The token goes in the exec env only.
"""

import os
import tempfile
from pathlib import Path
from typing import override

from harbor.agents.installed.base import BaseInstalledAgent, with_prompt_template
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

NODE = "22.23.4"
NODE_SHA256 = "b8492284c76a54baf58d61668dd0e41ee0fc98adabf9503d30f05d08f55b4406"
# Top-level folders: Reins refuses a work folder that holds its home.
BENCH = "/reins-bench"
ENV_PATH = f'export PATH="{BENCH}/node/bin:{BENCH}/npm/bin:$PATH"'
LOGS = "/logs/agent"
PROMPT = "/tmp/reins-prompt.txt"


class ReinsAgent(BaseInstalledAgent):
    WORKDIR = "/app"

    @staticmethod
    @override
    def name() -> str:
        return "reins"

    @override
    def get_version_command(self) -> str | None:
        return f"{ENV_PATH}; reins --version"

    def _tgz(self) -> Path:
        found = sorted((Path(__file__).parent.parent / "dist").glob("reins-ai-*.tgz"))
        if len(found) != 1:
            raise RuntimeError("Need exactly one bench/public/dist/reins-ai-*.tgz (run bundle.mjs).")
        return found[0]

    @override
    async def install(self, environment: BaseEnvironment) -> None:
        await self.ensure_system_dependencies(environment, ("curl", "git", "ca_certificates"))
        tgz = self._tgz()
        await environment.upload_file(tgz, f"/tmp/{tgz.name}")
        url = f"https://nodejs.org/dist/v{NODE}/node-v{NODE}-linux-x64.tar.gz"
        await self.exec_as_root(
            environment,
            command=(
                "set -euo pipefail; "
                f"mkdir -p {BENCH}/node {BENCH}/home {BENCH}/user {BENCH}/knowl && "
                f"curl -fsSL {url} -o /tmp/node.tgz && "
                f'echo "{NODE_SHA256}  /tmp/node.tgz" | sha256sum -c - && '
                f"tar -xzf /tmp/node.tgz -C {BENCH}/node --strip-components=1 && "
                f"{ENV_PATH} && {{ for i in 1 2 3; do npm i -g --fetch-retries=5 --prefix {BENCH}/npm /tmp/{tgz.name} && break; [ $i = 3 ] && exit 1; sleep 10; done; }} && "
                f"chmod -R a+rwX {BENCH}/home {BENCH}/user {BENCH}/knowl && reins --version"
            ),
        )

    @override
    @with_prompt_template
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        token = os.environ.get("CLAUDE_CODE_OAUTH_TOKEN", "").strip()
        if not token:
            raise RuntimeError("CLAUDE_CODE_OAUTH_TOKEN is not set in the host env.")
        env = {
            "CLAUDE_CODE_OAUTH_TOKEN": token,
            "HOME": f"{BENCH}/user",
            "REINS_HOME": f"{BENCH}/home",
            "KNOWL_HOME": f"{BENCH}/knowl",
        }
        # The task text goes in a file, not in the command line: the AI's own `pkill -f executable` would match it there and kill `reins ask`.
        with tempfile.TemporaryDirectory() as tmp:
            local = Path(tmp) / "prompt.txt"
            local.write_text(instruction, encoding="utf-8", newline="\n")
            await environment.upload_file(local, PROMPT)
        await self.exec_as_root(environment, command=f"chmod a+r {PROMPT}")
        cmd = (
            f"{ENV_PATH}; cd {self.WORKDIR} && "
            "reins ask --auto --cap 1000 --engine claude-sub --model claude-sonnet-5-5 --effort medium "
            f"--prompt-file {PROMPT} 2>&1 | stdbuf -oL tee {LOGS}/reins.txt"
        )
        try:
            await self.exec_as_agent(environment, command=cmd, env=env)
        finally:
            # Also after a timeout: Harbor still runs this and the verifier.
            try:
                await self.exec_as_agent(
                    environment,
                    command=(
                        f"mkdir -p {LOGS}/dot-reins && cp -r {BENCH}/home/.reins/reins.db* "
                        f"{BENCH}/home/.reins/conversations {LOGS}/dot-reins/"
                    ),
                    timeout_sec=60,
                )
            except Exception as err:
                self.logger.warning(f"Could not copy the .reins files: {err}")

    @override
    def populate_context_post_run(self, context: AgentContext) -> None:
        # Token fields stay empty: the host reads dot-reins/ (db and conversations).
        pass
