# SpiceXL design system

## Design read

Premium consumer streaming product for film viewers. The visual language is cinematic, editorial, and restrained: deep obsidian framing, cool navy surfaces, electric cyan interaction, and a warm spice-orange brand signal.

## Tokens

- Background: `#080D16` obsidian with `#0B1421` atmospheric navy.
- Surfaces: `#111C2B`, `#162437`, and translucent cool-glass layers.
- Primary action: `#56DEFA` electric cyan.
- Brand highlight: `#FF9466` spice orange.
- Text: `#F5F8FC`; secondary text `#9CAEC1`; muted text `#65798D`.
- Display: Space Grotesk. Metadata: DM Mono.
- Radius scale: 8px controls, 14px cards, 22px hero/player surfaces.
- Shadow direction: cool navy shadows, never pure black as the only depth cue.

## Layout

The home view is an asymmetric cinematic stage with a left-aligned featured title, right-side scene rail, and horizontal discovery rows. Detail surfaces use a poster-to-content split. Player controls stay compact and reachable below the video. Content is constrained to a 1460px reading width.

## Motion

- 180ms controls: hover, focus, pressed, and menu feedback.
- 300ms surfaces: modal open, card lift, image zoom, and route changes.
- Slow backdrop drift is atmospheric only and pauses for reduced-motion preferences.
- Motion uses transform and opacity so playback remains uninterrupted.

## Accessibility

Maintain visible focus rings, descriptive poster alt text, native video controls, keyboard-accessible buttons, readable contrast, touch-sized controls, and a reduced-motion fallback. Do not claim metadata or playback support that the API did not return.
