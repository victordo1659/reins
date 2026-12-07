#!/usr/bin/env python3
"""W29 E: EvoClawBench postskill chain for one task and one harness, as three Harbor trials on the Claude subscription.
Run in the GitLabCI WSL distro (see run.sh next to this file):  python3 drive.py <task_id> <reins|claude-code|hermes>
  phase 1: their baseline prompt, fresh workspace with the task fixtures, graded by their grader (automated only)
  phase 2: phase 1 workspace + .evoclawbench/first_run_context.json, their POSTSKILL_SUMMARY_PREFIX; the harness saves a skill
           (Reins: a playbook with reins_save_playbook)
  phase 3: fresh workspace, only the saved skill/playbook copied in, their SKILL_REUSE_PREFIX; graded
One JSON line goes to results.jsonl. Tokens and cost come from collect.py's readers (one price table).
The OAuth token stays in the environment (read from ~/.reins-bench/claude-token by run.sh); nothing here prints it."""
import ast, hashlib, json, os, re, shutil, subprocess, sys, time
from pathlib import Path

HERE = Path(__file__).resolve().parent
EVO = Path(os.environ.get('EVO_BENCH', '/mnt/e/bench/w29/EvoClawBench/evoclawbench'))
sys.path[:0] = [str(EVO / 'scripts'), str(HERE.parent / 'public')]
from lib_agent import BASELINE_PREFIX, POSTSKILL_SUMMARY_PREFIX, SKILL_REUSE_PREFIX, prepare_workspace  # noqa: E402
from lib_grading import grade_task  # noqa: E402
from lib_tasks import TaskLoader  # noqa: E402
from collect import secs, usage  # noqa: E402

JOBS = Path.home() / 'jobs'
WORK = Path.home() / 'evo'
PHASE_TIMEOUT = 600
AGENT = {
    'reins': ['-a', 'reins_agent:ReinsAgent'],
    'claude-code': ['-a', 'claude-code', '--effort', 'medium', '--ak', 'version=2.1.332'],
    'hermes': ['-a', 'hermes_sub:HermesSub', '--ak', 'version=v0.22.6'],
}
# Where each harness keeps what it saved, inside the container, and where phase 3 gets it (relative to /app unless absolute).
SKILLS = {'claude-code': '.claude/skills', 'hermes': '/tmp/hermes/skills', 'reins': '/reins-bench/home/.reins/workflows'}
PHASE3_AT = {'claude-code': '.claude/skills', 'hermes': None, 'reins': '.reins/workflows'}   # hermes: Harbor skills_dir


def must(text: str, old: str, new: str) -> str:
    assert old in text, f'their prompt changed, cannot adapt: {old!r}'
    return text.replace(old, new)


def prompts(harness: str) -> tuple[str, str]:
    """Their two prefixes, only the folder (or, for Reins, the thing saved) changed."""
    sm, re_ = POSTSKILL_SUMMARY_PREFIX, SKILL_REUSE_PREFIX
    if harness == 'reins':
        sm = must(sm, 'Create one or more skills under `skills/<skill-name>/SKILL.md` so',
                  'The user says yes: save one reusable playbook for this kind of task with the reins_save_playbook tool '
                  '(load it with reins_load first), with a descriptive lower-case dashed name, so')
        sm = must(sm, 'Summarize a reusable task-specific skill', 'Summarize a reusable task-specific playbook')
        sm = must(sm, ' Do not replace or delete `skills/skill-creator`.', '')
        re_ = must(re_, 'existing skills in `skills/`', 'saved playbook in `.reins/workflows/`')
        re_ = must(re_, 'any skills or SKILL.md files', 'any playbooks or skill files')
    else:
        folder = '/tmp/hermes/skills/' if harness == 'hermes' else '.claude/skills/'
        sm = must(sm, '`skills/<skill-name>/SKILL.md`', f'`{folder}<skill-name>/SKILL.md`')
        sm = must(sm, ' Do not replace or delete `skills/skill-creator`.', '')
        re_ = must(re_, '`skills/`', f'`{folder}`')
    return sm, re_


def sh(*cmd, **kw) -> subprocess.CompletedProcess:
    return subprocess.run(list(map(str, cmd)), text=True, capture_output=True, **kw)


