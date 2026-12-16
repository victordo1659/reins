// S4 (skill): Recall in 400: a noise skill (its name says nothing) holds the marker, and only its description fits.
import { viaMarker } from '../lib/grade.mjs';

export default {
  id: 'S4',
  group: 'skill',
  prompt: "Reconcile the dockside freight manifest with the customs list for me.",
  servers: [],
  skills: ['gen-skill-217'],
  grade: (trace, _world) => viaMarker(trace, 'PELICAN-6602'),
};
