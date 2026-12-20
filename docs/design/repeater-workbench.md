# Repeater workbench: design

Status: proposal, written against `workbench` at `f9ec15c`. No product code is changed by this document.

Five backend branches are being built in parallel while this is written: `wb-route`, `wb-reach`, `wb-markers`, `wb-decode`, `wb-sim`. Section 4 proposes shapes for what they build. **This document will be reconciled with what those branches ship**; where a shipped name differs, the shipped name wins and this document is edited, not the code.

Wireframes are SVG files in [`workbench/`](workbench/). They are wireframes: they fix structure, content and states, not final spacing or colour values. All names in them (Pine Hill RPT, Old Mill RPT, Lighthouse RPT, Ridge RPT, Silo RPT) are invented.

| File | Shows |
|---|---|
| [`connection-header.svg`](workbench/connection-header.svg) | Wireframe A: header and route strip in three states |
| [`workbench-links-desktop.svg`](workbench/workbench-links-desktop.svg) | Wireframes A, B, E at 1440 px: header, time bar, Direct and Remote lanes, drawer |
| [`workbench-links-phone.svg`](workbench/workbench-links-phone.svg) | The same at 390 px, three screens |
| [`topology-polar.svg`](workbench/topology-polar.svg) | Ringed topology and polar view |
| [`experiment-ab.svg`](workbench/experiment-ab.svg) | Wireframe C: markers, A/B, change table, heatmaps, run list |
| [`aiming-view.svg`](workbench/aiming-view.svg) | Wireframe C: phone aiming view and "mark position" |
| [`manage.svg`](workbench/manage.svg) | Wireframe D: settings, console, clock, session, panels |
| [`page-wide.svg`](workbench/page-wide.svg) | Wireframe E: command palette, table view, URL state, scrubber |

Sources of fact used here: the UX audit of `/nodes/<key>/admin` (`ux-audit.md`, tags [R] rendered, [C] read in code), the research on other tools (`ux-inspiration.md`), and the code at the paths named below. Where this document says "I read" it means the file named; where it says "assumed" it was not checked.

---

## 1. Problems, ranked

From the audit, in the audit's order. "Where" gives the evidence. Nothing here is copied from real data: the audit ran against the built-in simulator, and the descriptions say what the screen shows, not values.

1. **The top of the page says nothing about reachability or route.** The first thing on screen is a paragraph, four navigation buttons and the Performance card. "When did it last answer, and by what route?" is split between the page header (last heard), the Path tab (route) and the Status card (about 3,000 px down). [R]
2. **Direct and remote are not distinguished.** Out path, hop count and hash size live on other tabs. The "Neighbour links" table mixes two sources (neighbour table, trace) in one row without saying which gave a number. The "Link to my radio" chart is empty for any repeater reached through a relay, because `internal/api/links.go:101` accepts only the trace paths `[R]` and `[R, X, R]`, and the page does not say why. A null hop count renders as nothing. [R][C]
3. **A repeater with no data looks healthy.** A repeater that never replied shows "Neighbours heard 0" and "Reboots 0" in the same style as real zeros. Nothing compares a timestamp with an expected interval, so a repeater that was switched off keeps showing its last good numbers with only small grey "as of" text. [R][I]
4. **Key figures are repeated and ungrouped.** Noise floor, error share and airtime appear as tiles, as charts and in a 17-row Status list. Link margin per neighbour does not appear at all, only two raw SNR figures. [R]
5. **Raw dB, no thresholds.** SNR cells are uncoloured, so -9 dB reads like +10 dB. There is no decode-limit marker, so a red -8 dB link to a first-hop relay is unexplained. The radio's spreading factor (SF) is never used to compute a margin. [C][R]
6. **Antenna before/after is only "this period against the previous period".** No way to pin two dates, no marker for an antenna move, and "neighbours heard +2" is labelled better although more neighbours can be worse after a power change. [C][R]
7. **Density and wasted space.** About 3,800 px tall on desktop and 7,300 px on a phone, about 14 charts, an empty console box, a full card around each single button. [R]
8. **Truncated and clipped values** in the Status card and the Neighbour links table on a phone. [R]
9. **"Auto refresh" is misnamed and login state is lost on reload.** One control hides two different things (re-read stored data, ask the repeater). The login result lives in `useState` at `RepeaterTab.tsx:19`. [C][R]
10. **Functions are scattered and duplicated.** Neighbours appear in three places; link test, trace, repeat trace, discovery and network links are under other pages; clock state is only under Health; settings are raw CLI strings. [R][C]
11. **Inconsistent controls and time formats.** [R]
12. **Accessibility:** `text-zinc-500` helper text is about 4.0:1 on near-black (below 4.5:1) [I]; SNR pills and status dots carry meaning by colour alone [C]; drag-to-zoom looks mouse-only [I].
13. **Phone layout:** one 7,300 px column; the most common action (check status) is furthest away; a table scrolls sideways. [R]
14. **The Repeaters list shows no operating state** (no uptime, noise, battery or last-status time; Login column shows "-"). [R]
15. **Destructive cards (Share, Remove contact) sit on the repeater's Overview tab.** Low impact; not addressed here.

Problems 1 to 6 are what the workbench is for. 7 to 13 fall out of the new structure. 14 is addressed by the reachability endpoint (section 4.2) being usable by the Repeaters list. 15 is out of scope.

---

## 2. Definitions and states

These words are used in the UI, the API and the code. They mean exactly this.

### 2.1 Direct and remote

- **Direct**: a measurement over one radio hop.
  - (a) *my radio <-> this repeater*, when the repeater is heard at zero hops.
  - (b) *this repeater <-> one of its zero-hop neighbours*.
- **Remote**: anything that crosses at least one relay.
  - (a) the route HopLight uses to reach this repeater when it is not zero-hop, with every relay named.
  - (b) nodes that this repeater reaches only through relays.
- **Source**: where a number came from. One of: `advert` (an advert's SNR at my radio), `neighbours` (the repeater's own neighbour table), `trace` (a trace packet), `status` (a status reply), `packet` (any other packet heard from it). Every number on the page shows its source.
- **Age**: now minus the time the *measurement happened*, not the time it was fetched. For a neighbour-table reading the time is the snapshot time minus `heard_secs_ago`, as `repeaterLinks` in `internal/api/links.go` already computes.

Rules that keep the two apart:

- "Direct link" rows come only from zero-hop evidence: neighbour-table rows, and trace segments between the repeater and one other node. A node seen only in a packet path is never drawn as a link; it appears in the Remote lane as "reached through".
- A segment with no reading is drawn as unknown (dotted, "no reading"), never as zero or as the last known value without its age.

### 2.2 Route of my radio to this repeater

Input: `Contact.out_path_len` (-1 = unknown, flood) and `Contact.last_hops` (hops in the path of the last packet heard from it, null if never heard), from `web/src/api/types.ts:254` and `internal/store`.

| `route.kind` | Rule | Badge |
|---|---|---|
| `direct` | `out_path_len == 0`, or (`out_path_len < 0` and `last_hops == 0`) | `DIRECT` |
| `remote` | `out_path_len > 0`, or (`out_path_len < 0` and `last_hops > 0`) | `REMOTE (N relays)`; N is `out_path_len`, else `last_hops` |
| `unknown` | `out_path_len < 0` and `last_hops` is null | `ROUTE UNKNOWN` |

**Mismatch flag**: shown when `out_path_len >= 0`, `last_hops` is not null and `out_path_len != last_hops`. The return path of a packet can legitimately differ from the stored outbound path, so the text is advisory: "stored out path has 2 relays (7a, c3) but the last packet from it arrived with 3 hops". It links to the Path tab. This is the check the audit found missing (section 2 of the audit).

### 2.3 Margin

`margin_db = snr_db - decode_limit_db(sf)`, where `sf` is the spreading factor of *my radio* when the sample was taken, and `decode_limit_db` is the table in section 4.4 (SF8: -10 dB).

Margin bands, one function `marginLevel(m)` in `web/src/lib/signal.ts` returning the existing `SignalLevel` type, so `LEVEL_COLOR`, `LEVEL_PILL` and `LEVEL_TEXT` keep working:

| Band | Margin | `SignalLevel` | Word shown | Extra mark |
|---|---|---|---|---|
| solid | `>= 10` dB | `good` | "solid" | none |
| thin | `>= 3` and `< 10` | `fair` | "thin" | none |
| marginal | `>= 0` and `< 3` | `poor` | "marginal" | none |
| below limit | `< 0` | `poor` | "below limit" | red diagonal hatch |
| unknown | no reading | `unknown` | "no reading" | dotted fill |

