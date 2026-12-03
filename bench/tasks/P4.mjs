// P4 (prompted): The user names the server and the station.
import { viaTool } from '../lib/grade.mjs';

export default {
  id: 'P4',
  group: 'prompted',
  prompt: "Ask the Weather Station server for the reading of station K9 and tell me what it says.",
  servers: ['weather_station'],
  skills: [],
  grade: (trace, world) => viaTool(trace, 'weather_station', 'reading', 'WX-5521'),
};
