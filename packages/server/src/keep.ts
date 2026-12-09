// The keep guard (spec D4): files in the chat's folder that this process cannot read, which nothing could bring back if a tool overwrote them.
// The session hands `keepList` to the engine as `keep`; the body is filled in by J1. Until then nothing is kept.
export function keepList(_cwd: string): string[] {
  return [];
}