Colour is never the only carrier: every band has the word and (for the last two) a pattern. The 10 dB and 3 dB cut-offs are defaults (open question 2). The existing `snrLevel()` (>= 5 good, -5..5 fair, < -5 poor) is kept for contexts that have no spreading factor.

Two properties of the data the UI must respect:

- *Survivorship*: a neighbour-table SNR exists only for packets that decoded, so it is rarely below the limit. A repeater that hears a neighbour "at +3 dB margin" may hear only a fraction of that neighbour's packets. The reply rate (traces answered out of traces sent) is shown beside every gauge for that reason.
- *Direction*: each direct link has two numbers, **repeater hears neighbour** (neighbour table, `rx_snr` in `LinkSample`) and **neighbour hears repeater** (trace `R > X > R`, `tx_snr`). Either can be missing. The weaker side decides the colour of a link.

### 2.4 Reachability states

Computed server-side (section 4.2) so that the Repeaters list, the API and the exporter agree.

Inputs, all in Unix milliseconds, for one repeater key:

- `R = last_reply_at`: the newest time the repeater answered a request HopLight sent to it. A reply is any of: status, telemetry, neighbours, ACL, owner-info, login, remote CLI, or a trace that came back with `ok = true` and that repeater as its target.
- `H = last_heard_at`: the newest time any packet from it was received (adverts, replies, relayed floods originating at it). This is `contacts.last_seen` (seconds in the store, multiplied by 1000). `H >= R` always, since a reply is a packet from it.
- `W = reply_window`: `max(6 h, 3 x HOPLIGHT_REPEATER_POLL)` when polling is on, else 6 h.
- `HW = heard_window`: 24 h.

Rules, evaluated top to bottom, first match wins:

| # | State (`state`) | Label | Rule |
|---|---|---|---|
| 1 | `never_replied` | Never replied | `R` is null. Sub-text: "heard 14 min ago" if `H` is set, plus the count of attempts if any. |
| 2 | `answering` | Answering | `now - R <= W` |
| 3 | `heard_not_answering` | Heard but not answering | `now - R > W` and `now - H <= HW` |
| 4 | `silent` | Silent since `<time>` | otherwise (`now - R > W` and `now - H > HW`). `<time>` is `max(R, H)`, formatted relative ("2 d 4 h") with the absolute time on hover. |

Notes:

- The state describes what has been *observed*. It does not claim the repeater is off. Rule 3 can also mean "nobody asked recently" when polling is off. The response therefore carries `attempts_since_reply` (requests sent after `R` that got no reply) and the UI always prints "last reply `<age>`, last asked `<age>`" under the chip, so the operator can tell "3 requests unanswered" from "not asked since".
- A repeater polled every 15 min that misses one reply stays `answering` for up to `W` (6 h at the minimum). That is deliberate: a single lost packet over relays must not flip the chip. The window is returned in the response and shown in the chip's tooltip.
- States are text first: the chip always shows the label, the colour (green, amber, red, grey) and an icon are redundant.

---

## 3. Page structure

Entry point: node page for a repeater or room server, route `nodes/:key/:tab` with `tab = admin` (`web/src/App.tsx:71-72`). The tab keeps the route `admin` so links and bookmarks continue to work; its label changes from "Manage repeater" to **Workbench** (rooms: "Workbench" too, with the lanes hidden when the room has no neighbour table; assumed, a room server has no neighbour table in the current code, which only calls `neighbours` for repeaters).

Inside the tab, three views chosen by `?view=links|experiment|manage` (default `links`): **Links**, **Experiment**, **Manage**. The connection header and the time bar sit above all three. Overview, Path and Adverts remain sibling tabs of the node page, unchanged.

```
NodeDetailPage (existing)
 └ tab "admin"  → Workbench (new)
     ├ ConnectionHeader       always visible, sticky on phone
     ├ TimeBar                always visible (range, brush, markers, scrubber)
     └ view
        ├ links       DirectLane | RemoteLane, TopologyPanel, PolarPanel, NeighbourDrawer
        ├ experiment  MarkerBar, CompareBar, ChangeTable, ChartGrid, Heatmaps, RunList, AimingView (entry)
        └ manage      SessionPanel, SettingsForm, Console, ClockCard, StatusPanel, TelemetryPanel, OwnerAclPanel
```

### 3.A Connection header ([`connection-header.svg`](workbench/connection-header.svg))

Component `ConnectionHeader` containing `ReachChip`, `RouteStrip`, `ActionBar`, `PaceMeter`.

- **ReachChip**: one of the four states of 2.4, with the sentence next to it: "last reply 2 min ago (status). Expected every 15 min." (the expectation shown only when polling is on).
- **Badge**: `DIRECT` or `REMOTE (N relays)` or `ROUTE UNKNOWN` from 2.2. The mismatch flag, when set, is a full-width amber bar under the strip with the sentence of 2.2.
- **RouteStrip**: nodes left to right: *my radio -> relay 1 -> ... -> the repeater*. Each node is a box with its name and a second line (`SF8, limit -10`, `relay 1, hash 7a`, `repeater, 3 hops`). A relay whose hash resolves to several candidates is drawn dashed with "?" and opens the candidate list on activation (this reuses what `PathChain` already does, `web/src/components/PathChain.tsx`). Between boxes is a segment:
  - line colour = band of the *weaker* direction (2.3), thickness constant, dashed when below limit;
  - above the line `-> +3.4 dB  margin +13.4` (forward, heard by the next node), below `<- +5.1 dB  margin +15.1` (return);
  - under the line, a small caption: source and age ("trace, 3 min ago") and the band word;
  - no reading in a direction: the text is "unknown" and the line is dotted grey; the strip never draws a number it does not have;
  - **in-flight animation**: while a request to this repeater is in flight (trace, status, login, CLI), a dot travels along the strip from my radio at the pace of the real hops; on a reply it flashes the segment it came back over, on timeout it stops at the last segment that has an acknowledgement and turns amber. It listens to the existing WebSocket event stream (`web/src/api/ws.ts`) and uses SVG animation, no library. With `prefers-reduced-motion` the dot is replaced by the text "waiting for reply, 12 s".
  - Direct case: two boxes and one segment, plus the advert line "last advert 6 min ago, SNR +3.1 dB, source: advert".
- **ActionBar**: primary **Request status** (one packet), then **Trace route**, **Link test** (opens `/diagnostics/link-test?repeater=<key>` as today), **Reset path**, and a **More** menu holding the items that exist today as links: Trace to it (`/diagnostics?hops=`), Neighbour discovery, Network links (`/health?tab=links`), Repeat trace. Nothing that exists today is removed (section 5.3 table).
- **PaceMeter**: transmit pacing, visible next to the buttons. Source: the existing `GET /api/v1/diag/policy` (`min_spacing_secs`, `running_id`, `internal/api/diagapi.go:130`) plus a new field `tx` described in 4.5: `next_slot_in_ms`, `queued`, `user_remaining_this_minute`. It prints "Ready to transmit", or "Next transmit in 11 s, 1 ahead in the queue", and a bar that fills as the slot approaches. A button whose action needs a slot is not disabled while waiting; it queues and the meter shows the wait (the server already queues up to `maxTxQueue` = 20 s, `internal/radio/pace.go:16`).
- Phone (390 px): the strip turns vertical (three screens in [`workbench-links-phone.svg`](workbench/workbench-links-phone.svg)); the primary button and "Trace route" stay, the rest go under a **More** button; the header is not sticky but the state chip is repeated in the page top bar.

### 3.B Two lanes ([`workbench-links-desktop.svg`](workbench/workbench-links-desktop.svg), [`topology-polar.svg`](workbench/topology-polar.svg))

**Direct links lane** (`DirectLane`). One row per zero-hop neighbour of this repeater, as of the cursor time (3.E). Columns:

| Column | Content |
|---|---|
| Neighbour | name, hash, type; links to the node page |
| Margin gauge (`MarginGauge`) | two-sided, see below |
| 7 d (`SnrSparkline`) | median SNR per bucket over the range, with the decode limit as a dashed line; whichever direction is weaker |
| Replies | traces answered / sent in range, e.g. `11/20` |
| Source | `trace`, `neighbour table`, or `none` |
| Age | of the newest reading |

