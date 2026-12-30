import path from 'node:path';
import { createCatalog } from '../catalog.js';
import type { CliCommand } from '../cli-command.js';
import { checkEnvFrom, defaultProviderOf, makeEngineFrom, providerViews } from '../engines.js';
import { sharedFallback } from '../fallback.js';
import { hookListOf, matches, runHooks } from '../hooks.js';
import { parseModel } from '../models.js';
import { roleModel, rolesOf } from '../roles.js';
import { missingProviderWords, resolveSubagent, runChecks } from '../run-checks.js';
import { startRunCli } from '../run-cli.js';
import { kindVersions } from '../drive.js';
import { skillSourcesOf } from '../mods/actions.js';
import { readSetting } from '../settings.js';
import { findSkills } from '../skills.js';
import { openStore, redactingStore } from '../store.js';

export const command: CliCommand = {
  name: 'run',
  usage: [
    '  reins run <file> [--provider <id>] [--model <m>] [--effort <e>] [--yes]',
    '  reins run --resume <runId>',
  ],
  order: 100,
  booleans: ['yes'],
  values: ['provider', 'model', 'effort', 'resume'],
  async run(c) {
    const { io, flags, pos, err, mods, redactor, dir } = c;
    if (!(pos[0] || typeof flags.resume === 'string')) return c.usage();
    const installed = providerViews(mods);
    // W55: the catalog's saved copy only (no fetch), so prices here are the app's.
    const catalog = createCatalog({ file: path.join(dir, 'models-dev-cache.json') });
    const models = (key: string) => catalog.models(key);
    const env = checkEnvFrom(mods, { env: io.env, home: dir }, models);
    const named = typeof flags.provider === 'string' ? flags.provider : undefined;
    if (named !== undefined && !env.installed(named)) {
      err(`No provider \`${named}\` is installed.`);
      return 1;
    }
    const store = redactingStore(openStore(path.join(dir, 'reins.db')), redactor);
    // A run that belongs to a chat session is resumed from the app; if that session's provider is gone, the words of spec 9.4 say why first.
    const owner = typeof flags.resume === 'string' ? store.sessionOfRun(flags.resume) : undefined;
    const ownerProvider = owner ? store.getSession(owner)?.engine : undefined;
    if (ownerProvider !== undefined && !env.installed(ownerProvider)) {
      err(missingProviderWords(ownerProvider));
      store.close();
      return 1;
    }
    const chosen = named ?? defaultProviderOf(installed, readSetting(store, 'defaultProvider'))?.id;
    if (!chosen) {
      err('No provider is installed. Add one: reins mods add <id>.');
      store.close();
      return 1;
    }
    // `--model` is a model name like any other (spec 9.2): `<provider>:<model>` puts the run on that provider, even against `--provider`.
    let provider = chosen;
    let model = typeof flags.model === 'string' && flags.model ? flags.model : undefined;
    if (model) {
      const p = parseModel(model, chosen, env.installed);
      if ('error' in p) {
        err(p.error);
        store.close();
        return 1;
      }
      if (named !== undefined && p.provider !== named) err(`--model ${model} names ${p.provider}, so the run is on ${p.provider}, not ${named}.`);
      provider = p.provider;
      model = p.model;
    }
    const effort = typeof flags.effort === 'string' ? flags.effort : undefined;
    // `reins run` asks no consent question: a provider answers only where the app already recorded the user's yes for its address.
    const engineOf = makeEngineFrom(mods, { env: io.env, home: dir }, (id, origin) => store.hasConsent(id, origin), redactor, models);
    // W55: each call goes in the usage table, with no chat.
    const onCall: NonNullable<Parameters<typeof engineOf>[0]['onCall']> = ({ used: _u, window: _w, ...call }) => { store.addCalls([{ ...call, who: 'step', sure: true }]); };
    const settings = { get maxCallsPerTurn() { return readSetting(store, 'maxCallsPerTurn'); }, get clearResultsAt() { return readSetting(store, 'clearResultsAt'); }, get shellWriteGuard() { return readSetting(store, 'shellWriteGuard'); }, get windowsShell() { return readSetting(store, 'shell.windows'); }, get silenceShowSecs() { return readSetting(store, 'silence.showSecs') as number; }, get silenceStopSecs() { return readSetting(store, 'silence.stopSecs') as number; } };
    // W47: the hooks of the mods that are on, as a chat has them (PreToolUse only; `reins run` had none, and command hooks now run here too). A rule that asks is put to the terminal as a question.
    const preTool: NonNullable<Parameters<typeof engineOf>[0]['preTool']> = async (tool, input, _id, signal) => {
      const list = hookListOf(mods, dir, { dir, chat: () => undefined, findText: () => [], redact: (s) => redactor.redact(s), has: (s) => redactor.has(s) }).filter((x) => matches(x, 'PreToolUse', tool));
      if (!list.length) return undefined;
      const a = await runHooks(list, { event: 'PreToolUse', sessionId: 'run', cwd: c.cwd, env: c.children, redactAll: (s) => redactor.redact(s), signal, tool, input });
      return a.block ?? (a.ask ? { ask: a.ask } : undefined);   // a person answers on the terminal; `--yes` never does, and no terminal is a no
    };
    const h = startRunCli({
      kinds: kindVersions(mods),
      skills: () => findSkills({ home: dir, cwd: c.cwd, sources: skillSourcesOf(mods), env: io.env }),
      ...(pos[0] ? { file: pos[0] } : {}),
      ...(typeof flags.resume === 'string' ? { resumeId: flags.resume } : {}),
      cwd: c.cwd,
      input: io.stdin,
      output: io.stdout,
      store,
      redactor,
      env: c.children,
      yes: flags.yes === true,
      fullDetail: true,
      refuse: (w, resolveBlock) => runChecks(env, { provider, model }, w, resolveBlock),
      makeEngine: (cb) => engineOf({ provider, ...(model ? { model } : {}), ...(effort ? { effort } : {}), settings, preTool, onCall, ...cb }),
      subagentEngine: (s, cb) => {
        // W34 (D8): the step's own `model`, else its `role` (or its kind's default role) when the map has a model for it now, else the CLI's model.
        const kindRole = s.kind ? (mods.registry.list('step') as Array<{ manifest?: { provides?: { steps?: string[] }; defaultRole?: string } }>).find((m) => m.manifest?.provides?.steps?.includes(s.kind!))?.manifest?.defaultRole : undefined;
        const roleId = s.role ?? kindRole;
        const roles = rolesOf(mods.registry);
        const byRole = s.model || !roleId ? undefined : roleModel(roleId, {
          map: readSetting(store, 'roles.map'), chat: provider, installed: env.installed, cooling: sharedFallback.cooling,
          usable: (p) => (p !== provider && env.facts(p)?.key === 'missing' ? 'it has no key' : undefined),
        }, roles.find((x) => x.id === roleId)?.label);
        if (byRole && 'words' in byRole) err(byRole.words);
        const on = byRole && !('words' in byRole) ? byRole : undefined;
        const r = resolveSubagent(env, { provider, model, effort }, on ? { ...s, model: `${on.provider}:${on.model}`, ...(s.reasoning === undefined && on.effort ? { reasoning: on.effort } : {}) } : s);
        if ('error' in r) return r;
        return { engine: engineOf({ provider: r.provider, ...(r.model ? { model: r.model } : {}), ...(r.effort ? { effort: r.effort } : {}), settings, preTool, onCall, ...cb }),...(r.model ? { model: r.model } : {}), ...(on ? { role: roleId! } : {}), fullDetail: true };
      },
    });
    const onSigint = () => h.sigint();
    process.on('SIGINT', onSigint);
    try {
      return (await h.done).exitCode;
    } finally {
      process.off('SIGINT', onSigint);
      store.close();
    }
  },
};
