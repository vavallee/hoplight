# Repeater workbench: design

Status: reconciled with the backend as merged into `workbench` at `07bf83b`, plus the changes of the `wb-backend2` branch (request attempts, transmit pacing, per-sample spreading factor, export, event stream). Sections 1 to 3 and 5 to 8 are still a proposal for the UI; section 4 describes what exists and marks what does not.

Five backend branches were built in parallel with the first draft of this document: `wb-route`, `wb-reach`, `wb-markers`, `wb-decode`, `wb-sim` (the last is still in progress). Where their names differed from the first draft, the shipped name won and this document was edited, not the code. Where the draft's proposal was better and cheap (a spreading factor stored with each sample, attempts counted for every kind of request, transmit pacing in the API), it was built instead and section 4 says so.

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

`margin_db = snr_db - decode_limit_db(sf)`, where `sf` is the spreading factor of *my radio* when the sample was taken, and `decode_limit_db` is the table in section 4.4 (SF8: -10 dB). `sf` is stored with each trace and neighbour snapshot and returned as `LinkSample.sf`; when it is null (a row from before it was stored) the radio's current factor is used and the row says so.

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

Computed server-side (section 4.2) so that the Repeaters list, the API and the exporter agree. The rules are implemented by `ClassifyReachability` in `internal/diag/reachability.go`, and are the same in `docs/api.md`.

Inputs, all in Unix milliseconds, for one node:

- `R = last_reply_at`: the newest time the node answered a request HopLight sent to it. A reply is any answered request: status, telemetry, neighbours, access list, owner info, login (a refusal is an answer), remote CLI, path discovery, or a trace aimed at that node that came back.
- `H = last_heard_at`: the newest time anything from the node was heard (an advert or any packet, as `contacts.last_seen`, and adverts observed).
- `W = reply_window_secs`: twice `HOPLIGHT_REPEATER_POLL` for a favourite, unblocked repeater or room server HopLight polls, else one hour.

Rules, evaluated top to bottom, first match wins:

| # | State (`state`) | Label | Rule |
|---|---|---|---|
| 1 | `never_replied` | Never replied | `R` is null. |
| 2 | `answering` | Answering | `now - R <= W` |
| 3 | `heard_not_answering` | Heard but not answering | `now - R > W` and `now - H <= W` |
| 4 | `silent` | Silent since `<time>` | otherwise. `since = max(R, H) + W`, shown relative with the absolute time on hover. |

Notes:

- The state describes what has been *observed*. It does not claim the repeater is off. Rule 3 can also mean "nobody asked recently" when polling is off. Every response therefore carries `attempts_since_reply` (unanswered requests sent after `R`; all of them when there is no `R`) and `last_attempt_at`, and the UI prints under the chip either "3 requests unanswered since `<time>`" or "not asked since `<time>`" (and "not asked yet" when `last_attempt_at` is null). A `never_replied` node with attempts above 0 reads "asked, never answered"; with 0 it reads "not asked".
- A repeater polled every 15 minutes that misses one reply stays `answering` for up to `W` (30 minutes). A single lost packet over relays can therefore flip the chip to `heard_not_answering` after two missed polls; the UI shows `attempts_since_reply` so that one miss is distinguishable from a dead link. The window is returned in the response and shown in the chip's tooltip.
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

- **ReachChip**: one of the four states of 2.4, with the sentence next to it: "last reply 2 min ago (status). Expected every 15 min." (the expectation shown only when polling is on), and a second line from `attempts_since_reply` and `last_attempt_at`: "3 requests unanswered since 14:02" or "not asked since 09:10".
- **Badge**: `DIRECT` or `REMOTE (N relays)` or `ROUTE UNKNOWN` from 2.2. The mismatch flag, when set, is a full-width amber bar under the strip with the sentence of 2.2.
- **RouteStrip**: nodes left to right: *my radio -> relay 1 -> ... -> the repeater*. Each node is a box with its name and a second line (`SF8, limit -10`, `relay 1, hash 7a`, `repeater, 3 hops`). A relay whose hash resolves to several candidates is drawn dashed with "?" and opens the candidate list on activation (this reuses what `PathChain` already does, `web/src/components/PathChain.tsx`). Between boxes is a segment:
  - line colour = band of the *weaker* direction (2.3), thickness constant, dashed when below limit;
  - above the line `-> +3.4 dB  margin +13.4` (forward, heard by the next node), below `<- +5.1 dB  margin +15.1` (return);
  - under the line, a small caption: source and age ("trace, 3 min ago") and the band word;
  - no reading in a direction: the text is "unknown" and the line is dotted grey; the strip never draws a number it does not have;
  - **in-flight animation**: while a request to this repeater is in flight (trace, status, login, CLI), a dot travels along the strip from my radio at the pace of the real hops; on a reply it flashes the segment it came back over, on timeout it stops at the last segment that has an acknowledgement and turns amber. It listens to the existing WebSocket event stream (`web/src/api/ws.ts`) and uses SVG animation, no library. With `prefers-reduced-motion` the dot is replaced by the text "waiting for reply, 12 s".
  - Direct case: two boxes and one segment, plus the advert line "last advert 6 min ago, SNR +3.1 dB, source: advert".