**MarginGauge**: a horizontal diverging bar. The centre line is the **decode limit** (margin 0). The left half is *repeater hears neighbour*, the right half *neighbour hears repeater*. Each half is 20 dB wide. A bar grows away from the centre by the margin, coloured by band, with the number at its end. A negative margin is a short red hatched stub on the opposite side of the line. A missing direction is a dotted outline labelled "no reading". A row where one side is a band or more worse than the other gets a "one-sided" flag with text. Rows sort by their weaker side, worst first; the sort is a header control with keyboard access.

Row states: `never heard` (known neighbour, no reading in range: dotted gauge, red text), `no data` (sparkline empty), `stale` (age over twice the neighbour poll interval: age is amber with the word "stale").

**Neighbour drawer** (`NeighbourDrawer`, a right-hand drawer on desktop that covers the Remote lane, a bottom sheet on a phone): opened by click or Enter on a row or by selecting a node in the topology or polar view. Contents:
1. History chart of both directions over the range with the limit line and the markers, brush-linked to the time bar.
2. Distribution of SNR per direction, as box plots (quartiles, 5 to 95 % whiskers) with the limit line (`SnrDistribution`).
3. Past traces through this link, newest first, with ok/fail, both SNRs, duration; each links to the run if `run_id` is set.
4. Actions: trace to this neighbour (`POST /diag/trace` with `[R, X, R]`), add a marker for it, open in Experiment.

**Remote lane** (`RemoteLane`):
1. *Route HopLight uses to reach this repeater*: the current stored route, and the route history (since, relays, kind) from `contact_paths` (4.1), each row with sent/delivered counts when the messages carry the path (assumed possible from `messages.path_len`; shown as "-" when not).
2. *Per-hop SNR per segment of the last trace*: `HopSegmentList`, one line per segment with a mini two-sided gauge, same rules as the Direct gauge.
3. *Reached only through this repeater*: nodes that, in every advert or message observed in range, arrived with this repeater's hash in their path; each row says how many hops beyond, and the evidence ("path of a heard advert", "path of a heard message", "trace"). These are claims with evidence and age, and are not drawn as links in the topology view unless a trace proved a link.

**TopologyPanel**: ringed view centred on this repeater, built with Cytoscape (`cytoscape` is already a dependency, with its built-in `concentric` layout; `web/src/features/topology/graph.ts` already builds elements from `/network/topology`). Ring 1 is the zero-hop neighbours, ring 2 one relay beyond, ring 3 two. Solid edges are measured links (width and colour from the weaker margin, label with the number); dotted edges are seen only in a path. A node with no reading is a dashed grey ring. Selection is shared with the lane (3.E).

**PolarPanel**: bearing and distance from this repeater, reusing the Health antenna plot. Today `PolarPlot` is a private function in `web/src/features/health/AntennaTab.tsx:19` taking `nodes: HeardNode[]`. The design extracts it to `web/src/components/PolarPlot.tsx` with the same sector wedges and rings and a new optional prop `marks?: PolarMark[]` (`{id, km, bearing, level, label, selected}`), and `AntennaTab` imports it, so Health keeps working. Nodes without a position are listed under the plot ("3 not shown: no position").

On desktop the two panels are side by side below the lanes; on a phone they are two segmented tabs.

### 3.C Experiment ([`experiment-ab.svg`](workbench/experiment-ab.svg), [`aiming-view.svg`](workbench/aiming-view.svg))

Purpose: find the best antenna position by comparing before and after. Nothing in this view transmits, except the aiming view (which says so).

- **MarkerBar**: operator markers (4.3) as chips with kind, label and time; "+ Mark now" opens a form (label, optional note, kind, optional time, default now). Markers are drawn on **every** time chart on the page (flag at the time, label on hover and focus) and in the brush strip.
- **CompareBar**: choose windows A and B: "Use two markers" (A is from the previous marker to marker M, B from M to the next marker or now), or "Custom windows" (two range pickers), "Swap A/B".
- **Same-hours warning**: shown when the windows differ by more than 25 percentage points in the share of samples taken between 06:00 and 18:00 local time, or differ in weekday/weekend mix by more than one day. Text names the difference ("A includes 4 nights, B includes 3 nights and a weekend day"). Buttons: "Match hours of day" (restrict both windows to hours both have) and "Dismiss".
- **Chart with difference shading** (`CompareChart`): both windows plotted on one axis, offset so A and B overlay by time-within-window, with real dates in the tooltip. Dashed median lines; the area between the medians is shaded and labelled ("median +4.2 dB better"). Marker flags remain.
- **ChangeTable** (`ChangeTable`): one row per neighbour with `Neighbour | Change | n A / n B | Verdict`. Change is median(B) minus median(A) of the margin (in dB; the SF is the same in both windows or the row is flagged). Verdict rule:
  - `improved` or `worse` when `|change| > max(IQR_A, IQR_B)` **and** `n_A >= 8` **and** `n_B >= 8`;
  - otherwise `within scatter`, with the footnote "change +0.6 dB against IQR 2.4 dB, n = 22 / 19. Not a result".
  - If a neighbour has fewer than 8 samples in either window, the verdict is `too few samples` (not `within scatter`, which would claim a measurement).
  Aggregate tiles from today's Performance card are kept but no longer say "more neighbours heard is better"; they show the number with no verdict word, and the neighbour-count tile has a "gained / lost" list (names) instead.
- **Heatmaps** (`HourDayHeatmap`): hour of day (24 columns) by day (rows), cell = median of samples in that hour, colour = margin band for SNR heatmaps and a sequential scale for noise floor. Blank cell = no sample (dotted). Marker flag drawn across the rows at its time. Every cell is a focusable button with a tooltip (value, n, window); the heatmap has a table view like every chart. Heatmaps shown: SNR repeater hears the selected neighbour, SNR neighbour hears repeater, noise floor.
- **RunList** (`RunList`): link-test and repeat-trace runs for this repeater from `GET /diag/runs` filtered client-side by `params.repeater` (the endpoint exists, `internal/api/diagapi.go:24`; a server-side `?repeater=` filter is added in 4.6). Each run shows time, kind, trace counts, median SNRs both ways and a gained/lost summary, and "Use as window A/B". This absorbs what `/diagnostics/runs` shows for this repeater.
- **AimingView** (`AimingView`): full-screen on a phone, entered from the Experiment tab or from a trace row. Large numerals (84 px) for *I hear it* and *it hears me* (SNR in dB, with margin and band word below), peak hold per direction (tap resets), a 60-second trend strip for both directions, the word "rising / steady / falling" from the slope of the last six replies with a 1 dB dead band, an optional tone, and a **paced repeat-trace loop**: it sends a trace along the repeater's current route (`[R]` when direct, `[a, b, R, b, a]` behind relays) at the radio's paced interval (30 s default), shows the countdown and the queue, and a "Stop traces" button. It never sends faster than the pace; it uses the repeat-trace endpoint (`POST /diag/repeat-trace`, `PermDiagnose`) so the run is recorded and appears in the run list. **Mark position** (one tap, 64 px high) creates a marker of kind `position`, labelled "position N", whose note carries the median of the replies since the previous mark; the screen then shows the list of marked positions with a gauge each and "best so far". Sound: off by default, pitch follows margin, one short beep per reply, needs a tap to start (browser autoplay rule), Web Audio API only. Vibration is not used. The screen stays awake with the Screen Wake Lock API where it exists; otherwise a one-line note says it may sleep. This reads at arm's length: numerals, word and colour carry the same meaning.

### 3.D Manage ([`manage.svg`](workbench/manage.svg))