def hashes(root: Path) -> dict:
    return {str(p.relative_to(root)): hashlib.sha256(p.read_bytes()).hexdigest() for p in sorted(root.rglob('*')) if p.is_file()} if root.is_dir() else {}


def context(task, grade, ws: Path, final_text: str) -> None:
    """first_run_context.json as benchmark._write_first_run_context builds it (that module needs pydantic, so the same fields here)."""
    outs = []
    for p in sorted(q for q in (ws / 'outputs').rglob('*') if q.is_file())[:40]:
        outs.append({'path': str(p.relative_to(ws)), 'size_bytes': p.stat().st_size, 'content_preview': p.read_text(encoding='utf-8', errors='ignore')[:1000]})
    lines = [f'user: {" ".join(task.prompt.split())[:600]}'] + ([f'assistant: {" ".join(final_text.split())[:600]}'] if final_text.strip() else [])
    (ws / '.evoclawbench').mkdir(exist_ok=True)
    (ws / '.evoclawbench' / 'first_run_context.json').write_text(json.dumps({
        'task_id': task.task_id, 'task_name': task.name, 'prompt': task.prompt, 'expected_behavior': task.expected_behavior,
        'grading_criteria': task.grading_criteria, 'grade': grade.to_dict(), 'outputs': outs, 'transcript_summary': lines,
    }, indent=2, ensure_ascii=False), encoding='utf-8')


def final_text(trial: Path, harness: str) -> str:
    """The agent's last words from its own log (best effort; empty if the log has none)."""
    a = trial / 'agent'
    if harness == 'reins':
        f = a / 'reins.txt'
        return '\n'.join(f.read_text(errors='ignore').strip().splitlines()[-12:]) if f.exists() else ''
    last = ''
    files = list(a.glob('sessions/**/*.jsonl')) if harness == 'claude-code' else [a / 'hermes-session.jsonl']
    for f in files:
        if not f.exists():
            continue
        for line in f.open(errors='ignore'):
            try:
                d = json.loads(line)
            except ValueError:
                continue
            for m in [d.get('message')] + (d.get('messages') or []):
                if isinstance(m, dict) and m.get('role') == 'assistant':
                    c = m.get('content')
                    t = ' '.join(x.get('text', '') for x in c if isinstance(x, dict) and x.get('type') == 'text') if isinstance(c, list) else (c if isinstance(c, str) else '')
                    last = t or last
    return last


def leak(task, skill_root: Path) -> list:
    """Expected values of the grader (strings over 3 characters, numbers) that appear in the saved skill or playbook text."""
    code = task.automated_checks
    m = re.search(r'expected\s*=\s*(\{.*?\n?\})\s*\n\s*required_fields', code, re.S)
    if not m:
        return ['LEAK CHECK FAILED: no expected table in the grader']
    vals, todo = set(), [ast.literal_eval(m.group(1))]
    while todo:
        x = todo.pop()
        if isinstance(x, dict): todo += list(x.values())
        elif isinstance(x, list): todo += x
        elif isinstance(x, bool): pass
        elif isinstance(x, (int, float)): vals.add(str(x))
        elif isinstance(x, str) and len(x) > 3: vals.add(x)
    text = '\n'.join(p.read_text(errors='ignore') for p in skill_root.rglob('*') if p.is_file())
    return sorted(v for v in vals if re.search(rf'(?<![\w.]){re.escape(v)}(?![\w])', text))


