"""ReinsAgent for ProgramBench: the repo to work in is /workspace, not /app, and Reins memory (Knowl) is ON.

Load: PYTHONPATH=bench/public/harbor:bench/programbench/harbor harbor run -a pb_reins:PbReins ...
Memory on: Reins starts its Knowl store at /workspace/.knowl and its notes at /workspace/.reins/MEMORY.md, as for a user.
After the run both are copied to the agent logs (dot-knowl/, dot-reins-project/) and removed from /workspace, so they never
land in the submission the verifier packs.
"""

from reins_agent import LOGS, ReinsAgent


class PbReins(ReinsAgent):
    WORKDIR = "/workspace"

    async def run(self, instruction, environment, context):
        try:
            await super().run(instruction, environment, context)
        finally:
            w = self.WORKDIR
            try:
                await self.exec_as_agent(
                    environment,
                    command=(
                        f"if [ -d {w}/.knowl ]; then mkdir -p {LOGS}/dot-knowl && cp -r {w}/.knowl/. {LOGS}/dot-knowl/ && rm -rf {w}/.knowl; fi; "
                        f"if [ -d {w}/.reins ]; then mkdir -p {LOGS}/dot-reins-project && cp -r {w}/.reins/. {LOGS}/dot-reins-project/ && rm -rf {w}/.reins; fi; true"
                    ),
                    timeout_sec=120,
                )
            except Exception as err:
                self.logger.warning(f"Could not move the memory stores out of {w}: {err}")