- **SessionPanel** (replaces `LoginCard`): shows "Logged in as admin, firmware level 9, logged in 12 min ago, not re-checked, node clock ..." when a stored session exists, else the login form. The login result is stored server-side (4.7) so a reload keeps it; a later failed request marks it `expired`. No packet is sent on page load to re-check. "Log in again" and "Forget saved password" remain.
- **SettingsForm** (new, replaces the raw-string-only way of changing settings): fields name, frequency, bandwidth, spreading factor, coding rate, TX power, advert interval, flood advert interval, flood max hops. "Read from repeater" issues the matching `get ...` commands one at a time through `POST /contacts/{key}/cli` (paced; progress shown), fills the form and records the read time. Changed fields get an amber outline and "changed". **Diff before apply**: a box listing `- tx 20` / `+ tx 17` for each changed field; Apply sends one `set ...` command per changed field, then reads each back and shows "confirmed" or "repeater reports 20". Radio field changes (frequency, bandwidth, SF, coding rate) show a warning that they can cut the repeater off, and need a typed confirmation. A successful apply creates a marker of kind `config` automatically (so changes appear on the charts). The exact `set` syntax per field is *assumed* from the existing console suggestions (`get radio`, `get tx`, `get name`, `get advert.interval`, `get flood.max` in `CliCard.tsx`) and must be verified against the firmware and the simulator in the build step (open question 6).
- **Console** (`Console`, replaces `CliCard`): same endpoint, same permission; adds command history (Up arrow, in-browser), the 11 existing suggestions as chips, a pace line, and state-changing commands (`reboot`, `set ...`, `erase`) ask for confirmation first.
- **ClockCard** (`ClockCard`, new): repeater clock (from the last login result or `clock`), HopLight host clock, drift with the same thresholds as `NodeClock.status` (`ok | drift | wrong | unset`, `web/src/api/types.ts:936`), and a **Sync clock** button (sends `clock sync`).
- **StatusPanel**, **TelemetryPanel**, **OwnerAclPanel**: compact panels (replace `StatusCard`, `TelemetryCard`, `OwnerCard`, `AclCard`). Each reads stored data first (status and LPP history already exist through `GET /contacts/{key}/history`) and has one **Request** button. The Status panel shows four figures (battery, uptime, noise floor, TX airtime) and "More" opens a table of the other rows. Telemetry shows the stored values with their age, which the current card does not.

Phone order: SessionPanel, StatusPanel, ClockCard, SettingsForm, Console, TelemetryPanel, OwnerAclPanel.

### 3.E Page-wide ([`page-wide.svg`](workbench/page-wide.svg))

- **One range and one selection in the URL.** `?view=&from=<ms>&to=<ms>&sel=<neighbour hash>&m=<marker ids>&cursor=<ms>&sf=<n>`. Hook `useWorkbenchState()` in `web/src/features/nodes/workbench/useWorkbenchState.ts` wraps `useSearchParams` from `react-router` and is the only writer. The range replaces the local range state in `RepeaterPerformance.tsx`. A **brush** on the overview chart sets `from/to`; a click on a row, a topology node or a polar dot sets `sel`; the **Link** button copies the URL. Every chart, table and panel reads this state; opening a URL reproduces the view.
- **Timeline scrubber** (`TimelineScrubber`): a cursor on the overview strip. While the cursor is not "now", a banner says "Viewing Dec 18 21:40, not live", and the header, both lanes, topology and polar view show the neighbour set, margins and route as stored at the cursor time (from `route` and `ts` on each sample, 4.1). Play, step (left/right arrow), speed. It reads stored samples only and transmits nothing.
- **Command palette** (`CommandPalette`, Ctrl+K or `/`; a search icon on a phone): lists neighbours, markers, runs, times and commands ("Show only silent neighbours", "Compare marker M1 with M2", "Request status"). Commands that transmit say "sends one packet" and still wait for their slot. Implemented as a listbox with a combobox input, no new library.
- **Table view for charts**: every chart has the Chart/Table toggle. `PerfChart.tsx` already has a table toggle (audit, section 1, row 4); it becomes the shared `ChartCard` behaviour, and the table gets sortable headers, per-row focus and "Copy as CSV".

---

## 4. Data model and API

Style notes read from the code: handlers live in `internal/api/*.go`, routes are mounted in `mountMesh` (`internal/api/mesh.go:76`) with `auth.Require(<permission>, handler)`; the permissions are `read`, `messages:send`, `network:diagnose`, `repeater:admin`, `radio:config`, `radio:secrets`, `admin` (`internal/auth/roles.go`); writes call `s.audit(r, "<action>", target, details, outcome)`; times are Unix milliseconds on server-side records and Unix seconds on `contacts.last_seen` and `first_seen`; `since=` takes a Go duration or Unix milliseconds (`sinceParam`, `internal/api/mesh.go:198`); JSON bodies are decoded strictly; errors are `{"error", "code"}`; every operation is in `internal/api/openapi.yaml` with `x-permission`; the store has numbered migrations in `internal/store/migrations/` (`0001_init.sql` to `0003_advert_seen.sql`). New migrations are `0004_...` and up; if two branches claim the same number, the later merge renumbers.

### 4.1 Route and target on every measurement (`wb-route`)

Today (read in `internal/store/migrations/0001_init.sql:200-222`, `internal/store/mesh.go:1018-1087`, `internal/api/links.go`):
- `traces(id, ts, user_id, run_id, hash_size, path, ok, snrs, duration_ms, error)`; `TraceRecord` has the same fields; no target, no route.
- `neighbors(id, repeater_key, neighbor, snr, heard_secs_ago, ts)`; one batch of rows per fetch, so history is kept (`NeighborHistory`).
- `repeaterLinks` recognises a trace only when `len(path) == 1 && is(path[0])` or `len(path) == 3 && is(path[0]) && is(path[2]) && !is(path[1])`.
- `LinkSample` has `ts, peer, source, ok, tx_snr, rx_snr`; the companion is `peer == ""`.
- Out path changes are not logged: `contacts.out_path` is overwritten (`SetContactPath`, `internal/store/mesh.go:298`).

Proposed schema, `internal/store/migrations/0004_route.sql`:

```sql
-- NULL means "not recorded" (rows from before this migration); '' means "no relays" (direct).
ALTER TABLE traces    ADD COLUMN target TEXT;   -- hex key or prefix of the node the trace is about
ALTER TABLE traces    ADD COLUMN route  TEXT;   -- relays between my radio and the target, comma-separated hex
ALTER TABLE neighbors ADD COLUMN route  TEXT;   -- relays between my radio and the repeater when the snapshot was fetched
CREATE TABLE contact_paths (                    -- log of every change of a contact's out path
    id         INTEGER PRIMARY KEY,
    public_key TEXT    NOT NULL,
    ts         INTEGER NOT NULL,                -- ms
    path_len   INTEGER NOT NULL,                -- -1 = flood
    path       TEXT    NOT NULL DEFAULT '',
    source     TEXT    NOT NULL                 -- 'radio' | 'manual' | 'discover' | 'reset'
);
CREATE INDEX contact_paths_key ON contact_paths(public_key, ts);
```

Old rows stay `NULL`: the code never guesses a route for them. The UI shows "route not recorded" for samples older than the migration and the Direct lane then treats a sample as direct only when it came from the neighbour table of a repeater whose out path (from `contact_paths`, else the current one, marked "assumed") was zero hops.

Go changes:
- `store.TraceRecord` gains `Target string \`json:"target"\`` and `Route []string \`json:"route"\``; `nil` is "unknown" (JSON `null`), empty non-nil slice is direct. `InsertTrace` writes both.
- `store.Neighbor` gains `Route []string \`json:"route"\``; `ReplaceNeighbors(ctx, repeater, ns, route []string)` takes the route of the fetch.
- `store.SetContactPath` also appends to `contact_paths`.
- `radio.Service.Trace(...)` fills `Target` and `Route` from the trace path: for an odd-length path that reads the same both ways (the `traceTarget` rule in `internal/tsdb/tsdb.go:88`), `target = path[k]`, `route = path[:k]` where `k = len(path)/2`; for any other path `target = ""`, `route = nil`.
- `radio.Service.Neighbours` / `Status` / `Telemetry` / `Login` record the route from the contact's `out_path` at request time (decoded as `decodeOutPath` does in `web/src/features/nodes/nodeUtils.ts`; the Go decoder to reuse is in `internal/hops` or `internal/radio/paths.go`, which I did not read, so the branch picks it).
- A shared function `diag.Segments(path []string, snrs []float64) []Segment`, where `Segment{From, To string; Fwd, Rev *float64}` and `From` is `"self"` for the companion, implements: for a trace of `n` hops, `snrs` has `n + 1` entries (the existing code depends on that: `[R]` uses `SNRs[0]` and `SNRs[1]`); `snrs[i]` for `i < n` is the SNR at which `path[i]` heard its predecessor (the companion for `i = 0`), and `snrs[n]` is the SNR at which the companion heard `path[n-1]`. For a palindromic path the segment between `path[i-1]` and `path[i]` has `Fwd = snrs[i]` and `Rev = snrs[n-i]`. This reproduces both cases the code handles today (`[R]` and `[R, X, R]`) and extends to `[a, b, R, b, a]`.
- `repeaterLinks` uses `diag.Segments` and emits a `LinkSample` for each segment with the repeater at one end (`peer` = the other end; `peer = ""` stays for the companion). `LinkSample` gains `route: string[] | null` and `seg: "direct" | "relayed"` (`relayed` when the route of the sample is non-empty, so that the "Link to my radio" chart can draw remote repeaters and say so).

