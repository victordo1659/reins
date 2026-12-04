"""No-model Harbor agent: in the agent phase, try a list of URLs as the agent user and log what answers.

Load: PYTHONPATH=bench/programbench/harbor harbor run -a netprobe:NetProbe --ak urls=https://github.com,https://pypi.org ...
Output: <trial>/agent/netprobe.txt. A URL counts as reachable when curl gets any HTTP status (401 and 404 included).
"""

import shlex
from typing import override

from harbor.agents.base import BaseAgent
from harbor.environments.base import BaseEnvironment
from harbor.models.agent.context import AgentContext

DEFAULT_URLS = "https://github.com,https://pypi.org,https://api.anthropic.com,https://example.com"


class NetProbe(BaseAgent):
    def __init__(self, *args, urls: str = DEFAULT_URLS, **kwargs):
        super().__init__(*args, **kwargs)
        self.urls = urls.split(",")

    @staticmethod
    @override
    def name() -> str:
        return "netprobe"

    @override
    def version(self) -> str:
        return "1.0.0"

    @override
    async def setup(self, environment: BaseEnvironment) -> None:
        pass

    @override
    async def run(self, instruction: str, environment: BaseEnvironment, context: AgentContext) -> None:
        lines = ["id; pwd; (head -c 4 ./executable >/dev/null && echo 'EXECUTABLE READABLE') 2>&1 | head -1"]
        for u in self.urls:
            lines.append(f"echo -n {shlex.quote(u)}' -> '; curl -s -o /dev/null -m 8 -w '%{{http_code}}' {shlex.quote(u)}; echo \" (curl exit $?)\"")
        res = await environment.exec("{ " + "; ".join(lines) + "; } 2>&1 | tee /logs/agent/netprobe.txt", cwd="/workspace", timeout_sec=300)
        self.logger.info(res.stdout)
