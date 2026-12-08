export type Draft = string | null

declare module 'claude-code' {
  interface PluginState {
    'prompt-bar': {
      isRewriting: boolean
      // When the main loop's last model request finished, in $.clock ms.
      lastRequestAt: number | null
      // The draft as it was before the last rewrite, for Undo.
      original: Draft
    }
  }
}