- **ActionBar**: primary **Request status** (one packet), then **Trace route**, **Link test** (opens `/diagnostics/link-test?repeater=<key>` as today), **Reset path**, and a **More** menu holding the items that exist today as links: Trace to it (`/diagnostics?hops=`), Neighbour discovery, Network links (`/health?tab=links`), Repeat trace. Nothing that exists today is removed (section 5.3 table).
- **PaceMeter**: transmit pacing, visible next to the buttons. Source: `GET /api/v1/radio/tx` (4.5: `estimated_wait_ms`, `queued`, `busy`, `user_used` of `user_limit_per_minute`), refetched on the `node.request` event, with `GET /api/v1/diag/policy` (`min_spacing_secs`, `running_id`) for a run in progress. It prints "Ready to transmit", or "Next transmit in 11 s, 1 ahead in the queue" counted down from `estimated_wait_ms`, "Queue full, try in a moment" when `busy`, and a bar that fills as the slot approaches. A button whose action needs a slot is not disabled while waiting; it queues and the meter shows the wait (the server queues up to `queue_limit_ms` = 20 s, `maxTxQueue` in `internal/radio/pace.go`).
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
1. *Route HopLight uses to reach this repeater*: the current stored route (`Reachability.path`, `route`, `hops`, 4.2) and the routes recorded on recent traces (`via` of each `TraceRecord`, 4.1). A history of out-path changes (`contact_paths`) is not built, so this list does not say when the stored route changed; the lane says "route history not recorded".
2. *Per-hop SNR per segment of the last trace*: `HopSegmentList`, one line per segment with a mini two-sided gauge, same rules as the Direct gauge.
3. *Reached only through this repeater*: nodes that, in every advert or message observed in range, arrived with this repeater's hash in their path; each row says how many hops beyond, and the evidence ("path of a heard advert", "path of a heard message", "trace"). These are claims with evidence and age, and are not drawn as links in the topology view unless a trace proved a link. **Needs a backend step that is not built** (4.1): until then the lane leaves this section out and says "not available yet".

**TopologyPanel**: ringed view centred on this repeater, built with Cytoscape (`cytoscape` is already a dependency, with its built-in `concentric` layout; `web/src/features/topology/graph.ts` already builds elements from `/network/topology`). Ring 1 is the zero-hop neighbours, ring 2 one relay beyond, ring 3 two. Solid edges are measured links (width and colour from the weaker margin, label with the number); dotted edges are seen only in a path. A node with no reading is a dashed grey ring. Selection is shared with the lane (3.E).

**PolarPanel**: bearing and distance from this repeater, reusing the Health antenna plot. Today `PolarPlot` is a private function in `web/src/features/health/AntennaTab.tsx:19` taking `nodes: HeardNode[]`. The design extracts it to `web/src/components/PolarPlot.tsx` with the same sector wedges and rings and a new optional prop `marks?: PolarMark[]` (`{id, km, bearing, level, label, selected}`), and `AntennaTab` imports it, so Health keeps working. Nodes without a position are listed under the plot ("3 not shown: no position").

On desktop the two panels are side by side below the lanes; on a phone they are two segmented tabs.

### 3.C Experiment ([`experiment-ab.svg`](workbench/experiment-ab.svg), [`aiming-view.svg`](workbench/aiming-view.svg))

Purpose: find the best antenna position by comparing before and after. Nothing in this view transmits, except the aiming view (which says so).

- **MarkerBar**: operator markers (4.3, `GET /contacts/{key}/markers`) as chips with kind, label and time; "+ Mark now" opens a form (label, optional note, kind, optional time, default now). Markers are drawn on **every** time chart on the page (flag at the time, label on hover and focus) and in the brush strip.
- **CompareBar**: choose windows A and B: "Use two markers" (A is from the previous marker to marker M, B from M to the next marker or now), or "Custom windows" (two range pickers), "Swap A/B".
- **Same-hours warning**: shown when the windows differ by more than 25 percentage points in the share of samples taken between 06:00 and 18:00 local time, or differ in weekday/weekend mix by more than one day. Text names the difference ("A includes 4 nights, B includes 3 nights and a weekend day"). Buttons: "Match hours of day" (restrict both windows to hours both have) and "Dismiss".
- **Chart with difference shading** (`CompareChart`): both windows plotted on one axis, offset so A and B overlay by time-within-window, with real dates in the tooltip. Dashed median lines; the area between the medians is shaded and labelled ("median +4.2 dB better"). Marker flags remain.
- **ChangeTable** (`ChangeTable`): one row per neighbour with `Neighbour | Change | n A / n B | Verdict`. Change is median(B) minus median(A) of the margin (in dB; the SF is the same in both windows or the row is flagged). Verdict rule:
  - `improved` or `worse` when `|change| > max(IQR_A, IQR_B)` **and** `n_A >= 8` **and** `n_B >= 8`;
  - otherwise `within scatter`, with the footnote "change +0.6 dB against IQR 2.4 dB, n = 22 / 19. Not a result".
  - If a neighbour has fewer than 8 samples in either window, the verdict is `too few samples` (not `within scatter`, which would claim a measurement).
  Aggregate tiles from today's Performance card are kept but no longer say "more neighbours heard is better"; they show the number with no verdict word, and the neighbour-count tile has a "gained / lost" list (names) instead.
