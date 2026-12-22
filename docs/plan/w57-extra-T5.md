Lead notes:
- `<StatusBar>` in App.tsx gets `onScreen={chatShown}` (T3 built the prop). Put the status bar back into the needs-you browser test.
- At 900 px wide with a provider that is not logged in, the page is 1007 px wide: the status bar pushes it. Make the bar cut its long item with an ellipsis (min-width 0) so the page never scrolls sideways. Test at 900 px.
- Settings > Appearance: the two rows sit loose on the page. Put them in the same Card the other settings sections use (settings/look.tsx, yours for this).
