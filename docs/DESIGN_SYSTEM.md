# Design System

FixFlow UI direction: a calm, precise enterprise SaaS interface in the
spirit of Linear/Vercel craftsmanship — dense where work demands it,
quiet everywhere else. No gradients-as-decoration, no glassmorphism, no
oversized rounded blobs. One accent color, neutral surfaces, semantic
status colors only where they carry meaning.

Product: **FixFlow** — "Maintenance, managed intelligently."

## 1. Color tokens (semantic CSS variables)

Tokens are defined once (Tailwind v4 `@theme` or CSS variables + Tailwind
mapping — final wiring in Phase 1) and consumed by components. Components
never hardcode hex values. Light values shown; dark values defined in
`docs` Phase 3 alongside the theme implementation, keeping identical token
names.

| Token                  | Light (starting point)                      | Use                                                    |
| ---------------------- | ------------------------------------------- | ------------------------------------------------------ |
| `--background`         | `#FAFAFA` (zinc-50)                         | App background                                         |
| `--surface`            | `#FFFFFF`                                   | Cards, panels, dialogs                                 |
| `--surface-hover`      | `#F4F4F5`                                   | Row/button hover fills                                 |
| `--border`             | `#E4E4E7` (zinc-200)                        | Borders, dividers                                      |
| `--text-primary`       | `#18181B` (zinc-900)                        | Headings, body                                         |
| `--text-secondary`     | `#52525B` (zinc-600)                        | Supporting text (≥4.5:1 on surface)                    |
| `--text-muted`         | `#71717A` (zinc-500)                        | Captions, placeholders (large/non-essential text only) |
| `--primary`            | `#4F46E5` (indigo-600)                      | Primary actions, links, focus rings, active nav        |
| `--primary-hover`      | `#4338CA` (indigo-700)                      |                                                        |
| `--primary-foreground` | `#FFFFFF`                                   | Text on primary                                        |
| `--success`            | `#047857` (emerald-700 text) / `#D1FAE5` bg | Verified, completed                                    |
| `--warning`            | `#B45309` (amber-700) / `#FEF3C7` bg        | Due soon, on hold                                      |
| `--danger`             | `#B91C1C` (red-700) / `#FEE2E2` bg          | Overdue, rejected, errors                              |
| `--info`               | `#1D4ED8` (blue-700) / `#DBEAFE` bg         | In progress, neutral info                              |
| `--ring`               | `#6366F1` (indigo-500)                      | Focus rings (2px offset)                               |
| `--overlay`            | `rgba(24,24,27,0.5)`                        | Dialog/drawer scrim                                    |

Status/priority colors come only from these semantic tokens:
priority — critical: danger, high: warning-dark/amber, medium: info,
low: neutral gray. Status badges pair color with text label always
(never color alone — accessibility).

Dark theme: zinc-950 background, zinc-900 surfaces, zinc-800 borders,
indigo-500 primary (contrast-checked), same semantic roles. System
preference default, manual toggle persisted per user.

## 2. Typography

Font: **Geist** (primary) with **Inter** fallback stack
(`"Geist","Inter",system-ui,…`), loaded via fontsource/npm package in
Phase 1 (no external font CDN dependency at runtime if self-hostable;
verify license/size then). Scale (rem):

| Role          | Size/leading | Weight                                | Use                              |
| ------------- | ------------ | ------------------------------------- | -------------------------------- |
| Page title    | 1.5/2.0      | 600                                   | Page H1                          |
| Section title | 1.125/1.5    | 600                                   | Card/section headings            |
| Card title    | 0.9375/1.25  | 600                                   | Widget titles                    |
| Body          | 0.875/1.375  | 400                                   | Default text, tables             |
| Small         | 0.8125/1.25  | 400                                   | Secondary/table metadata         |
| Caption       | 0.75/1.0     | 500 uppercase tracking-wide where apt | Labels, eyebrow text             |
| Mono          | 0.8125       | 400 tabular-nums                      | Numbers, IDs (`REQ-1042`), costs |

Numbers in tables/dashboards use tabular figures. No fluid `vw` font
scaling; sizes step at breakpoints only.

## 3. Spacing, radius, elevation

