/** One rule for "needs you": an open question or a waiting chat needs you; a running one runs; the rest is over. */
export const agentState = (status: string, open: number): 'need' | 'running' | 'over' => (open > 0 || status === 'waiting' ? 'need' : status === 'running' ? 'running' : 'over');
