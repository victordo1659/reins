// Usage: the shapes the engine, the table, the server and the page share (W55). Types only.
/** One model call as the engine counted it. A token count or cost that is not known is left out, never 0. */
export interface UsageCall {
  id: string;            // `<conversation id>:<at>`; an old line with no time: `<conversation id>:L<line number>`
  at: number; provider: string; model: string;
  input?: number; output?: number; cacheRead?: number; cacheWrite?: number; cost?: number;
  used?: number; window?: number;   // chat size after this call; none for a compress call
}
export type Who = 'chat' | 'scheduled' | 'helper' | 'step' | 'review' | 'learn' | 'other';
/** What a chat adds. `joins`: the cost will be in this turn's `turn_ended`. */
export interface ChatCall extends UsageCall { chat?: string; cwd?: string; who: Who; joins: boolean }
export interface CallRow extends Omit<UsageCall, 'used' | 'window'> { chat?: string; cwd?: string; who: Who; sure: boolean }

export interface Sums { calls: number; input: number; output: number; cacheRead: number; cacheWrite: number; cost: number; noTokens: number; noCost: number }
export interface UsageReport {
  from: string; to: string;                               // local days, YYYY-MM-DD, both counted
  days: Array<Sums & { day: string; model: string; label: string }>;
  who: Array<Sums & { who: Who; label: string }>;         // always all of them, whatever the filter
  chats: Array<Sums & { chat: string | null; cwd: string | null; who?: Who }>;   // top 10; `who` on rows with no chat, grouped by it
  chatCount: number; unsure: number;
  filling?: { done: number; total: number }; unread: number;           // files still to read; files that could not be read
  catalogAt?: number;                                                  // when the price list was last written
}
/** The live event. `seq`: the chat's newest saved row when it was sent. `cost`: of the open turn so far. */
export interface LiveCall { chat: string; seq: number; model: string; cost: number; noCost?: true; used?: number; window?: number }