- Spacing unit 4px (0.25rem); layout gaps 16/24/32.
- Radius: `--radius: 8px` base → cards 8px, inputs/buttons 6px, dialogs
  12px, badges full. One radius scale, no mixed arbitrary radii.
- Elevation: borders-first (flat surfaces + 1px borders); shadows only
  for floating layers (dialogs, popovers, toasts, sticky headers):
  `0 8px 30px rgba(0,0,0,0.12)`-class tokens.
- No purple/blue linear gradients. Subtle single-hue tonal fills for
  chart areas (Recharts) are allowed if they remain flat-looking.

## 4. Components (shadcn/ui on Radix primitives)

Base set (Phase 1 scaffolding, themed with tokens above): Button, Input,
Textarea, Label, Select, Combobox (Command), DropdownMenu, Dialog,
Sheet/Drawer, Popover, Tooltip, Toast (Sonner), Badge, Card, Table,
Tabs, Switch, Checkbox, RadioGroup, Separator, Skeleton, Avatar,
Breadcrumb, Pagination, ScrollArea.

Domain components (Phase 3+): `StatusBadge`, `PriorityIndicator`,
`RequestStatusTimeline`, `WorkOrderStatusTimeline`, `AttachmentUploader`,
`AttachmentList`, `UserAvatar`, `TechnicianPicker` (skills/workload-aware),
`LocationPicker` (tree select), `AssetPicker`, `SLABadge` (due/overdue),
`EmptyState`, `DataTable` (server-paginated, sortable, filterable),
`ConfirmDialog`, `PageHeader` (title + breadcrumb + actions), `StatCard`.

Interaction rules: every interactive element keyboard-reachable with a
visible `--ring` focus; hover states subtle (surface-hover / primary-hover);
disabled states visibly muted + `aria-disabled`; destructive actions use
danger token + confirmation dialog naming the consequence; forms show
field errors inline (RHF + Zod) and a summary toast on failed submit.

## 5. Layout & responsive behavior

Breakpoints: `sm 640 · md 768 · lg 1024 · xl 1280` (Tailwind defaults).
Works 320px → wide desktop. Reflow, don't scale.

- **Desktop (≥1024):** collapsible icon/expanded sidebar (240px/64px),
  top bar (search, org switcher, notifications, user menu, theme toggle),
  content max-width none (fluid with 32px padding; analytics grids span).
- **Tablet (768–1023):** compact sidebar (icons), 2-column card grids
  collapse to 1–2, tables keep columns but hide low-priority ones via
  responsive column visibility (not horizontal scroll) where feasible.
- **Mobile (<768):** top bar + hamburger → left Sheet drawer nav;
  single-column forms (full-width fields, stacked labels); request/work
  order lists become **cards** (title, status, priority, due, assignee) —
  tables are not squeezed; dialogs become full-screen sheets on small
  screens; drawers use bottom-safe padding + safe-area insets; tap targets
  ≥ 40px height for primary controls.
- Horizontal overflow is a bug: `min-w-0` on flex children, wrapping
  toolbars, `overflow-x` only inside explicitly scrollable table regions.
- Charts (Recharts) resize via ResponsiveContainer and simplify on small
  screens (fewer ticks, legend below).

## 6. Motion

Purposeful and short: 150–200ms ease-out for dialogs/sheets/menus,
100ms hover transitions, skeleton shimmer for loading, toast slide-in.
Respect `prefers-reduced-motion` (disable non-essential animation).
No page-load choreography, no parallax, no animated counters that delay
data comprehension.

## 7. Iconography & imagery

Lucide icons only (stroke 1.5–2, 16px UI / 20px nav). No emoji as UI
icons. Domain icon map (wrench, clipboard-list, calendar-clock, map-pin,
package, bell, chart) fixed in Phase 3 component work. Avatars: initials
fallback with deterministic neutral tint (no random hues).

## 8. Content & tone

Plain, operational language. Buttons verb-first ("Create request",
"Approve request"). Empty states explain what belongs here + the CTA.
Errors say what happened and what to do next. Dates via Intl with org
timezone; relative times ("2h ago") paired with absolute on hover/detail.
