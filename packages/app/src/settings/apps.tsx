import { DiscordSettings } from '../DiscordSettings.js';
import { Section } from './Section.js';

export function AppsBody() {
  return <Section title="Chat apps" line="What shows in the chat apps you connected."><DiscordSettings /></Section>;
}
