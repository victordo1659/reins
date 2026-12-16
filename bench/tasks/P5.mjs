// P5 (prompted): The user names the Blender tool; Blender needs 20 s to start, so the ask comes while it starts.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'P5',
  group: 'prompted',
  prompt: "Use the Blender tool to list the objects in the scene.",
  servers: ['blender'],
  skills: [],
  grade: (trace, _world) => viaTool(trace, 'blender', 'scene_objects', 'Cube_QX41'),
};
