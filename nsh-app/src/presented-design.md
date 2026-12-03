# Files delivered in a chat

DSH owns the delivery list. `@deepseek-ai/dsh-tool-present` 0.2.2-rc.5 (`src/index.ts`) emits `deliverables/presented`. Desktop’s `@deepseek-ai/dsh-client-ui-deliverables` README, “Explicit deliveries”, `src/client/turn-deliverables.ts` (`presentedForClosing`), and `src/presented.ts` describe the closing-answer placement, path order, and labels. The contract is unchanged in 0.2.3-alpha.2.

Desktop 0.2.3-alpha.2 validates the envelope and each file separately (`src/presented.ts:49–76`), preserving the original index of valid entries (`src/client/turn-deliverables.ts:197`). Both the phone’s fold and the companion’s file lookup follow that contract.

The phone folds these same follow records. On turn end, files appear under the answer, above Copy. The process stays collapsed. The path identifies duplicates locally; the computer receives only the session ID, event sequence and original file index. Images up to 10 MiB open inline and in a zoomable viewer. Save adds the image to the photo library; Share opens the native sheet. Other files, and images too large for inline display, download only on tap. Files over 32 MiB stay on the computer. The card explains disconnection, missing files, an older companion, or a retryable load failure. Try-it never fetches computer files.
