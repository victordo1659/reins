// The neutral shapes the API agent loop and both wires share. Plain JSON: a conversation file stores them as they are.

import type { Media } from '@reins/core';

/** A media ref; `data` (base64) is set only on the copy a request is built from, never stored. */
export type WireMedia = Media & { data?: string };

/** Unknown fields a provider sent that come back unchanged on the next request (spec S20). */
export type Extra = Record<string, unknown>;

export type Block =
  | { type: 'text'; text: string }
  | { type: 'thinking'; text: string; signature?: string; extra?: Extra }
  | { type: 'tool_call'; id: string; name: string; args: unknown; extra?: Extra }
  | { type: 'media'; media: WireMedia }
  | { type: 'tool_result'; id: string; content: string; isError?: boolean; media?: WireMedia[] };

export interface Msg {
  role: 'user' | 'assistant';
  blocks: Block[];
  /** Unknown fields of the provider's whole assistant message (from the `done` event), sent back unchanged. */
  extra?: Extra;
}

export interface ToolSpec {
  name: string;
  description: string;
  /** A JSON Schema object. */
  schema: Record<string, unknown>;
}

export interface ModelRequest {
  model: string;
  system: string;
  /** The per-session part of the system prompt (the trust note with its nonce), sent after `system` so a cache breakpoint can end the stable part. */
  systemTail?: string;
  messages: Msg[];
  tools?: ToolSpec[];
  effort?: string;
  maxOutput?: number;
  /** `search` or `image`: the wire adds the provider's own search tool (`nativeSearch.tool`) or image tool (`nativeImage.tool`) to this call. */
  native?: 'search' | 'image';
}

/** A provider manifest's `nativeSearch` (checked by the provider kind): the raw server-side search tool, a model that overrides `small` for it, the price of one call. */
export interface NativeSearch { tool: Record<string, unknown>; model?: string; usdPerCall?: number }

/** The `nativeSearch` of a provider manifest, or undefined (the kind already checked its shape). */
export const nativeSearchOf = (p: object): NativeSearch | undefined => (p as { nativeSearch?: NativeSearch }).nativeSearch;

/** The open options the loop engine reads beyond core's `OpenOptions`: `native` goes on every request of that engine (the one-off `ask` engine). */
export interface NativeOpen { native?: 'search' | 'image' }

/** A provider manifest's `nativeImage` (checked by the provider kind): the raw server-side image tool, a model that overrides `small` for it, the price of one call. */
export interface NativeImage { tool: Record<string, unknown>; model?: string; usdPerCall?: number }

/** The `nativeImage` of a provider manifest, or undefined (the kind already checked its shape). */
export const nativeImageOf = (p: object): NativeImage | undefined => (p as { nativeImage?: NativeImage }).nativeImage;

/** Tokens of one model call. `input` excludes cache reads and writes (spec 4.7); `reasoning` is part of `output`. */
export interface Usage {
  input: number;
  output: number;
  cacheRead: number;
  cacheWrite: number;
  reasoning: number;
}

export type WireEvent =
  | { type: 'text'; text: string }
  /** `signature`: the provider's proof of the thinking block, complete, in the event that ends the block (its `text` may be empty). */
  | { type: 'thinking'; text: string; signature?: string }
  /** Once, complete. `args` is the raw JSON text; the loop parses it. */
  | { type: 'tool_call'; id: string; name: string; args: string; extra?: Extra }
  /** `unknown`: the stream carried no usage at all, so `usage` is zeros that mean nothing and the cost of the call is unknown, never 0. */
  /** `extraUsd`: what the provider charges per search call on top of the tokens (native search). */
  | { type: 'usage'; usage: Usage; unknown?: true; extraUsd?: number }
  /** The last event. `extra`: unknown fields of the whole message. `sources`: the search result blocks of a native search call, as the provider sent them. */
  | { type: 'done'; stop?: string; extra?: Extra; sources?: unknown[] };