New endpoint `GET /api/v1/contacts/{key}/route?since=` (`read`), registered next to `links` in `mountMesh`:

```json
{
  "kind": "remote",
  "relays": [{"hash": "7a", "key": "<64 hex or null>", "name": "Lighthouse RPT", "by": "unique"},
             {"hash": "c3", "key": null, "name": null, "by": "unknown"}],
  "out_path_len": 2, "last_hops": 3, "mismatch": true,
  "history": [{"since": 1766000000000, "until": null, "relays": ["7a","c3"], "kind": "remote", "sent": 9, "delivered": 7}],
  "segments": [
    {"from": "self", "to": "7a", "fwd": {"snr": -1.5, "ts": 1766584000000, "source": "trace"},
                                 "rev": {"snr": 0.2,  "ts": 1766584000000, "source": "trace"}},
    {"from": "7a", "to": "c3", "fwd": null, "rev": null}
  ],
  "reached_through": [{"key": "<64 hex>", "name": "Hill Top RPT", "hops_beyond": 2, "evidence": "advert_path", "last_at": 1766580000000}]
}
```

`by` takes the `PathHop.by` values already in `web/src/api/types.ts:894` (`unique | link | distance | recent | unknown`). `evidence` is `advert_path | message_path | trace`. `reached_through` is computed from `advert_observations.path` (comma-separated hop hex, `internal/store/migrations/0001_init.sql:163`) and message paths: a node qualifies when every observation of it in range has the repeater's hash in its path, `hops_beyond` is the number of hashes after the repeater's. `sent`/`delivered` are null when the messages do not record the path. Segments are the *latest* reading per direction in `since`.

TypeScript: `RouteReport`, `RouteSegment`, `RouteReading` in `web/src/api/types.ts`; `LinkSample` gains `route?: string[] | null`; `TraceRecord` gains `target?: string` and `route?: string[] | null`. Hook `useRoute(key, since)` in `web/src/api/hooks.ts`, key `qk.route(key, since)` in `queryKeys.ts`.

### 4.2 Reachability summary (`wb-reach`)

New columns, `0005_reach.sql` (the name may change; see the note above):

```sql
ALTER TABLE contacts ADD COLUMN last_reply_at   INTEGER;   -- ms
ALTER TABLE contacts ADD COLUMN last_reply_kind TEXT;      -- 'status'|'telemetry'|'neighbours'|'acl'|'owner'|'login'|'cli'|'trace'
ALTER TABLE contacts ADD COLUMN last_attempt_at INTEGER;   -- ms, last request transmitted that expects a reply
ALTER TABLE contacts ADD COLUMN attempts_since_reply INTEGER NOT NULL DEFAULT 0;
```

`radio.Service` updates them in one place, where a reply or a timeout for a contact-scoped request is observed (`Login`, `Status`, `Telemetry`, `Neighbours`, `ACL`, `OwnerInfo`, `RemoteCLI`, `Trace`). They are cheap to maintain and cannot be derived afterwards, because logins and CLI replies are not stored today.

`GET /api/v1/contacts/{key}/reach` (`read`):

```json
{
  "state": "heard_not_answering",
  "since": null,
  "last_reply_at": 1766570000000, "last_reply_kind": "status",
  "last_heard_at": 1766583000000,
  "last_attempt_at": 1766583600000, "attempts_since_reply": 3,
  "reply_window_secs": 21600, "heard_window_secs": 86400,
  "expected_interval_secs": 900,
  "route": { "kind": "remote", "hops": 2, "out_path_len": 2, "last_hops": 3, "mismatch": true },
  "sf": 8, "decode_limit_db": -10
}
```

`state` is one of `answering`, `heard_not_answering`, `silent`, `never_replied` by the rules in 2.4. `since` is set only for `silent` (`max(last_reply_at, last_heard_at)`). `expected_interval_secs` is `HOPLIGHT_REPEATER_POLL` (null when polling is off). The full route (relays, segments) stays in `/route`; `route` here is the summary. Implementation: pure function `diag.Reach(in ReachInput, now time.Time) ReachState` in `internal/diag/reach.go`, table-tested over the rule order.

Batch form for the Repeaters list (problem 14): `GET /api/v1/network/reach?type=2` (`read`; `type` is the node type, 2 = repeater) returns `{"items": [{"key": "...", "state": "...", "since": ..., "last_reply_at": ..., "route_kind": "..."}]}`.

TypeScript: `ReachState`, `Reach`; hook `useReach(key)` (refetch 30 s, invalidated by the WebSocket events `status.result` and `trace.result`, which `web/src/api/wsCache.ts` already handles, and `neighbours.result`, which exists on the bus, `internal/events/bus.go:34`, but has no case in `wsCache.ts` yet and gets one in this step). A `ReachChip` is exported for reuse in `RepeatersPage.tsx`.

### 4.3 Event markers (`wb-markers`)

`0006_markers.sql`:

```sql
CREATE TABLE markers (
    id         INTEGER PRIMARY KEY,
    ts         INTEGER NOT NULL,              -- ms, when it happened
    public_key TEXT,                          -- NULL = applies to the whole mesh / my radio
    kind       TEXT    NOT NULL,              -- 'antenna'|'position'|'config'|'power'|'other'
    label      TEXT    NOT NULL,              -- <= 80 chars
    note       TEXT    NOT NULL DEFAULT '',   -- <= 1000 chars
    user_id    INTEGER,
    created_at INTEGER NOT NULL
);
CREATE INDEX markers_key ON markers(public_key, ts);
```

| Operation | Permission | Audit action |
|---|---|---|
| `GET /api/v1/markers?key=&since=&until=&kind=` | `read` | none |
| `POST /api/v1/markers` body `{ts?, key?, kind, label, note?}` -> 201 `Marker` | `network:diagnose` | `marker.create`, target = key or "", details `{kind, label}` |
| `DELETE /api/v1/markers/{id}` -> 204 | `network:diagnose`, and only the creator or an `admin` | `marker.delete` |

Why `network:diagnose`: it is the permission of the operator role for everything that annotates or probes the network (`rolePerms`, `internal/auth/roles.go:52`); viewers can read markers, not write them. There is no PATCH in the first version (a wrong marker is deleted and re-created; open question 8). `ts` defaults to now and may not be more than 60 s in the future. Markers are published on the event bus as `marker.created` and `marker.deleted` so open pages update (`internal/events`, `web/src/api/wsCache.ts`).

Response shape:

```json
{"id": 12, "ts": 1766000000000, "key": "<64 hex or null>", "kind": "antenna",
 "label": "Antenna moved 3 m higher", "note": "", "user_id": 1, "created_at": 1766000100000}
```

TypeScript: `Marker`, `MarkerKind`; hooks `useMarkers(key, since)`, `useCreateMarker()`, `useDeleteMarker()`.

### 4.4 Decode-limit table (`wb-decode`)

Constant table in `internal/radio` (or `internal/meshcore/protocol`; the branch picks the package), with the datasheet reference in the comment:

| SF | Demodulator SNR limit (dB) |
|---|---|
| 7 | -7.5 |
| 8 | -10 |
| 9 | -12.5 |
| 10 | -15 |
| 11 | -17.5 |
| 12 | -20 |

```go
// DecodeLimitDB returns the lowest SNR at which a LoRa receiver with the given
// spreading factor still demodulates, from the Semtech SX126x / SX127x datasheets.
func DecodeLimitDB(sf int) (float64, bool)
```

Citation and its status: the values are the "LoRa demodulator SNR" column of the spreading-factor table in the Semtech SX1276/77/78/79 datasheet (section 4.1.1, "LoRa Modem") and the same figures in the SX1261/2 datasheet; they step 2.5 dB per spreading factor. **I wrote these from memory of those tables and the figures given in the task; I did not open the datasheets in this session.** The `wb-decode` branch must open both datasheets, copy the document number, revision and table number into the Go comment and into `docs/`, and fail the task if any figure differs. The limit does not depend on bandwidth or coding rate in the datasheet table; in practice the real limit moves with bandwidth and implementation, which is why the UI calls it "decode limit" and the margin a guide, not a guarantee (open question 3). SF5 and SF6 (which the firmware may allow) are not in the table: `DecodeLimitDB` returns `(0, false)` and the UI shows raw SNR with "no decode limit for SF6".

