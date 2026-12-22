# Nao Control: interface contract

The dashboard is a working surface for Discord server administrators and the bot owner. Lead with the current guild, service availability, effective model, and the next relevant action. Use Thai task labels and real data; no invented metrics, decorative hero, or marketing copy inside the workspace.

- Sidebar: persistent guild switcher; separate server, personal, and owner scopes. Personal memory stays private.
- Overview: connection summary, effective configuration, service list, recent jobs, then voice and memory shortcuts.
- Settings: familiar labelled forms, grouped by purpose. Reuse the same buttons, rows, fields, badges, and confirmation dialog across every page.
- Type: self-hosted Inter Variable for Latin and Noto Sans Thai Variable for Thai. Comfortable Thai leading, 16px root, restrained heading scale, no tracking on body copy. Font files are distributed under their upstream SIL Open Font Licenses.
- Materials: neutral surfaces, subtle structural borders, blue for actions and selection, green for availability. Translucency only on navigation chrome; preserve solid surfaces for content.
- Feedback: show actual pending/success/error results. Stale live data must remain visibly stale. Loading and empty states describe what is happening and what to do next.
- Motion: immediate press feedback and a short symmetric confirmation-dialog transition. Navigation and live values stay still. Respect reduced motion, transparency, and increased contrast.
- Responsive: collapse navigation below 800px, reflow overview to one column, preserve complete model names and Thai labels, retain keyboard focus and touch targets. No horizontal page overflow at 360px or with larger text.

Finish gate: build, existing interaction checks, and visual inspection of overview, forms, tools, login, empty/stale/error states on desktop and mobile in both themes. Verify that both font files load locally. Keep authorization, endpoint behavior, and stored data unchanged by the redesign.