- **Heatmaps** (`HourDayHeatmap`): hour of day (24 columns) by day (rows), cell = median of samples in that hour, colour = margin band for SNR heatmaps and a sequential scale for noise floor. Blank cell = no sample (dotted). Marker flag drawn across the rows at its time. Every cell is a focusable button with a tooltip (value, n, window); the heatmap has a table view like every chart. Heatmaps shown: SNR repeater hears the selected neighbour, SNR neighbour hears repeater, noise floor.
- **RunList** (`RunList`): link-test and repeat-trace runs for this repeater from `GET /diag/runs` filtered client-side by `params.repeater` (the endpoint exists, `internal/api/diagapi.go:24`; a server-side `?repeater=` filter is not built, 4.6). Each run shows time, kind, trace counts, median SNRs both ways and a gained/lost summary, and "Use as window A/B". This absorbs what `/diagnostics/runs` shows for this repeater.
- **AimingView** (`AimingView`): full-screen on a phone, entered from the Experiment tab or from a trace row. Large numerals (84 px) for *I hear it* and *it hears me* (SNR in dB, with margin and band word below), peak hold per direction (tap resets), a 60-second trend strip for both directions, the word "rising / steady / falling" from the slope of the last six replies with a 1 dB dead band, an optional tone, and a **paced repeat-trace loop**: it sends a trace along the repeater's current route (`[R]` when direct, `[a, b, R, b, a]` behind relays) at the radio's paced interval (30 s default), shows the countdown and the queue, and a "Stop traces" button. It never sends faster than the pace; it uses the repeat-trace endpoint (`POST /diag/repeat-trace`, `PermDiagnose`) so the run is recorded and appears in the run list. **Mark position** (one tap, 64 px high) creates a marker of kind `antenna` (the shipped kinds are `antenna`, `power`, `firmware`, `config`, `note`; there is no `position`), labelled "position N", whose `readings` carry the position number and the median SNR both ways of the replies since the previous mark; the screen then shows the list of marked positions with a gauge each and "best so far". Sound: off by default, pitch follows margin, one short beep per reply, needs a tap to start (browser autoplay rule), Web Audio API only. Vibration is not used. The screen stays awake with the Screen Wake Lock API where it exists; otherwise a one-line note says it may sleep. This reads at arm's length: numerals, word and colour carry the same meaning.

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

This section describes what is built and merged into `workbench` (steps 1 to 4 of section 7, plus per-sample spreading factor, request attempts, transmit pacing, export and event-stream changes). Where the first draft of this document proposed a different name or shape, the shipped one is used here. What is still only proposed is marked **Not built**.

Conventions read from the code: handlers live in `internal/api/*.go`; routes are mounted in `mountMesh` (`internal/api/mesh.go`) with `auth.Require(<permission>, handler)`; the permissions are `read`, `messages:send`, `network:diagnose`, `repeater:admin`, `radio:config`, `radio:secrets`, `admin` (`internal/auth/roles.go`); writes call `s.audit(r, "<action>", target, details, outcome)`; server-side times are Unix milliseconds (`contacts.last_seen` and `first_seen` are Unix seconds; markers use RFC 3339 on the wire); `since=` takes a Go duration or Unix milliseconds (`sinceParam`); JSON bodies are decoded strictly; errors are `{"error", "code"}`; every operation is in `internal/api/openapi.yaml` with `x-permission`; migrations are numbered files in `internal/store/migrations/`.

| Migration | Adds |
|---|---|
| `0004_trace_route.sql` | `traces.target`, `traces.route`, `traces.via` |
| `0005_markers.sql` | table `node_markers` |
| `0006_requests_sf.sql` | table `node_requests`; `traces.sf`, `neighbors.sf` |

### 4.1 Route and target on every measurement

Built: `internal/store/migrations/0004_trace_route.sql`, `internal/store/mesh.go` (`TraceRecord`, `InsertTrace`), `internal/radio/remote.go` (`Trace`, `TraceMeta`), `internal/diag/diag.go` (`MetaFor`), `internal/api/links.go` (`LinkSample`, `repeaterLinks`, `traceLinks`).

