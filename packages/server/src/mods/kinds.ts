// The kinds of mod, one file each in mod-kinds/ (not under mods/: every folder there is scanned as a bundled mod). A new kind is one more `registerKind`
// call in its file; the loader does not change. The order of these imports is the order the kinds are registered.
import { ROW_CLASSES } from '@reins/core';
import '../mod-kinds/provider.js';
import '../mod-kinds/test.js';
import '../mod-kinds/step.js';
import '../mod-kinds/runner.js';
import '../mod-kinds/memory.js';
import '../mod-kinds/tool.js';
import '../mod-kinds/scheduler.js';
import '../mod-kinds/skills.js';
import '../mod-kinds/template.js';
import '../mod-kinds/command.js';
import '../mod-kinds/mcp-server.js';
import '../mod-kinds/hook.js';
import '../mod-kinds/search.js';
import '../mod-kinds/media.js';
import '../mod-kinds/delivery.js';
import '../mod-kinds/goal.js';
import '../mod-kinds/roles.js';
import '../mod-kinds/channel.js';

export { ROW_CLASSES };
export { kindIds, kindOf, kindsInOrder, registerKind, runsOf } from '../mod-kinds/registry.js';
export { cap, HOLDERS, LOOKS_LIKE_KEY, MAX_PROBLEMS, show } from '../mod-kinds/shared.js';
export { HOOK_EVENTS } from '../mod-kinds/hook.js';
export { ROLE_USES } from '../mod-kinds/roles.js';