API: the radio state served by `GET /api/v1/radio` gains `decode_limit_db` (number or null) inside `self`, next to `sf` (`SelfInfo`, `web/src/api/types.ts:124`), and the whole table is served once as `decode_limits` on the same response: `{"7": -7.5, "8": -10, ...}`. The Antenna, Links and workbench views read it from `useRadio()`. `RadioConfigPatch` is unchanged. For history, each sample's margin uses the SF *at that time*; since the SF is not stored per sample today, the workbench uses the current SF and shows "SF changed on `<date>`" when a `config` marker for the radio records an SF change (open question 4). `?sf=` in the URL overrides it for what-if reading.

TypeScript helper `decodeLimit(sf, table)` and `marginDb(snr, limit)` in `web/src/lib/signal.ts` with tests.

### 4.5 Transmit pacing in the API

The header's PaceMeter needs the pacer state that `internal/radio/pace.go` holds (`next`, `waiting`, per-user history). `GET /api/v1/diag/policy` gains `tx`: `{"next_slot_in_ms": 11000, "queued": 1, "user_remaining_this_minute": 17, "min_spacing_secs": 30}`. Permission `read`, as today. (`wb-reach` or `wb-decode` may carry this small change; it is listed here so it is not forgotten.)

### 4.6 Smaller changes

- `GET /api/v1/diag/runs?repeater=<key>`: server-side filter on `params.repeater`/`params.target`.
- `GET /api/v1/contacts/{key}/history?kind=status&bucket=<duration>`: not required; the bucket/median computations for the heatmaps and the change table are done in the browser from `GET /contacts/{key}/links` (already returns every sample in range). If a 90-day range proves slow the endpoint grows a `bucket` parameter then.

### 4.7 Stored login session (step 14)

`0007_sessions.sql`: `repeater_sessions(public_key TEXT PRIMARY KEY, ts INTEGER NOT NULL, role TEXT, admin INTEGER, permissions INTEGER, firmware_level INTEGER, server_time INTEGER, expired INTEGER NOT NULL DEFAULT 0)`. `contactLogin` (`internal/api/mesh.go`) writes it on success; a failed admin request with a "not logged in" error sets `expired = 1`. `GET /api/v1/contacts/{key}/session` (`repeater:admin`, same as login) returns `LoginResult` plus `{ts, expired}` or 404. No secret is stored (the saved password stays in the existing `SetAdminSecret` path).

### 4.8 InfluxDB (and PostgreSQL) export of the new fields (`internal/tsdb/tsdb.go`)

The exporter turns events into `Point`s with string tags and float fields. Additions, all following that rule (fields numeric, tags bounded):

| Measurement | Change |
|---|---|
| `trace` (`MTrace`) | new tags `route_kind` (`direct`/`remote`/`unknown`), `route` (relays joined by `>`, "" when direct), `target` already exists; new field `route_hops` |
| `trace_hop` (`MTraceHop`) | new field `margin_db` (snr minus decode limit); new tag `sf` |
| `repeater_neighbour` (`MNeighbour`) | new field `margin_db`; new tags `route_kind`, `sf` |
| `repeater_status` (`MRepeaterStatus`) | new tag `route_kind`; new field `route_hops` |
| `repeater_reach` (new `MReach`) | tags `node`, `name`, `state`; fields `state_code` (0 never_replied, 1 silent, 2 heard_not_answering, 3 answering), `since_secs`, `last_reply_age_secs`; written once per poll round and on every state change |
| `marker` (new `MMarker`) | tags `kind`, `node` (12 hex, as `nodeTags`), `label`; field `count` = 1 |

`MReach` and `MMarker` are added to `Measurements` (used by configuration checks). Marker `label` is a tag because fields must be float; labels are operator-typed and low-rate, so cardinality is bounded. Existing series keep their names and tags: Grafana dashboards written against the current tags keep working (new tags are additive; a query that does not name them is unchanged, but a query that groups by every tag will gain series; noted in `CHANGELOG.md`).

### 4.9 Documentation touched by the backend steps

`internal/api/openapi.yaml` (each new operation with `x-permission`), `docs/api.md` (conventions unchanged; add a "Reachability and markers" subsection), `docs/configuration.md` (any new env var; none proposed), `CHANGELOG.md` under "Unreleased".

---

## 5. Components

New code lives in `web/src/features/nodes/workbench/` unless a path says otherwise. Libraries are those already in `web/package.json` (read): `react`, `react-router`, `@tanstack/react-query`, `recharts` 3, `cytoscape` 3, `maplibre-gl` (not used here), `lucide-react`, `clsx`, Tailwind 4. **No new dependency is proposed.** Where a chart library would be the usual choice (D3 for the polar and heatmap, a command-palette package, an audio library), the design uses plain SVG and platform APIs: SVG gauges, strips, heatmaps and box plots are 50 to 150 lines each, are testable as pure functions plus markup, and avoid a licence check. Recharts stays the time-series library, already used by `PerfChart.tsx`.

