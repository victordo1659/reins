"""Harbor's Hermes agent on the Claude subscription (no API key).

Load: PYTHONPATH=bench/public/harbor harbor run -a hermes_sub:HermesSub ...
The token is forwarded in the exec env only, never written to a file or a command line.
"""

import os
from dataclasses import replace

import yaml
from harbor.agents.installed.hermes import Hermes


class HermesSub(Hermes):
    @classmethod
    def check_model_credentials(cls, connection, *, kwargs, env, explicit_env=None):
        if not (env.get("CLAUDE_CODE_OAUTH_TOKEN") or os.environ.get("CLAUDE_CODE_OAUTH_TOKEN")):
            raise ValueError("CLAUDE_CODE_OAUTH_TOKEN is not set.")

    @property
    def model_connection(self):
        # Hermes.run wants a non-None key; "" passes and sends no API key.
        conn = super().model_connection
        return replace(conn, api_key="") if conn.api_key is None else conn

    @staticmethod
    def _build_config_yaml(model, max_turns=None, *, connection=None):
        cfg = yaml.safe_load(Hermes._build_config_yaml(model, max_turns, connection=connection))
        cfg.setdefault("agent", {})["reasoning_effort"] = "medium"
        return yaml.dump(cfg, default_flow_style=False)

    async def exec_as_agent(self, environment, command, env=None, cwd=None, timeout_sec=None):
        # Hermes v0.22.6 has no `hermes version` command (Harbor's install ends with it), and the
        # HERMES_HOME Harbor uses needs its own dependency env: repair it, then check the version.
        command = command.replace("&& hermes version", "&& hermes pm repair && hermes --version")
        if env is not None:
            env = {**env, "CLAUDE_CODE_OAUTH_TOKEN": os.environ["CLAUDE_CODE_OAUTH_TOKEN"]}
        return await super().exec_as_agent(environment, command, env=env, cwd=cwd, timeout_sec=timeout_sec)