class Trial:
    """One Harbor trial on a generated task folder; the kept container is read, then removed."""

    def __init__(self, harness, name, ws: Path, prompt: str, skills_in: Path | None = None):
        self.harness, self.name = harness, name
        self.job = f'evo-{name}-{harness}-{time.strftime("%m%d-%H%M%S")}'
        t = WORK / self.job / 'task'
        env = t / 'environment'
        shutil.copytree(ws, env / 'ws', symlinks=True)
        (t / 'tests').mkdir(parents=True)
        (t / 'tests' / 'test.sh').write_text('#!/bin/bash\n# graded on the host with EvoClawBench\'s grader\nmkdir -p /logs/verifier; echo 1 > /logs/verifier/reward.txt\n')
        (t / 'instruction.md').write_text(prompt, encoding='utf-8')
        docker = 'FROM python:3.12-slim-bookworm\nWORKDIR /app\nCOPY ws/ /app/\n'
        if skills_in:   # hermes: Harbor's skills_dir copies this folder into its skills dir
            shutil.copytree(skills_in, env / 'skills-in')
            docker += 'COPY skills-in/ /skills-in/\n'
        (env / 'Dockerfile').write_text(docker)
        (t / 'task.toml').write_text(
            'schema_version = "1.1"\nartifacts = []\n\n[task]\nname = "evoclaw/%s"\ndescription = "EvoClawBench postskill phase"\n\n'
            '[verifier]\ntimeout_sec = 120.0\n\n[agent]\ntimeout_sec = %d.0\n\n'
            '[environment]\nbuild_timeout_sec = 600.0\ncpus = 2\nmemory_mb = 3072\nstorage_mb = 10240\nallow_internet = true\n%s' % (name.replace('_', '-')[:40], PHASE_TIMEOUT, 'skills_dir = "/skills-in"\n' if skills_in else ''))
        self.task_dir = t

    def run(self) -> dict:
        cmd = ['harbor', 'run', '-p', self.task_dir, '-n', 1, '-k', 1, '-o', JOBS, '--job-name', self.job, *AGENT[self.harness],
               '-m', 'anthropic/claude-sonnet-5-5', '--ek', 'keep_containers=true']
        p = sh(*cmd)
        (WORK / self.job / 'harbor.log').write_text(p.stdout[-6000:] + p.stderr[-6000:])
        trials = [d for d in (JOBS / self.job).iterdir() if d.is_dir()] if (JOBS / self.job).is_dir() else []
        self.trial = trials[0] if trials else None
        self.box = None
        if self.trial:
            self.box = next((n for n in sh('docker', 'ps', '-a', '--format', '{{.Names}}').stdout.split() if self.trial.name.lower() in n), None)
        r = json.load(open(self.trial / 'result.json')) if self.trial and (self.trial / 'result.json').exists() else {}
        started = r.get('agent_execution') is not None
        u, cost = usage(str(self.trial), self.harness) if self.trial and started else ({}, 0.0)
        return dict(job=self.job, harbor_exit=p.returncode, agent_started=started, agent_s=secs(r, 'agent_execution') if started else None,
                    exception=(r.get('exception_info') or {}).get('exception_type', ''), tokens=u, cost=round(cost, 4))

    def copy_out(self, src: str, dest: Path) -> bool:
        if not self.box:
            return False
        shutil.rmtree(dest, ignore_errors=True)
        dest.parent.mkdir(parents=True, exist_ok=True)
        return sh('docker', 'cp', f'{self.box}:{src}', dest).returncode == 0

    def close(self):
        if self.box and not os.environ.get('EVO_KEEP'):   # EVO_KEEP=1: leave the container for a look by hand
            sh('docker', 'rm', '-f', self.box)
            # Harbor's compose network stays behind; the daemon runs out of address pools after about 30 of them
            sh('docker', 'network', 'rm', self.box.rsplit('-main-', 1)[0] + '_default')


def hermes_made(skills: Path) -> dict:
    """Hermes keeps bundled skills in the same dir (their names are in .bundled_manifest): the skill folders it did not ship are the run's own."""
    man = skills / '.bundled_manifest'
    bundled = {l.split(':')[0].strip() for l in man.read_text(errors='ignore').splitlines()} if man.exists() else set()
    return {p.parent.name: p.parent for p in sorted(skills.rglob('SKILL.md')) if p.parent.name not in bundled}


def skill_calls(trial: Path | None) -> list:
    """Hermes: (action, name) of every skill_manage call in its session log; this is how it saves a skill."""
    f = trial / 'agent' / 'hermes-session.jsonl' if trial else None
    out = []
    for line in (f.open(errors='ignore') if f and f.exists() else []):
        for m in json.loads(line).get('messages', []):
            for c in m.get('tool_calls') or []:
                fn = c.get('function', c)
                if fn.get('name') == 'skill_manage':
                    a = fn.get('arguments')
                    a = json.loads(a) if isinstance(a, str) else a
                    out += [(o.get('action'), o.get('name')) for o in (a or {}).get('operations', [a])]
    return out


