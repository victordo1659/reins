import { LearningSettings } from '../LearnedList.js';
import { MemorySettings } from '../MemorySettings.js';
import { Card } from '../parts.js';
import type { SectionProps } from './index.js';

export const MemoryBody = ({ folders }: SectionProps) => <Card><MemorySettings folders={folders} /><LearningSettings /></Card>;
