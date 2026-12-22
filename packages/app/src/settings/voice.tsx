import { SpeechSettings } from '../SpeechSettings.js';
import { Section } from './Section.js';

export function VoiceBody() {
  return <Section title="Voice" line="How Read aloud sounds: the speed and the voices."><SpeechSettings /></Section>;
}