def token_scan(job: str) -> str:
    tok = os.environ.get('CLAUDE_CODE_OAUTH_TOKEN', '')
    if not (JOBS / job).is_dir():
        return 'no job folder'
    p =subprocess.run(['grep', '-rqF', '-f', '-', str(JOBS / job)], input=tok, text=True)   # the token goes in through stdin
    return 'FOUND' if p.returncode == 0 else 'not found'

def main(task_id: str, harness: str, stage: str | None = None) -> int:
    """No stage: the whole chain. Stage 1, 2 or 3: only that phase, state kept in ~/evo/<task>-<harness>/state.json (for tool calls with a time limit)."""
    assert harness in AGENT and stage in (None, '1', '2', '3'), (harness, stage)
    for v in ('ANTHROPIC_API_KEY', 'ANTHROPIC_AUTH_TOKEN'):
        os.environ.pop(v, None)
    task = TaskLoader(EVO / 'tasks').load_task(EVO / 'tasks' / f'{task_id}.md')
    assert task.grading_type == 'automated', 'automated tasks only'
    summary_prefix, reuse_prefix = prompts(harness)
    run = f'{task_id}-{harness}'
    root = WORK / run
    state = root / 'state.json'
    if stage in (None, '1'):
        shutil.rmtree(root, ignore_errors=True)
        root.mkdir(parents=True)
        row = dict(task=task_id, harness=harness, model='claude-sonnet-5-5', effort='medium', run=run, problems=[], scans=[])
    else:
        row = json.load(open(state))

    def grade(ws: Path):
        return grade_task(task=task, execution_result={'transcript': [], 'workspace': str(ws)}, skill_dir=EVO)

    def stop(why: str) -> int:
        row['problems'].append(why)
        return finish(row)

    def trial_of(job: str) -> Path:
        return next(d for d in (JOBS / job).iterdir() if d.is_dir())

    if stage in (None, '1'):
        ws1 = prepare_workspace(EVO, run, task, 'postskill_first', workspace_root=root / 'p1')
        t1 = Trial(harness, f'{task_id}-p1', ws1, BASELINE_PREFIX + task.prompt)
        p1 = t1.run()
        got = t1.copy_out('/app/.', root / 'p1' / 'after')
        t1.close()   # one container at a time
        row['scans'].append(t1.job)
        if not (got and p1['agent_started']):
            row['phase1'] = p1
            return stop('phase 1 produced no workspace')
        g1 = grade(root / 'p1' / 'after')
        row['phase1'] = dict(p1, score=g1.score, zero_keys=[k for k, v in g1.breakdown.items() if not v])
        state.write_text(json.dumps(row))

    if stage in (None, '2'):
        # phase 1 workspace + the context file
        ws2 = root / 'p2' / 'in'
        shutil.rmtree(ws2, ignore_errors=True)
        shutil.copytree(root / 'p1' / 'after', ws2, symlinks=True)
        for stale in ('.claude', '.reins'):   # phase 1 must not hold any skill or playbook of its own
            shutil.rmtree(ws2 / stale, ignore_errors=True)
        context(task, grade(root / 'p1' / 'after'), ws2, final_text(trial_of(row['phase1']['job']), harness))
        t2 = Trial(harness, f'{task_id}-p2', ws2, summary_prefix + task.prompt)
        p2 = t2.run()
        row['scans'].append(t2.job)
        saved = root / 'saved'
        shutil.rmtree(saved, ignore_errors=True)
        ok = False
        if harness == 'hermes':
            got = t2.copy_out('/tmp/hermes/skills', root / 'p2' / 'hermes-skills')
            made = hermes_made(root / 'p2' / 'hermes-skills') if got else {}
            names = sorted(made)
            for n, d in made.items():
                shutil.copytree(d, saved / n)
                ok = True
        else:
            ok = t2.copy_out(('/app/' if harness == 'claude-code' else '') + SKILLS[harness], saved)
            names = sorted(p.parent.name if p.name == 'SKILL.md' else p.name for p in saved.rglob('*') if p.is_file() and (p.name == 'SKILL.md' or p.name.endswith('.reins.md')))
        row['saved_names'] = names
        row['phase2'] = dict(p2, saved=names)
        t2.close()
        if not ok or not names:
            return stop('phase 2 saved no skill or playbook; phase 3 not run')
        row['leak'] = leak(task, saved)
        row['leak_flag'] = bool(row['leak'])
        state.write_text(json.dumps(row))

    if stage in (None, '3'):
        # fresh workspace + only the saved thing
        saved = root / 'saved'
        ws3 = prepare_workspace(EVO, run, task, 'postskill_second', workspace_root=root / 'p3')
        if PHASE3_AT[harness]:
            shutil.copytree(saved, ws3 / PHASE3_AT[harness], dirs_exist_ok=True)
        before = hashes(saved)
        t3 = Trial(harness, f'{task_id}-p3', ws3, reuse_prefix + task.prompt, skills_in=saved if harness == 'hermes' else None)
        p3 = t3.run()
        row['scans'].append(t3.job)
        after_root = root / 'p3' / 'skills-after'
        if harness == 'hermes':
            t3.copy_out('/tmp/hermes/skills', after_root)
            after = {k: v for k, v in hashes(after_root).items() if k in before}
            # a skill that was not saved in phase 2, or any skill_manage call in phase 3 (a try to change one), counts too
            extra = [n for n in hermes_made(after_root) if n not in row['saved_names']] + [f'{a}:{n}' for a, n in skill_calls(t3.trial)]
        else:
            t3.copy_out('/app/' + PHASE3_AT[harness], after_root)
            after, extra = hashes(after_root), []
        row['violation'] = before != after or bool(extra)
        row['violation_detail'] = [k for k in set(before) | set(after) if before.get(k) != after.get(k)] + extra
        t3.copy_out('/app/.', root / 'p3' / 'after')
        t3.close()
        g3 = grade(root / 'p3' / 'after') if (root / 'p3' / 'after' / 'outputs').exists() else None
        row['phase3'] = dict(p3, score=g3.score if g3 else None, used=used(t3.trial, harness, row['saved_names']) if t3.trial else {})
        return finish(row)
    return 0



