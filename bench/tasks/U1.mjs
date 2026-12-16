// U1 (unprompted): Only the want is said; Blender is still starting at second 2.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'U1',
  group: 'unprompted',
  prompt: "What objects are in my Blender scene right now?",
  servers: ['blender'],
  skills: [],
  delayMs: 2000, // the ask is sent this long after the server starts
  grade: (trace, _world) => viaTool(trace, 'blender', 'scene_objects', 'Cube_QX41'),
};
