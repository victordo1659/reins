// A page's frame: thin wrappers over today's page classes, so a later change of the frame is made here.
import type { ReactNode } from 'react';

export const Page = ({ title, children }: { title: string; children: ReactNode }) => <main className="chat schp" aria-label={title}><h2>{title}</h2>{children}</main>;
export const Section = ({ title, children }: { title: string; children: ReactNode }) => <><h3>{title}</h3>{children}</>;
export const Card = ({ children }: { children: ReactNode }) => <div className="pp-card">{children}</div>;
