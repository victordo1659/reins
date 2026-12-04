"""ReinsAgent for ProgramBench: the repo to work in is /workspace, not /app, and Reins memory is off.

Load: PYTHONPATH=bench/public/harbor:bench/programbench/harbor harbor run -a pb_reins:PbReins ...
Memory off: without KNOWL_DISABLE_SERVE_AUTO_INIT=1 Reins starts a .knowl store inside the repo (and it lands in the submission).
"""

from reins_agent import ReinsAgent


class PbReins(ReinsAgent):
    WORKDIR = "/workspace"

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        env = {**(env or {}), "KNOWL_DISABLE_SERVE_AUTO_INIT": "1"}
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)
