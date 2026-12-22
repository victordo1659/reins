import { LearningSettings } from '../LearnedList.js';
import { MemorySettings } from '../MemorySettings.js';
import type { SectionProps } from './index.js';

export const MemoryBody = ({ folders }: SectionProps) => <><MemorySettings folders={folders} /><LearningSettings /></>;