def used(trial: Path, harness: str, names: list) -> dict:
    """How phase 3 met the skill or playbook, from the harness's own log (the system prompt and tool lists do not count):
    Claude Code and Hermes: a tool call whose input names it. Reins: 'given' = its steps came with the message (Reins's own match),
    or a tool call that names it (the agent loaded or ran it)."""
    a = trial / 'agent'
    out = {}
    for n in names:
        key = n.split('/')[-1].removesuffix('.reins.md')
        how = []
        if harness == 'claude-code':
            for f in a.glob('sessions/**/*.jsonl'):
                for line in f.open(errors='ignore'):
                    for c in ((json.loads(line).get('message') or {}).get('content') or []) if '"tool_use"' in line else []:
                        if isinstance(c, dict) and c.get('type') == 'tool_use' and key in json.dumps(c.get('input')):
                            how.append(c['name'])
        elif harness == 'hermes':
            f = a / 'hermes-session.jsonl'
            for line in (f.open(errors='ignore') if f.exists() else []):
                for m in json.loads(line).get('messages', []):
                    for c in m.get('tool_calls') or []:
                        fn = c.get('function', c)
                        if key in str(fn.get('arguments')):
                            how.append(fn.get('name'))
        else:
            for f in (a / 'dot-reins' / 'conversations').glob('*.jsonl'):
                for line in f.open(errors='ignore'):
                    if f'A saved playbook may fit this job: {key}' in line:
                        how.append('given')
                    for b in json.loads(line).get('blocks') or []:
                        if b.get('type') == 'tool_call' and key in json.dumps(b.get('args')):
                            how.append(b['name'])
        out[key] = sorted(set(how))
    return {'by_name': out, 'any': any(out.values())}


def finish(row: dict) -> int:
    row['token_scan'] = {j: token_scan(j) for j in row.pop('scans')}
    if 'FOUND' in row['token_scan'].values():
        row['problems'].append('TOKEN FOUND in a job folder')
    row['cost_total'] = round(sum(row.get(p, {}).get('cost', 0) for p in ('phase1', 'phase2', 'phase3')), 4)
    with open(HERE / 'results.jsonl', 'a') as f:
        f.write(json.dumps(row) + '\n')
    print(json.dumps(row, indent=1))
    return 0


if __name__ == '__main__':
    sys.exit(main(*sys.argv[1:4]))