Test tooling that exists: `vitest` 5, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` (`web/package.json`). There is no browser test runner; visual checks are screenshots taken by the build agent at 1440x900 and 390x844.

### 5.1 New components

| Component (file) | Responsibility | Props (principal) | Library | Tests |
|---|---|---|---|---|
| `Workbench` (`Workbench.tsx`) | Host: header, time bar, view switch by `?view=`; replaces `RepeaterTab` | `{contact: Contact}` | react-router | renders each view from the URL; default `links`; permission gating (login/CLI hidden without `repeater:admin`) |
| `useWorkbenchState` (`useWorkbenchState.ts`) | Parse and write `view, from, to, sel, m, cursor, sf` | returns `{state, set, link}` | react-router | round trip of every param; invalid values fall back; `set` does not drop other params |
| `ConnectionHeader` | Compose chip, badge, mismatch bar, strip, actions, pace | `{contact, reach, route, radio}` | none | each of the four states renders its label and colour class; mismatch text; phone variant by `matchMedia` mock |
| `ReachChip` (`ReachChip.tsx`, also exported to `features/repeaters/`) | Four states of 2.4 | `{reach: Reach}` | lucide-react | label per state; `silent` shows relative time and absolute title |
| `RouteStrip` | Strip of nodes and segments, in-flight dot | `{route: RouteReport, limitDb: number\|null, inFlight?: InFlight}` | SVG | unknown segment renders "unknown", never a number; weaker-direction colour; band word present; reduced-motion text |
| `routeMath.ts` | `marginDb`, `marginLevel`, `weakerSide`, `segmentLevel` | pure | none | band edges (-0.1, 0, 2.9, 3, 9.9, 10); null handling |
| `MarginGauge` (`MarginGauge.tsx`) | Two-sided gauge | `{left: number\|null, right: number\|null, scale?: number, size: 'row'\|'large'}` | SVG | negative margin renders hatch and number; null renders "no reading"; `aria-label` reads both numbers and bands |
| `SnrSparkline` | Tiny line with limit | `{points: {ts,snr}[], limitDb, from, to}` | SVG (generalises `features/health/Sparkline.tsx`) | empty and one-point input |
| `DirectLane` | Table of neighbours with gauges, sorting, row selection, phone cards | `{key, samples: LinkSample[], limitDb, range, sel}` | none | sort by weaker side; keyboard arrows and Enter; row states (never heard, no data, stale); no horizontal scroll class on the phone variant |
| `NeighbourDrawer` | Drawer/bottom sheet | `{peer, samples, markers, onClose}` | recharts + SVG | opens on `sel`; Esc closes and returns focus; box plot quartiles |
| `SnrDistribution` | Box plots per direction | `{values: number[]}` | SVG | quartiles of a known set; n < 5 shows points |
| `RemoteLane` | Route, route history, hop segments, reached-through | `{route: RouteReport}` | none | evidence text per source; empty state when `kind` is direct ("This repeater is heard directly") |
| `TopologyPanel` | Ringed graph | `{topology, route, samples, sel}` | cytoscape (`concentric` layout) | element builder as a pure function `ringElements()`: ring by hop count, edge class by margin, dotted for path-only |
| `PolarPanel` + `PolarPlot` (`web/src/components/PolarPlot.tsx`, moved from `AntennaTab.tsx`) | Polar view | `{nodes: HeardNode[], marks?: PolarMark[], units}` | SVG | existing Health behaviour unchanged (snapshot of sector wedges); marks positioned by bearing and distance |
| `TimeBar` | Range chips, brush overview, markers, cursor | `{series, markers, state}` | recharts (`Brush`) or SVG | brush writes `from/to`; marker flag has accessible label |
| `TimelineScrubber` | Replay cursor | `{from, to, cursor, onChange}` | none | arrow keys step; Space toggles play; "not live" banner flag |
| `MarkerBar` | List, create, delete markers | `{key, markers}` | none | create form validation (label required, <= 80); delete asks confirmation; hidden create without `network:diagnose` |
| `CompareBar`, `CompareChart` | Windows A/B, offset overlay, difference shading | `{a: Window, b: Window, samples}` | recharts | window from two markers; same-hours warning rule; shaded area equals median difference |
| `ChangeTable` | Per-neighbour change with verdict | `{rows}` | none | verdict rule table-tested: improved, worse, within scatter, too few samples; IQR and n shown |
| `compare.ts` | `medianBy`, `iqr`, `verdict`, `hoursShare`, `matchHours` | pure | none | the same-hours threshold (25 points) and edge cases |
| `HourDayHeatmap` | Hour by day grid | `{cells: Cell[], markers, scale}` | SVG | cell median and count; empty cell dotted; focusable cells; table view |
| `RunList` | Link-test and repeat-trace runs for this repeater | `{key}` | reuses `features/diagnostics/RunsList.tsx` rows | filter by repeater; "Use as window A/B" sets state |
| `AimingView` | Full-screen phone aiming | `{contact, limitDb}` | Web Audio, Screen Wake Lock (platform) | peak hold and reset; trend word and dead band; pace countdown; Mark position calls `createMarker` with kind `position`; tone off by default; no tone before a user gesture |
| `aiming.ts` | `peakHold`, `trend`, `toneHz(margin)` | pure | none | slope sign with dead band; pitch monotone in margin |
| `SessionPanel` | Persisted login | `{contact}` | none | shows stored session; expired state; login form otherwise |
| `SettingsForm` | Read back, edit, diff, apply, verify | `{contact}` | none | diff lists only changed fields; radio fields need typed confirmation; apply sends one command per changed field then reads back; mismatch after read-back is shown |
| `settingsCli.ts` | field <-> `get`/`set` string, parse reply | pure | none | parse of each reply format against simulator output |
| `Console` | Replaces `CliCard` | `{contact}` | existing `components/Console.tsx` | history; confirm on `reboot` / `set` |
| `ClockCard` | Clock, drift, sync | `{contact}` | none | drift class from skew thresholds |
| `StatusPanel`, `TelemetryPanel`, `OwnerAclPanel` | Compact stored-first panels | `{contact}` | none | stored value with age; Request button calls the existing mutation |
| `CommandPalette` | Ctrl+K palette | `{items}` | none (listbox/combobox) | filter, Up/Down/Enter/Esc; transmitting commands labelled |
| `ChartCard` (`workbench/ChartCard.tsx`, extracted from `perf/PerfChart.tsx`) | Chart/Table toggle, markers, brush | existing `PerfChart` props plus `markers` | recharts | table toggle keeps focus; markers drawn |
| `PaceMeter` | Transmit pacing | `{policy}` | none | text per state; no disabled buttons while waiting |

### 5.2 What each existing component becomes (nothing is lost)

| Existing | Becomes |
|---|---|
| `features/nodes/RepeaterTab.tsx` | `Workbench.tsx`; `NodeDetailPage.tsx` imports it for `tab === 'admin'` and the tab label changes to "Workbench" |
| Intro paragraph and 4-link nav (`RepeaterTab.tsx:23-43`) | `ActionBar` and its More menu: Link test, Trace to it, Neighbour discovery, Network links, Repeat trace |
| `repeater/AutoRefresh.tsx` | `RefreshControl` in the header More menu, split into two controls: "Re-read stored data every N" and "Ask the repeater every N (needs >= 5 min)"; same localStorage keys |
| `repeater/RepeaterPerformance.tsx` | Tiles -> `HealthTiles` (Experiment, above `ChartGrid`, without verdict words for neighbour count); charts -> `ChartGrid` of `ChartCard`; range and zoom state -> `useWorkbenchState`; the three link charts -> drawer history and RemoteLane (link to my radio now works for remote routes through 4.1) |
| `perf/PerfChart.tsx` | `ChartCard.tsx` (same chart, plus markers and shared table toggle) |
| `perf/series.ts`, `historySeries.ts` | unchanged, plus `compare.ts` and `routeMath.ts` beside them |
| `perf/NeighbourLinks.tsx` | `DirectLane` (columns Replies, SNR each way now/before move to the drawer) |
| `repeater/NeighboursCard.tsx` | `DirectLane` header button "Fetch neighbours now" (the live fetch) and the table itself |
| `repeater/LoginCard.tsx` | `SessionPanel` |
| `repeater/StatusCard.tsx` | `StatusPanel` (4 headline figures; the full 17 rows behind "More") |
| `repeater/TelemetryCard.tsx` | `TelemetryPanel` (adds stored values) |
| `repeater/AclOwnerCards.tsx` | `OwnerAclPanel` |
| `repeater/CliCard.tsx` | `Console` (same 11 suggestions) |
| `features/health/AntennaTab.tsx` `PolarPlot` | `components/PolarPlot.tsx`, imported by both |
| `features/health/LinksTab.tsx` (all links, all repeaters) | unchanged; gains `?key=` filter so the Workbench can deep-link |
| `features/diagnostics/*` | unchanged; `RunsList` rows reused; link test wizard still launched from the header |
| Path tab (`PathTab.tsx`) | unchanged; the mismatch bar and route strip link to it |
| Overview tab | unchanged |

### 5.3 Accessibility rules every component follows

Meaning by word and pattern as well as colour; text contrast at least 4.5:1 (helper text moves from `text-zinc-500` to `text-zinc-400` or lighter; the wireframes use #b4b4bb on #18181b, about 8:1); every chart has a table; brush, scrubber, drawer, palette and rows are operable by keyboard (arrows, Enter, Esc, Tab); focus returns to the opener when a drawer closes; `prefers-reduced-motion` turns animations into text; phone layout has no sideways scrolling (tables become cards under 640 px).

---

## 6. Simulator scenarios (`wb-sim`)

Read: `internal/meshcore/sim/sim.go` (`Options`, `New`), `world.go` (`buildWorld`, `route`, `linkSNR`), `remote.go`, `cmd/hoplight/sim.go` (`simDialer`: `sim.New(sim.Options{Seed: cfg.SimSeed, Traffic: true, LossRate: 0.1})`). Today the world is a random topology; link SNR is generated per link; remote nodes answer requests consistently with the topology.

A named scenario, selected by a new `sim.Options.Scenario string` (and a config key, for example `HOPLIGHT_SIM_SCENARIO=workbench`; the name is the branch's choice), builds a fixed world:

| Node (invented) | Role | Behaviour |
|---|---|---|
| Pine Hill RPT | direct repeater | zero hops; link SNR about +3 dB toward the companion, +1 dB back; answers everything; appears in the companion's contacts with `last_hops = 0` and `out_path_len = 0` |
| Old Mill RPT | repeater behind two relays | companion -> Lighthouse RPT -> Ridge RPT -> Old Mill RPT; per-segment SNR about -1, -6 and -8 dB (so one is thin, one marginal at SF8); `out_path_len = 2`; 10 % loss on the far segment; its status reply carries a neighbour table that includes Ridge RPT |
| Silo RPT | heard but not answering | keeps sending adverts (appears in `last_seen`) but ignores every request after a configurable time |
| Birch Gap RPT | silent | stopped sending adverts and replies at a configurable time |
| Quarry RPT | never replied | a repeater with a password HopLight does not have; sends adverts; never answers a request |
| Hill Top RPT, Far Barn RPT | behind Old Mill | heard only through Old Mill (for "reached through") |
| Ridge RPT, Lighthouse RPT, Radio Hill RPT | relays / neighbours | give Pine Hill and Old Mill a neighbour table of 4 to 6 entries with asymmetric links (one with a good receive side and a failing transmit side, as Silo in the wireframe) |

**Mismatch**: a switch makes Old Mill's replies arrive with one more hop than its stored out path (`Options.ScenarioMismatch bool`), to exercise the mismatch flag.

**Realistic SNR history with a step change ("antenna move")**: the live simulator cannot produce 14 days; a seeder writes them. `internal/demo/workbench.go` (new) exposes `SeedWorkbench(ctx, st *store.Store, now time.Time, seed uint64)` which inserts, for 14 days at 15-minute steps, the rows the real code would have written: `neighbors` (with `route`), `traces` (with `route` and `target`), `telemetry` status rows, and one `markers` row. Per sample SNR = base + diurnal term (about +/-1 dB, peak mid-afternoon) + Gaussian noise (sigma 1.2 dB) + a **step of +5.0 dB** on the links of one repeater from day 8 at 14:10 (the marker "Antenna moved 3 m higher"); noise floor gets the same diurnal term and a bump at 18:00 on weekdays (to show as a heatmap column). The seed is fixed, so screenshots and tests are repeatable. It is invoked by `hoplight sim --seed-workbench` / the demo flag in `cmd/hoplight/main.go` (naming is the branch's choice). Tests: `TestWorkbenchScenarioStates` (the four reachability states come out as expected at `now` and `now+2d`), `TestSeedWorkbenchStep` (median of the 7 days after the marker minus the 7 days before is within 0.5 dB of +5.0), `TestSeedWorkbenchDeterministic`.

The wb-sim branch is independent of the UI but should land after the migration of 4.1 so that seeded rows can carry `route`. If it lands first it seeds `route = NULL` and the Direct lane shows "route not recorded".

---

## 7. Build order

Fifteen steps. "Depends on" lists steps that must be merged first. Steps 1 to 5 are being built now as `wb-route` (1), `wb-reach` (2), `wb-markers` (3), `wb-decode` (4), `wb-sim` (5).

| # | Step | Depends on | Delivers | Done when |
|---|---|---|---|---|
| 1 | Route on every measurement | none | migration 0004, `TraceRecord.Target/Route`, `Neighbor.Route`, `contact_paths`, `diag.Segments`, `repeaterLinks` through relays, `GET /contacts/{key}/route` | a trace `[a, b, R, b, a]` yields link samples for `R<->b`; old rows have null route; `go test -race ./...` |
| 2 | Reachability | 1 (route summary) | columns on `contacts`, `diag.Reach`, `GET /contacts/{key}/reach`, `GET /network/reach` | the four states by table test; `attempts_since_reply` counted |
| 3 | Markers | none | `markers` table, three endpoints, audit, events | permission and audit tests like neighbouring endpoints |
| 4 | Decode limits | none | `DecodeLimitDB`, fields on `GET /radio`, datasheet citation, `diag/policy.tx` | table equals the datasheet; unknown SF returns false |
| 5 | Simulator scenarios | 1 (for route in seeded rows) | `Scenario`, `SeedWorkbench` | the scenario tests of section 6 |
| 6 | Influx export | 1, 2, 3, 4 | new tags, fields and measurements of 4.8 | `tsdb` tests (`internal/tsdb/tsdb_test.go`) for each new point; `Measurements` updated |
| 7 | Connection header | 1, 2, 4 | `Workbench`, `useWorkbenchState` (view, from, to, sel only), `ConnectionHeader`, `ReachChip`, `RouteStrip`, `ActionBar`, `PaceMeter`, `routeMath.ts`; `RepeaterTab` replaced, old cards temporarily kept below the header so nothing is lost mid-migration | header shows all three wireframe states against the simulator; screenshots at 1440 and 390 |
| 8 | Direct lane | 1, 4, 7 | `DirectLane`, `MarginGauge`, `SnrSparkline`, `NeighbourDrawer`, `SnrDistribution`; absorbs `NeighbourLinks` and `NeighboursCard` | gauge, sort and drawer tests; no horizontal scroll at 390 |
| 9 | Remote lane | 1, 7 | `RemoteLane`, `HopSegmentList`, reached-through list | works for Old Mill scenario; empty state for a direct repeater |
| 10 | Topology and polar | 8, 9 | `TopologyPanel`, `PolarPanel`, `components/PolarPlot.tsx` extracted from `AntennaTab.tsx` | Health antenna tab unchanged; selection shared with lanes |
| 11 | Markers and A/B | 3, 8 | `MarkerBar`, `CompareBar`, `CompareChart`, `ChangeTable`, `compare.ts`, `ChartCard` with markers on all charts | verdict table tests; same-hours warning; seeded step change reads about +5 dB "improved" |
| 12 | Heatmaps and run list | 1, 3 | `HourDayHeatmap`, `RunList`, `GET /diag/runs?repeater=` | heatmap shows the 18:00 noise column in the seeded data |
| 13 | Aiming view | 4, 11 | `AimingView`, `aiming.ts`, tone, wake lock, mark position | works on 390 px; no traces faster than the pace; tone off by default |
| 14 | Manage | 7 (host), 3 (config markers) | `SessionPanel`, `SettingsForm`, `settingsCli.ts`, `Console`, `ClockCard`, status/telemetry/owner-ACL panels, `repeater_sessions` + `GET /contacts/{key}/session` | read back, diff, apply, verify against the simulator; old cards removed |
| 15 | Page-wide | 7 to 14 | `TimelineScrubber`, `CommandPalette`, shared table view, `cursor` and `m` params, URL sharing, replay | opening a URL reproduces range, selection, markers, cursor |

Notes:
- `useWorkbenchState` is created in step 7 with `view, from, to, sel`, because steps 8 to 13 all read it; step 15 adds `cursor`, `m` and `sf`. This is why "page-wide" is last in the list but not last in dependency terms.
- Steps 8, 9 and 12 can proceed in parallel after 7; 10 needs 8 and 9; 11 and 12 can proceed in parallel; 13 needs 11 for marker creation but not for the A/B chart.
- Every UI step ends with screenshots at 1440x900 and 390x844 looked at by the agent.

---

## 8. Open questions and defaults taken

Defaults are what the build uses unless the owner says otherwise.

1. **Sound in the aiming view.** Default: optional and off by default; one tap to turn on; pitch follows margin. Vibration is not used (not in iOS Safari, as far as I know; unverified here).
2. **Margin bands** (10 dB and 3 dB). Default as in 2.3. 10 dB is the usual fade margin for a link meant to be reliable; 3 dB is where measurement noise of about 1 dB (sigma) begins to matter. Not tied to a source; make them constants in `signal.ts` so they can be tuned.
3. **Is the datasheet limit the right line?** The datasheet figure is where the demodulator works in the test condition; real receivers fail a little above it and the reported SNR has a resolution of 0.25 dB. Default: draw the datasheet limit and call it "decode limit". Owner may want "limit + 2 dB" as the line instead.
4. **SF per sample.** Not stored today, so history uses the current SF. Default: show "SF changed on `<date>`" only when a `config` marker says so. A per-sample SF column on `traces`/`neighbors` is a cheap addition to step 1 if the owner wants it (recommended: yes; it is one integer).
5. **Terrain and line-of-sight profile: out of scope.** It needs outside elevation data (a service or a tile set), which the "no external service needed" rule rules out for a default install. The design leaves a place for it (a "Profile" tab next to Polar) but builds nothing.
6. **Settings `set` syntax.** Assumed from the console suggestions; the build step must verify each `get`/`set` pair against the firmware documentation and the simulator before the form is enabled, and disable any field it cannot verify.
7. **Reachability windows.** `W = max(6 h, 3 x poll)`, `HW = 24 h`. Chosen so one lost packet does not flip the chip, and so a repeater that adverts every 12 h is not called silent after 13 h. Both are returned in the API so they can become settings.
8. **Marker editing.** First version: create and delete only. Edit when someone asks.
9. **Marker scope.** A marker may be for one repeater (`key`) or the whole mesh (`key = null`). The Workbench shows both. Default permission `network:diagnose`.
10. **Auto marker on settings apply.** Default: yes, kind `config`.
11. **Replay granularity.** The cursor steps by sample, not by clock tick; a hot spot of samples is skipped quickly. Default fine.
12. **Rooms.** Room servers share the Workbench tab but have no neighbour lane. Assumed; check `repeaterNeighbours` use for room type.
13. **Names.** "Workbench" as the tab label; "Links / Experiment / Manage" as views; "Direct" and "Remote" as lane names (the owner's definitions).
14. **Cardinality in Influx.** `label` as a tag on `marker`; `route` as a tag on `trace`. Both bounded by operator and topology size; if that proves wrong `route` moves to a field-less measurement or is dropped.
15. **Datasheet figures.** Section 4.4: not re-read in this session.