- A stored trace records `target` (key or hash prefix of the node measured, "" when not known), `route` (`direct`: no relay before the target; `remote`: through the relays in `via`; `unknown`) and `via` (the relays before the target, in order, as hashes of the trace's hash size). Rows from before the migration have `route = "unknown"` and `target = ""`; **the code never guesses a route for them**. `POST /api/v1/diag/trace` and `POST /api/v1/diag/repeat-trace` accept optional `target` and `via` (`via` must be the first hops of `hops`); a target with no `via` is recorded as `direct`, `via` makes it `remote`, neither leaves it `unknown`. Link tests record their targets as `direct`. `GET /api/v1/diag/traces` returns the fields.
- `GET /api/v1/contacts/{key}/links?since=` (`read`) returns `LinkSample[]`: `{ts, peer, source, ok, tx_snr?, rx_snr?, route, via, from, to, sf}`. `source` is `neighbours` (the repeater's neighbour table; always `route: "direct"`, `via: []`, `from` the neighbour, `to` the repeater, `ts` the time the repeater heard it) or `trace`. A trace gives one sample per segment that has the repeater at one end. **A sample's `route` is derived from where the repeater sits in the trace path, not from the stored `traces.route`**: `direct` when the repeater is the first hop, `remote` when relays come before it, and then `via` names them (a key when one known node matches the hash, else the hash). A path `[R]` or `[R, X, R]` is direct, as before the migration; any other path containing the repeater is handled by position (a path `[a, b, R, b, a]` gives a remote sample `R<->b` with `via: [a, b]`). `from`/`to` are `"companion"`, the repeater's key, or a node's key or hash. A failed trace gives one sample for the segment into the repeater, with `ok: false` and no SNR. `tx_snr` is the SNR at which the peer heard the repeater, `rx_snr` the SNR at which the repeater heard the peer; either can be absent.
- Out path changes are still not logged: `contacts.out_path` is overwritten. **Not built**: a `contact_paths` history table. The Remote lane therefore shows the current stored route only (from the reachability response, 4.2) and the routes recorded on traces (`via`); "route history" and sent/delivered counts per route are a later step with their own migration.
- **Not built**: `GET /api/v1/contacts/{key}/route` with `segments` and `reached_through`. Per-segment readings for the route strip come from `GET /contacts/{key}/links` and the latest trace; "reached only through this repeater" needs a query over `advert_observations.path` and message paths and is a later step.

TypeScript (`web/src/api/types.ts`, `client.ts`): `LinkSample`, `LinkRoute`, `TraceRoute`, `TraceRecord` (with `target`, `route`, `via`, `sf`); `api.contactLinks(key, since)`; query key `qk.contactLinks(key, since)`.

### 4.2 Reachability

Built: `internal/diag/reachability.go` (rules and builders), `internal/store/mesh.go` (`LastReplies`, `ReplyKinds`), `internal/store/requests.go` (`RecordRequest`, `RequestSummaries`), `internal/radio/remote.go` (`noteRequest`), `internal/api/mesh.go` (`contactReachability`, `networkRepeaters`).

`GET /api/v1/contacts/{key}/reachability` (`read`; 404 for an unknown contact, 400 for a malformed key). `GET /api/v1/network/repeaters` carries the brief part as a `reachability` object on each node that is a known contact. All times are Unix milliseconds.

```json
{
  "public_key": "<64 hex>",
  "state": "answering", "since": null,
  "last_reply_at": 1766570000000, "last_reply_kind": "status",
  "last_heard_at": 1766583000000, "last_advert_at": 1766580000000,
  "expected_interval_secs": 900, "reply_window_secs": 1800,
  "attempts_since_reply": 3, "last_attempt_at": 1766583600000,
  "route": "remote", "hops": 2, "route_source": "out_path",
  "out_path_len": 2, "out_path": "7ac3", "hash_size": 1,
  "path": [{"hash": "7a", "by": "unique", "...": "..."}, {"hash": "c3", "by": "unknown"}],
  "last_hops": 3, "path_disagrees": true,
  "has_saved_password": true,
  "clock_skew_secs": -2, "clock_status": "ok"
}
```

States are decided by `ClassifyReachability` (documented in the file and in `docs/api.md`) from three inputs: the latest reply, the node's last-heard time and a reply window W, which is **twice the poll interval** (`HOPLIGHT_REPEATER_POLL`) for a favourite, unblocked repeater or room server, else **one hour**. Checked in this order: `never_replied` (no reply recorded); `answering` (latest reply at most W old); `heard_not_answering` (reply older than W, but something heard from the node at most W ago); `silent`. `since` is when the better state's window ran out (null for `answering` and `never_replied`). The first draft proposed `max(6 h, 3 x poll)` and a separate 24 h heard window; the shipped single window is shorter, so a repeater polled every 15 minutes shows `heard_not_answering` after 30 minutes without a reply.

A **reply** is any answered request HopLight sent: `last_reply_kind` is one of `status`, `telemetry`, `neighbours`, `login` (a refusal is an answer), `cli`, `trace` (a trace whose target is this node), `owner`, `acl`, `path` (path discovery). Each request is logged in `node_requests` (`public_key, kind, at, answered, user_id`) when it reaches the air and is either answered or times out; a request refused before transmitting (rate limit, bad argument) or cancelled is not logged. Status, telemetry and neighbour answers stored before the log existed still count as replies.

**Attempts** are reported beside the state and never change it: `attempts_since_reply` is the number of unanswered requests after the latest reply (all of them when there has been none), `last_attempt_at` the latest request of any kind or null. `never_replied` with `attempts_since_reply > 0` is "asked N times, not answered, last asked at ..."; `never_replied` with 0 is "not asked yet". The UI prints both under the chip.

`route` is `direct` (zero relays), `remote` (at least one) or `unknown`. `hops` and `route_source` come from the stored out path (`out_path`) or else the last packet's hop count (`last_hops`). `path` is the stored out path with the relay nearest this radio first and relay names where the hashes resolve (`by` as `PathHop.by`: `unique | link | distance | recent | unknown`). `path_disagrees` is the mismatch flag of 2.2. `clock_skew_secs` and `clock_status` come from the node's adverts over 7 days.

The event stream sends `node.request` (`{public_key, kind, answered, at}`) for every logged request, so a page can refresh the node's reachability and the transmit state when one finishes. TypeScript: `Reachability`, `ReachabilityBrief`, `ReachabilityState`, `ReplyKind`, `NodeRequestEventData`; `api.contactReachability(key)`; `qk.contactReachability(key)`. `wsCache.ts` invalidates that query on `status.result`, `telemetry.result`, `neighbours.result`, `node.request` and a stored `trace.result`.

**Not built**: `GET /network/reach`. The Repeaters list uses the `reachability` object on `GET /network/repeaters`.

### 4.3 Event markers

Built: `internal/store/migrations/0005_markers.sql`, `internal/store/markers.go`, `internal/api/markers.go`. Markers belong to one node; there are no mesh-wide markers (`public_key` is required and the contact must exist).

| Operation | Permission | Audit action |
|---|---|---|
| `GET /api/v1/contacts/{key}/markers?from=&to=` | `read` | none |
| `POST /api/v1/contacts/{key}/markers` -> 201 | `network:diagnose` | `marker.create` |
| `PATCH /api/v1/contacts/{key}/markers/{id}` | `network:diagnose` | `marker.update` |
| `DELETE /api/v1/contacts/{key}/markers/{id}` -> 204 | `network:diagnose` | `marker.delete` |

`from` and `to` are RFC 3339, inclusive; the list is oldest first, at most 1000. A marker is `{id, public_key, at, kind, label, note, readings, created_by, created_at}` with RFC 3339 times. Create takes `at` (default now), `kind` (`antenna`, `power`, `firmware`, `config` or `note`), `label` (required, at most 80 characters), `note` (at most 1000 bytes) and `readings` (a JSON object of at most 2048 bytes, a snapshot such as `{"snr_db": 4.5, "rssi_dbm": -92}` taken when the marker is made). Patch changes `at`, `kind`, `label` or `note`; `readings` are not editable. Any user holding `network:diagnose` may change or delete any marker (the first draft limited deletes to the creator or an `admin`). Events: `marker.created`, `marker.updated`, `marker.deleted`, each carrying the marker. Exported to InfluxDB as `marker` (4.8).

The first draft's kind `position` does not exist. The aiming view's "Mark position" creates kind `antenna` with `readings` holding the median SNR both ways and the position number (`{"position": 3, "snr_in_db": ..., "snr_out_db": ...}`) and a label such as "position 3".

TypeScript: `Marker`, `MarkerKind`, `MarkerCreate`, `MarkerPatch`; `api.contactMarkers(key, {from,to})`, `api.createMarker`, `api.patchMarker`, `api.deleteMarker`; `qk.contactMarkers(key)`, invalidated by the three `marker.*` events.

### 4.4 Decode limits

Built: `internal/lora/limits.go`, `internal/api/mesh.go` (`getRadio`), `web/src/lib/loraLimits.ts`.

`GET /api/v1/radio` returns `decode_limit_db` (the limit at the connected radio's spreading factor, `null` when it is not connected or the factor is outside SF5 to SF12) and `decode_limits` (`[{sf, snr_limit_db}]`, SF5 to SF12). The values are from the LoRa receiver table of the Semtech SX1261/SX1262 datasheet (DS.SX1261-2): SF5 -2.5 dB, SF6 -5, SF7 -7.5, then 2.5 dB lower per step to SF12 at -20 dB. `lora.DecodeLimitDB(sf)` returns `(limit, true)` or `(0, false)`; `lora.MarginDB(snr, sf)` is the margin. The first draft's table covered SF7 to SF12 and cited SX127x datasheets from memory; the shipped table is SF5 to SF12 and cites the SX126x datasheet. The limit is bandwidth-independent in the datasheet table and real receivers vary, which is why the UI calls it a decode limit and the margin a guide (open question 3).

**Per-sample spreading factor (built, replaces the first draft's "current SF for history")**: the radio's spreading factor is stored with each trace (`traces.sf`) and each neighbour snapshot (`neighbors.sf`) when it is recorded, null for older rows or when the radio's settings were unknown. `LinkSample.sf`, `TraceRecord.sf`, `Neighbor.sf` and `TraceResult.sf` return it. A historical margin is `snr - decodeLimit(sample.sf)`; when `sf` is null the UI uses the radio's current factor and says so. Neighbour-table samples carry the factor in force when HopLight fetched the table, which is a close but not exact stand-in for when the repeater heard the neighbour.

TypeScript: `RadioResponse.decode_limit_db`, `decode_limits`, `DecodeLimit`; helpers `decodeLimit(sf)` and `marginDb(snr, sf)` in `web/src/lib/loraLimits.ts`.

### 4.5 Transmit pacing in the API

Built: `internal/radio/pace.go` (`pacer.state`, `Service.TxState`), `internal/api/mesh.go` (`getRadioTx`). The first draft put a `tx` block on `GET /diag/policy`; a separate endpoint is used because `/diag/policy` is mounted only when the diagnostics manager exists and the pacer belongs to the radio service.

`GET /api/v1/radio/tx` (`read`; sends nothing):

```json
{"min_gap_ms": 2000, "next_allowed_at": 1766583612000, "queued": 1, "estimated_wait_ms": 3400,
 "queue_limit_ms": 20000, "busy": false, "user_limit_per_minute": 20, "user_used": 4}
```

`min_gap_ms` is `HOPLIGHT_RADIO_TX_MIN_GAP` (2 s). `next_allowed_at` is null when a transmission could start now. `estimated_wait_ms` is the time to the next slot plus `min_gap_ms` per queued request: count down from it rather than from `next_allowed_at` so a wrong client clock does not matter. An interactive request that would wait longer than `queue_limit_ms` (20 s) is refused with "too many transmissions are queued"; `busy` says that is the case now. Diagnostic runs and the poller wait however long it takes. `user_limit_per_minute` and `user_used` are the calling user's allowance (20) and use in the last minute. A diagnostic run additionally spaces its own traces by `min_spacing_secs` on `GET /diag/policy`. TypeScript: `TxState`, `api.radioTx()`, `qk.radioTx`; invalidated by `node.request`.

### 4.6 Smaller changes

- **Not built**: `GET /api/v1/diag/runs?repeater=<key>`; the Run list filters client-side until a run list is large enough to need it.
- Bucketing and medians for heatmaps and the change table are done in the browser from `GET /contacts/{key}/links`, which returns every sample in range. If a 90-day range proves slow the endpoint grows a `bucket` parameter then.

### 4.7 Stored login session (step 14)

**Built in the browser instead (step 14).** `web/src/features/nodes/workbench/manage/session.ts` keeps `{ts, status: active|rejected|unanswered, role, admin, permissions, firmware_level, server_time}` per repeater in `sessionStorage` (never a password); `cliSession.ts` logs in with the saved password before a command when there is no record or the last command got no reply, and never after a rejection. The server-side table below was not built; it would let a second browser see the session.

**Not built (server side).** Next free migration is `0008_sessions.sql`: `repeater_sessions(public_key TEXT PRIMARY KEY, ts INTEGER NOT NULL, role TEXT, admin INTEGER, permissions INTEGER, firmware_level INTEGER, server_time INTEGER, expired INTEGER NOT NULL DEFAULT 0)`. `contactLogin` writes it on success; a failed admin request with a "not logged in" error sets `expired = 1`. `GET /api/v1/contacts/{key}/session` (`repeater:admin`, the permission of login) returns `LoginResult` plus `{ts, expired}` or 404. No secret is stored (the saved password stays in the existing `SetAdminSecret` path). Since login is now a logged request, `node_requests` already records when the last login was answered; the session table adds the role and permissions.

### 4.8 InfluxDB (and PostgreSQL) export

Built: `internal/tsdb/tsdb.go`, `internal/fanout/exportworker.go`; table in `docs/configuration.md`. Fields stay floats, tags bounded.

| Measurement | Shipped |
|---|---|
| `trace` | tag `route` (`direct`, `remote`, `unknown`) added to the existing `ok`, `path`, `target` |
| `trace_hop` | tag `route`; field `margin_db` (SNR minus the decode limit at the trace's spreading factor; absent when it is unknown) |
| `repeater_neighbour` | tag `route` (always `direct`); field `margin_db` (at the snapshot's spreading factor; absent when unknown) |
| `marker` | tags `node` (12 hex), `kind`; field `marker` = 1; string field `label`; stamped with the marker's `at` |
| `reachability` | tags `node`, `name`, `state`, `from` (previous state, absent on the first point after start); fields `changed` = 1, `attempts_since_reply`; written when a repeater's or room server's state changes, checked once a minute |

The first draft's `route_kind`/`route_hops` tags and fields, `sf` tag, `repeater_reach` with `state_code`, a `route` tag listing the relays, and `label` as a tag are **not** built: a relay list as a tag would make a new series for every route, `sf` is folded into `margin_db`, and `label` is a string field. `Measurements` lists `reachability` and `marker`. New tags are additive: a Grafana query that groups by every tag gains series, noted in `CHANGELOG.md`.

### 4.9 Documentation touched by the backend steps

`internal/api/openapi.yaml` (each operation with `x-permission`), `docs/api.md` (Repeater reachability, Event stream, Event markers, Transmit pacing, Spreading factor with each sample, Decode limits), `docs/configuration.md` (Metrics export table), `CHANGELOG.md` under "Unreleased". No new environment variable.

---

## 5. Components

New code lives in `web/src/features/nodes/workbench/` unless a path says otherwise. Libraries are those already in `web/package.json` (read): `react`, `react-router`, `@tanstack/react-query`, `recharts` 3, `cytoscape` 3, `maplibre-gl` (not used here), `lucide-react`, `clsx`, Tailwind 4. **No new dependency is proposed.** Where a chart library would be the usual choice (D3 for the polar and heatmap, a command-palette package, an audio library), the design uses plain SVG and platform APIs: SVG gauges, strips, heatmaps and box plots are 50 to 150 lines each, are testable as pure functions plus markup, and avoid a licence check. Recharts stays the time-series library, already used by `PerfChart.tsx`.

Test tooling that exists: `vitest` 5, `@testing-library/react`, `@testing-library/jest-dom`, `jsdom` (`web/package.json`). There is no browser test runner; visual checks are screenshots taken by the build agent at 1440x900 and 390x844.

### 5.1 New components

| Component (file) | Responsibility | Props (principal) | Library | Tests |
|---|---|---|---|---|
| `Workbench` (`Workbench.tsx`) | Host: header, time bar, view switch by `?view=`; replaces `RepeaterTab` | `{contact: Contact}` | react-router | renders each view from the URL; default `links`; permission gating (login/CLI hidden without `repeater:admin`) |
| `useWorkbenchState` (`useWorkbenchState.ts`) | Parse and write `view, from, to, sel, m, cursor, sf` | returns `{state, set, link}` | react-router | round trip of every param; invalid values fall back; `set` does not drop other params |
| `ConnectionHeader` | Compose chip, badge, mismatch bar, strip, actions, pace | `{contact, reach: Reachability, radio}` | none | each of the four states renders its label and colour class; mismatch text; phone variant by `matchMedia` mock |
| `ReachChip` (`ReachChip.tsx`, also exported to `features/repeaters/`) | Four states of 2.4 and the attempts line | `{reach: Reachability}` | lucide-react | label per state; `silent` shows relative time and absolute title |
| `RouteStrip` | Strip of nodes and segments, in-flight dot | `{reach: Reachability, samples: LinkSample[], limitDb: number\|null, inFlight?: InFlight}` | SVG | unknown segment renders "unknown", never a number; weaker-direction colour; band word present; reduced-motion text |
| `routeMath.ts` | `marginDb`, `marginLevel`, `weakerSide`, `segmentLevel` | pure | none | band edges (-0.1, 0, 2.9, 3, 9.9, 10); null handling |
| `MarginGauge` (`MarginGauge.tsx`) | Two-sided gauge | `{left: number\|null, right: number\|null, scale?: number, size: 'row'\|'large'}` | SVG | negative margin renders hatch and number; null renders "no reading"; `aria-label` reads both numbers and bands |
| `SnrSparkline` | Tiny line with limit | `{points: {ts,snr}[], limitDb, from, to}` | SVG (generalises `features/health/Sparkline.tsx`) | empty and one-point input |
| `DirectLane` | Table of neighbours with gauges, sorting, row selection, phone cards | `{key, samples: LinkSample[], limitDb, range, sel}` | none | sort by weaker side; keyboard arrows and Enter; row states (never heard, no data, stale); no horizontal scroll class on the phone variant |
| `NeighbourDrawer` | Drawer/bottom sheet | `{peer, samples, markers, onClose}` | recharts + SVG | opens on `sel`; Esc closes and returns focus; box plot quartiles |
| `SnrDistribution` | Box plots per direction | `{values: number[]}` | SVG | quartiles of a known set; n < 5 shows points |
| `RemoteLane` | Route, route history, hop segments, reached-through | `{reach: Reachability, traces: TraceRecord[]}` | none | evidence text per source; empty state when `route` is direct ("This repeater is heard directly") |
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
| `AimingView` | Full-screen phone aiming | `{contact, limitDb}` | Web Audio, Screen Wake Lock (platform) | peak hold and reset; trend word and dead band; pace countdown; Mark position calls `createMarker` with kind `antenna` and `readings`; tone off by default; no tone before a user gesture |
| `aiming.ts` | `peakHold`, `trend`, `toneHz(margin)` | pure | none | slope sign with dead band; pitch monotone in margin |
| `SessionPanel` | Persisted login | `{contact}` | none | shows stored session; expired state; login form otherwise |
| `SettingsForm` | Read back, edit, diff, apply, verify | `{contact}` | none | diff lists only changed fields; radio fields need typed confirmation; apply sends one command per changed field then reads back; mismatch after read-back is shown |
| `settingsCli.ts` | field <-> `get`/`set` string, parse reply | pure | none | parse of each reply format against simulator output |
| `Console` | Replaces `CliCard` | `{contact}` | existing `components/Console.tsx` | history; confirm on `reboot` / `set` |
| `ClockCard` | Clock, drift, sync | `{contact}` | none | drift class from skew thresholds |
| `StatusPanel`, `TelemetryPanel`, `OwnerAclPanel` | Compact stored-first panels | `{contact}` | none | stored value with age; Request button calls the existing mutation |
| `CommandPalette` | Ctrl+K palette | `{items}` | none (listbox/combobox) | filter, Up/Down/Enter/Esc; transmitting commands labelled |
| `ChartCard` (`workbench/ChartCard.tsx`, extracted from `perf/PerfChart.tsx`) | Chart/Table toggle, markers, brush | existing `PerfChart` props plus `markers` | recharts | table toggle keeps focus; markers drawn |
| `PaceMeter` | Transmit pacing | `{tx: TxState, policy: DiagPolicy}` | none | text per state; no disabled buttons while waiting |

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

**Realistic SNR history with a step change ("antenna move")**: the live simulator cannot produce 14 days; a seeder writes them. `internal/demo/workbench.go` (new) exposes `SeedWorkbench(ctx, st *store.Store, now time.Time, seed uint64)` which inserts, for 14 days at 15-minute steps, the rows the real code would have written: `neighbors` (with `sf`), `traces` (with `target`, `route`, `via` and `sf`), `telemetry` status rows, `node_requests` rows (answered and unanswered, so attempts and reply kinds show), and one `node_markers` row (kind `antenna`). Per sample SNR = base + diurnal term (about +/-1 dB, peak mid-afternoon) + Gaussian noise (sigma 1.2 dB) + a **step of +5.0 dB** on the links of one repeater from day 8 at 14:10 (the marker "Antenna moved 3 m higher"); noise floor gets the same diurnal term and a bump at 18:00 on weekdays (to show as a heatmap column). The seed is fixed, so screenshots and tests are repeatable. It is invoked by `hoplight sim --seed-workbench` / the demo flag in `cmd/hoplight/main.go` (naming is the branch's choice). Tests: `TestWorkbenchScenarioStates` (the four reachability states come out as expected at `now` and `now+2d`), `TestSeedWorkbenchStep` (median of the 7 days after the marker minus the 7 days before is within 0.5 dB of +5.0), `TestSeedWorkbenchDeterministic`.

The migrations it seeds (`0004` to `0006`) are merged, so seeded rows carry `route`, `via`, `sf` and request attempts. A scenario node that ignores requests (Quarry RPT, Silo RPT) also produces unanswered `node_requests` rows when polled, which is what `attempts_since_reply` is tested against.

---

## 7. Build order

Fifteen steps. "Depends on" lists steps that must be merged first. Steps 1 to 4 are merged into `workbench` (`wb-route`, `wb-reach`, `wb-markers`, `wb-decode`), step 6 is merged with `wb-backend2`, step 5 (`wb-sim`) is in progress.

| # | Step | Depends on | Delivers | Done when |
|---|---|---|---|---|
| 1 | Route on every measurement | none | **Merged.** Migration `0004_trace_route.sql`, `TraceRecord.Target/Route/Via`, `diag.MetaFor`, `repeaterLinks` through relays with `LinkSample.route/via/from/to`. Not built: `contact_paths`, `GET /contacts/{key}/route` | a trace `[a, b, R, b, a]` yields a remote link sample `R<->b`; old rows have route `unknown` |
| 2 | Reachability | 1 | **Merged**, extended by `wb-backend2`. `diag.ClassifyReachability`, `GET /contacts/{key}/reachability`, `reachability` on `GET /network/repeaters`, `node_requests` log (`0006`), `attempts_since_reply`, `last_attempt_at`, all reply kinds. Not built: `GET /network/reach` | the four states by table test with a fixed clock; attempts counted; every answered request kind counts |
| 3 | Markers | none | **Merged.** `node_markers` (`0005`), `GET/POST /contacts/{key}/markers`, `PATCH/DELETE .../{id}`, audit, `marker.*` events | permission and audit tests like neighbouring endpoints |
| 4 | Decode limits | none | **Merged.** `lora.DecodeLimitDB`, `decode_limit_db` and `decode_limits` on `GET /radio`; `wb-backend2` adds `sf` stored with each trace and neighbour snapshot and `GET /radio/tx` | table equals the datasheet; unknown SF returns false |
| 5 | Simulator scenarios | 1 | `Scenario`, `SeedWorkbench` (in progress, `wb-sim`) | the scenario tests of section 6 |
| 6 | Influx export | 1, 2, 3, 4 | **Merged** with `wb-backend2`: `route` tags, `margin_db`, `marker`, `reachability` (4.8) | `tsdb` tests for each new point; `Measurements` updated |
| 7 | Connection header | 1, 2, 4 | `Workbench`, `useWorkbenchState` (view, from, to, sel only), `ConnectionHeader`, `ReachChip`, `RouteStrip`, `ActionBar`, `PaceMeter` (reads `GET /radio/tx`), `routeMath.ts`; `RepeaterTab` replaced, old cards temporarily kept below the header so nothing is lost mid-migration | header shows all three wireframe states against the simulator; screenshots at 1440 and 390 |
| 8 | Direct lane | 1, 4, 7 | `DirectLane`, `MarginGauge`, `SnrSparkline`, `NeighbourDrawer`, `SnrDistribution`; absorbs `NeighbourLinks` and `NeighboursCard` | gauge, sort and drawer tests; no horizontal scroll at 390 |
| 9 | Remote lane | 1, 7 | `RemoteLane`, `HopSegmentList`; reached-through list needs a new backend query (4.1) | works for Old Mill scenario; empty state for a direct repeater |
| 10 | Topology and polar | 8, 9 | `TopologyPanel`, `PolarPanel`, `components/PolarPlot.tsx` extracted from `AntennaTab.tsx` | Health antenna tab unchanged; selection shared with lanes |
| 11 | Markers and A/B | 3, 8 | `MarkerBar`, `CompareBar`, `CompareChart`, `ChangeTable`, `compare.ts`, `ChartCard` with markers on all charts | verdict table tests; same-hours warning; seeded step change reads about +5 dB "improved" |
| 12 | Heatmaps and run list | 1, 3 | `HourDayHeatmap`, `RunList`, `GET /diag/runs?repeater=` | heatmap shows the 18:00 noise column in the seeded data |
| 13 | Aiming view | 4, 11 | `AimingView`, `aiming.ts`, tone, wake lock, mark position | works on 390 px; no traces faster than the pace; tone off by default |
| 14 | Manage | 7 (host), 3 (config markers) | `SessionPanel`, `SettingsForm`, `settingsCli.ts`, `Console`, `ClockCard`, status/telemetry/owner-ACL panels, migration `0007` `repeater_sessions` + `GET /contacts/{key}/session` | read back, diff, apply, verify against the simulator; old cards removed |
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
4. **SF per sample.** Resolved: stored with each trace and neighbour snapshot (`sf`, migration `0006`) and returned on `LinkSample`. Rows from before it was stored have null; the UI uses the current SF for them and says so. A neighbour-table sample carries the SF in force when HopLight fetched the table, not when the repeater heard the neighbour, so a change of SF between the two is not seen.
5. **Terrain and line-of-sight profile: out of scope.** It needs outside elevation data (a service or a tile set), which the "no external service needed" rule rules out for a default install. The design leaves a place for it (a "Profile" tab next to Polar) but builds nothing.
6. **Settings `set` syntax.** Assumed from the console suggestions; the build step must verify each `get`/`set` pair against the firmware documentation and the simulator before the form is enabled, and disable any field it cannot verify.
7. **Reachability windows.** As shipped, `W = 2 x poll` (one hour when not polled) for both the reply and the heard window. With polling at its 15-minute minimum, one lost poll leaves a node `answering`, two make it `heard_not_answering`; `attempts_since_reply` tells the UI which. A repeater that adverts every 12 h with polling off is `silent` after two hours without a reply. The window is returned (`reply_window_secs`) so a wider one can become a setting.
8. **Marker editing.** Resolved: `PATCH` exists for `at`, `kind`, `label` and `note`.
9. **Marker scope.** Resolved: a marker belongs to one node; there are no mesh-wide markers. Permission `network:diagnose` for writes.
10. **Auto marker on settings apply.** Default: yes, kind `config`.
11. **Replay granularity.** The cursor steps by sample, not by clock tick; a hot spot of samples is skipped quickly. Default fine.
12. **Rooms.** Room servers share the Workbench tab but have no neighbour lane. Assumed; check `repeaterNeighbours` use for room type.
13. **Names.** "Workbench" as the tab label; "Links / Experiment / Manage" as views; "Direct" and "Remote" as lane names (the owner's definitions).
14. **Cardinality in Influx.** Resolved: `label` is a string field on `marker`, and `route` a three-valued tag (`direct`, `remote`, `unknown`) on `trace`, `trace_hop` and `repeater_neighbour`, so neither adds series per route or label.
15. **Datasheet figures.** Section 4.4: the shipped table (`internal/lora/limits.go`) cites DS.SX1261-2 and covers SF5 to SF12; this document did not re-read the datasheet.
16. **Route history and reached-through.** Not built (4.1): a `contact_paths` log and a query over advert and message paths. The Remote lane works without them (current route plus the routes on recent traces) and shows "not recorded" / "not available yet" where it needs them. Decide whether to build them before step 9.
