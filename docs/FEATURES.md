# Feature notes and platform limits

Each requested feature, what was built, how it works, and where Trello's Power-Up platform constrains it.

Two platform facts shape most of the design:

* **Storage.** A Power-Up stores data in Trello "pluginData": at most **4096 characters of JSON per card** and **4096 per board** (shared visibility). Every feature below keeps its data compact and capped. Settings → shows current board usage.
* **No server, no events.** A Power-Up is client-side code that runs in the browser of a member who has it enabled. Trello gives it no "card viewed", "user logged in" or timer events, and does not let it change Trello's own interface (no injecting a search box into a list). Anything that needs Trello's data beyond the card/board in view uses the Trello REST API with the OAuth 2.0 token each member grants via **Authorise** (per workspace; access tokens refresh automatically, refresh tokens last 90 days).

---

## 1. Card priority
* **Built:** `urgent / high / medium / low` stored on the card. Badge on the front, clickable "Priority" badge on the back (popup picker), list sorter *Priority (urgent first)*, filter by priority in the list filter and bulk-set in Bulk actions.
* **Code:** `public/js/features/priority.js`.

## 2. Companies House and deadlines at a glance
* **Built:** card back → **Company** tab. Enter the company number, or search by name (up to 10 matches with number, status, incorporation date and address; click one to use it). The box decides by shape: 1–8 digits or a prefixed number such as `SC123456` is looked up directly, anything else is searched by name. The Power-Up calls the proxy worker, which calls Companies House and returns the profile, filing dates and active officers. A compact snapshot (≈1 KB) is stored on the card so that **card-front badges** can show: accounts due, confirmation statement due, estimated corporation-tax payment date, and a red badge if the company is not *active*. Badge colours: red ≤14 days or overdue, orange ≤30, yellow ≤60, green otherwise. The snapshot refreshes from Companies House every time the card is opened (whichever Keel tab is showing; skipped if it was checked in the last minute), so the details and badges stay current. Code: `refreshOnOpen` in `public/js/tabs/company.js`.
* **Computed dates:** CT payment = 9 months + 1 day after the period end; CT600 = 12 months; VAT and PAYE in the CRM. Month-end periods follow the statutory month-end rule (30 June → 31 March / 1 April). They are estimates — confirm against HMRC.
* **Why a proxy:** the Companies House API requires a secret key and does not allow browser (CORS) requests. The worker (`worker/src/index.js`) keeps the key secret, restricts calling origins, and caches each company and each name search for an hour (the API allows 600 requests per 5 minutes).
* **Code:** `public/js/tabs/company.js`, `public/js/features/companies-house.js`, `worker/`.

## 3. Card views & board visits, including who is on the board and when
* **Built:** opening a card records `{member, time, count}` on that card (**Who viewed** tab, "Views" detail badge). Loading the board records a board visit per member (**Activity audit** board button: every board member with first seen / last seen / visit count, recent visit log, recently viewed cards across the board).
* **Limits:** Trello does not expose real view events. A view is recorded only when the viewer has this Power-Up enabled and the card/board actually renders; it is throttled (5 min per card, 15 min per board, per member) to respect storage. Members who never enabled the Power-Up show as "never (with Power-Up)". Viewer lists are capped at 25 per card, 40 members per board.
* **Code:** `public/js/features/views.js`, `public/js/tabs/viewers.js`, `public/js/views/audit.js`.

## 4. Card history
* **Built:** **History** tab lists the last 60 Trello actions on the card (created, moved, renamed, due set, completed, comments, members, labels, checklists ticked, attachments…) in plain English with time and member, **merged in date order with the client stage changes Keel records**: stage moves (from → to), tracks started or stopped, deadlines set by hand or back to automatic, and stage dates edited, each marked "Client stages". Filter buttons show **All**, **Client stages** or **Description** entries. Requires Authorise.
* **Description history:** every description save (from Trello's own activity, up to the last 100) is listed with who saved it and the words added and removed. **Show changes** shows the difference with the previous save: removed words struck through in red, added words in green, unchanged lines folded to two lines of context. **Show the full text after this save** shows that version; **Restore the text from before this save** (two clicks) puts it back, which is itself a save and appears in the history. Code: `public/js/lib/diff.js`.
* **Recording:** Trello does not record Power-Up data changes, so Keel keeps its own log in the worker's D1 database (`card_log`, newest 200 shown). The person is taken from the Trello token by the worker, not from what the browser sends. A change made while not authorised is saved but not added to the history (Keel says so).
* **Code:** `public/js/tabs/history.js`.

## 5. Card relationships (task card & subtask cards)
* **Built:** a card can have one parent and many subtasks. Link an existing card (search), create a new subtask card directly (REST), or set a parent. Front badges: `↑ Parent name` on the child, `☑ done/total subtasks` on the parent (green when all done). Clicking the "Subtask of" badge opens the parent. A subtask is "done" when its due date is marked complete.
* **Code:** `public/js/features/relationships.js`, `public/js/tabs/subtasks.js`.

## 6. Sub-points and order in checklists
* **Built:** **Checklist** tab shows every checklist with hierarchical numbering (1, 1.1, 1.2, 2…), indentation, move up/down, indent/outdent, add sub-point under an item, tick, delete, add item. Requires Authorise.
* **Drag to reorder (Checklist tab):** drag the **⠿** grip at the start of a row (mouse or finger) up or down; a blue line shows where it will land. An item's sub-points move with it. The new order is saved in Trello, so Trello's own checklist shows it too. The ▲ ▼ buttons still work. Items move within their own checklist.
* **No blank flashes:** ticking, choosing a state, moving, dragging and indenting show at once, before Trello has saved; the tab then reloads quietly in the background (off-screen, swapped in when ready), and goes back if a save fails.
* **Instruction text (Keel settings → Your view):** Full, Short (each how-to paragraph cut to one line; click it to read the rest) or Hidden. Per person, saved in their private Trello data so it applies on every board and device. Messages, warnings and empty-list notes always show. Settings also open from the card back (**⚙ Settings**, top right of the Keel section), in a window, for Trello apps where the Power-Up menu's settings popup does not work.
* **Filter and sort (Checklist tab):** **▸ Filter & sort** above the checklists opens a bar (collapsed by default; the button shows e.g. "(1 on)" while a filter or sort applies, even when the bar is closed). The bar has a **Filter items…** search box, a **Show** choice (all items, open items, done items, open with no state, or one state such as ⏳ Waiting) and a **Sort** choice (checklist order, name A–Z, name Z–A, by state, open first). Sorting compares names the way people read them (Step 2 before Step 10) and keeps sub-points under their item, sorted among themselves. A sub-point that matches the filter brings its parent along in grey italics; the heading says "showing X of Y". **Clear** goes back to every item in checklist order. The filter and sort only change what you see, and your Show and Sort choices are remembered in your browser for every card; dragging and ▲ ▼ are off while they're on.
* **Saving a sorted order:** with a sort chosen, **Save this order** changes the checklist's order in Trello to the one shown, once. **Keep sorted: …** does that and keeps the checklist sorted from then on: whenever someone opens the card's Checklist tab and an item has been added, renamed or changed state since, Keel puts the order right in Trello (items added in Trello itself are sorted the next time the tab is opened). A **↻ Kept sorted** label shows on that checklist and **Stop** turns it off; while it's on, items can't be dragged by hand. The choice is saved per checklist on the card (Keel storage key `checkSort`), so everyone sees it.
* **Tick states (Checklist tab):** clicking a box ticks or unticks the item as before. The **▾** beside each box picks a state: ✓ Done, ◕ Almost complete, ◑ In progress, ⏳ Waiting, ? Query, ✗ Not done, – Not needed (or **Clear**). The box shows the state's icon in its colour and a coloured label appears after the item; the checklist heading counts items per state (e.g. ⏳ 3 ◕ 1). Done and Not needed tick the item in Trello (Not needed is struck through in italics), so Trello's own count and badge stay right; the other states leave it unticked. States are saved by the Keel worker (D1 table `check_states`, per card); if an item is ticked or unticked in Trello itself, Trello's tick wins. Needs Authorise, like the rest of the tab.
* **Edit tick states:** **✎ Edit tick states** (below the checklists, or **Edit states…** at the bottom of any ▾ menu) changes the states for the whole board, like the States of a Status tick field: rename, pick an icon (124, grouped: Done & progress, Waiting & time, Problems, Not needed, People & contact, Documents, Money & tax, Flags & markers, each with a name) and colour, choose whether the state also **ticks it** in Trello, reorder (↑ ↓), remove (×) or **+ Add state** (up to 20). **Done** is Trello's own tick, so it can be renamed or restyled but not removed. Renaming keeps the items that already use the state; removing one leaves those items with no state. **Reset to defaults** goes back to the seven standard states. Saved by the worker (D1 table `check_state_defs`).
* **Board-wide and card-only tick states:** the editor has two tabs, **Whole board** (the states every card uses, above) and **This card only**. Open it on the card tab with **+ States for this card only** (it becomes **✎ This card's states (n)** once the card has some). A card's own states come after the board's in the ▾ menu under a "This card only" divider, and can be renamed, restyled, reordered, set to tick the item in Trello, removed, or all removed at once (**Remove all card states**). They don't change the board's list or other cards, and other cards can't use them. They also print, and they work in the Show filter and the By state sort. Up to 20 per card; ids can't clash with the board's. Saved by the worker with the card's item states (D1 `check_states.defs`, migration `0006`).
* **Printing checklists:** the Print / handover sheet shows checklists the same way: numbered 1, 1.1…, each box with its state's icon in colour, the state's name in a straight column against the right edge of the page, and per-state counts beside the checklist name. Subtasks print with the same boxes. The Checklists section's **Order** option prints either the **numbered checklist order** (default) or the list **as filtered & sorted on the Checklist tab** (same search text, Show and Sort, with a line saying what was applied); items keep their checklist numbers, and the parents of matching sub-points print in grey. Tick colours print even when the browser's "Background graphics" option is off, and the ◔ ◑ ◕ circles are drawn rather than typed, so they look the same on every computer and printer (on screen too).
* **How:** Trello checklists are flat, so a sub-point is an item whose name starts with `↳ ` (one per level, max 3). The prefix is visible in Trello's own view, so the hierarchy still reads correctly there. Reordering uses Trello's `pos` values.
* **Code:** `public/js/tabs/checklist.js`.

## 7. Accountancy client CRM
* **Built:** **Client stages** tab with four tracks — Bookkeeping, Year-end accounts, VAT return, PAYE/payroll. The **Tracks** row chooses which apply to the client (e.g. leave out VAT if not VAT registered, PAYE if no payroll); unselected tracks are hidden and keep their data. Each track can be **collapsed** to one line (stage and due date), or use **Collapse all / Expand all**; this is remembered per person and card. Each track has stage dropdown, "Next stage" button, the **date the stage last changed** (filled in automatically when the stage changes or the track is switched on; can be corrected, 2020 or later) and a note. The **period end is read from the card title** (day first, UK style): a date after YE / PE / QE / "year end" wins, e.g. "ACC YE31.08.26", "VAT QE 30/06/2026", "Year end 31 Aug 2026"; otherwise the first date in the title. Cards set up before this keep their saved period end until the title has one. Deadlines are computed per track: VAT = period end + 1 month + 7 days; PAYE = 22nd of the following month; accounts = Companies House *next due* if looked up, else period end + 9 months; bookkeeping target = period end + 1 month by default, **adjustable per board** in Power-Up settings → Client stage deadlines (months and days after the period end; month ends stay month ends). **Any track's deadline can be set by hand on a card** (Deadline box, 2020 or later); it is marked "Set by hand" with the automatic date beside it, "Use automatic" (or clearing the box) goes back, and the Client CRM table marks it with ✎. Active, unfinished tracks show as **card-front badges** (`VAT: In progress · 7 Aug`) coloured green (complete), blue (in progress), orange (≤14 days), red (overdue), grey (not started); which ones show is chosen in Power-Up settings → Card-front deadlines.
* **Board view:** **Client CRM** board button → every client card in a table (stage per track with "since" date, deadlines, Companies House dates, priority), with search, track filter, hide-completed, counters and CSV export (period end, stage, stage changed and deadline per track). Click a row to open the card.
* **Code:** `public/js/features/crm.js`, `public/js/tabs/crm.js`, `public/js/views/crm-board.js`.

## 8. Audit of logins and board activity
* **Built:** see §3 — the **Activity audit** modal is the audit log. It also lists scheduled actions that were executed and by what rule.
* **Limit:** Trello never tells a Power-Up when someone logs in. If you need true login auditing, that is only available to Trello Enterprise admins through Atlassian's audit log, not to Power-Ups.

## 9. Search bar at the start of a list that filters only that list
* **Built:** list menu (⋯) → **Filter cards in this list…** opens a popup with a live search over that list only (name, label, member) plus a priority filter; click a result to open the card.
* **Limit:** Power-Ups cannot add elements inside Trello's list header, so an inline search box is not possible from a Power-Up. If that exact placement is essential, it would need a browser extension (per-user install) instead. Trello's own board filter (`F`) filters all lists at once.
* **Code:** `public/js/features/list-filter.js`, `public/js/views/list-filter.js`.

## 10. Processes and routines
* **Built:** **Routines** board button → create named step lists (one step per line, `↳ ` for sub-points). Card button **Apply routine** adds the routine to the card as a checklist. Requires Authorise.
* **Limit:** routines live in the board's 4 KB bucket; the editor shows projected usage and refuses a save that would exceed it. Roughly 60–80 short steps in total per board. If you need more, the natural upgrade is to keep routine templates as cards in a "Templates" list and copy their checklists (REST) — ask for it if you hit the limit.
* **Code:** `public/js/features/routines.js`, `public/js/views/routines.js`.

## 11. Scheduled card actions
* **Built:** card button **Schedule action** → archive / move to list / mark due complete / set priority, at a chosen date and time. The front badge shows the next action (`⏰ Move to Done · 12 Jan 09:00`). Executed actions are logged in the Activity audit.
* **How it runs:** there is no server. Whenever a board member who has authorised the Power-Up opens the board, the Power-Up checks all cards (at most once a minute per browser tab) and runs any action that is due, using that member's token — so Trello's history will show that member as the actor. If nobody opens the board, due actions wait until someone does.
* **Exact timing options:** (a) Trello's built-in Automation (Butler) handles "on date X do Y" natively and server-side; (b) a scheduled Cloudflare Worker could poll the board with a stored token — this is a straightforward extension of `worker/` if you want it.
* **Code:** `public/js/features/scheduler.js`, `public/js/views/schedule.js`.

## 12. Who viewed
* See §3 (**Who viewed** tab on the card).

## 13. Bulk card actions
* **Built:** **Bulk actions** board button → filter by list/name, tick cards (or "Select visible"), choose move / archive / add label / add member / set due date / set or clear priority / mark complete, confirm, progress shown. Requires Authorise for everything except priority.
* **Code:** `public/js/views/bulk.js`.

## 14. Temporary cards
* **Built:** card button **Temporary card** → expire at end of today / 24 h / 3 days / 7 days / custom. Shows a pink `⌛ Temp · expires …` badge (orange within 2 days, red when due) and archives the card through the scheduler (§11), so the same execution rules apply.
* **Code:** `public/js/views/schedule.js` (mode `temp`), `public/js/features/scheduler.js`.

## 15. Feature switches (defaults, per-card, bulk)
* **Board defaults:** Power-Up gear → Settings → **Default features for cards**. Tick the features that should be on for cards. Every card that has not been customised follows these defaults, so a feature you switch off here disappears from all uncustomised cards at once (and comes back when you switch it on).
* **Per card:** card back → **⚙ Features** tab. Tick/untick any feature; the card is then "custom" and keeps its own full set. **Reset to board defaults** removes the override. A pill shows where a card differs from the board default.
* **Bulk:** board button **Bulk actions** → select cards → *Turn feature ON…*, *Turn feature OFF…* or *Reset features to board defaults*. These need no REST authorisation.
* **What a switch does:** off hides the feature's card-front badges, detail badges, card buttons and card-back tab, stops recording views (for *Who viewed*), hides the card from the Client CRM table (for *Client stages*), ignores the card's priority when sorting, and pauses scheduled actions on that card (they stay stored and resume if the feature is turned back on). Data is never deleted by a switch.
* **Switchable features:** Priority · Companies House · Fields · Client stages (CRM) · Subtasks & parent · Checklist sub-points · Card history · Who viewed · Scheduled actions & temporary cards · Apply routines. Board-level tools (Client CRM, Fields, Bulk actions, Routines, Activity audit, list filter) are always available.
* **Code:** `public/js/lib/features.js`, `public/js/tabs/features.js`, `public/js/views/settings.js`, `public/js/views/bulk.js`.

---

## 16. Custom fields (replacement for Amazing Fields)
* **Add / edit fields** (board button **Fields**): a sidebar lists the board's fields (drag, or Alt+↑/↓, to reorder; fields under a section tab are indented). **+ Add** opens a gallery of field types with live examples, searchable and grouped into *Basic*, *Examples* (VAT status, company number, UTR, status, priority, deadline, year end, fee, percentage, services, things to check, required text) and *Layout*. The editor for the selected field has: name, **Editor style** (switch between related types, e.g. segment buttons / dropdown / coloured chips, or text / multi-line / link / email / phone), options with colours, number format (£ € $ %) and decimals, number of stars, deadline colours; **Display**: show value on card front, show field name on card front, hide on new cards by default, required (red while empty), help text, placeholder; **Field editor layout**: width (full, 1/2, 1/3), label on top or on the left, background colour. **Clone field** and **Delete field** (two clicks). A **preview card** on the right shows any card of the board with the unsaved changes. Nothing is saved until **Save fields**; saving is refused if someone else saved the list in the meantime.
* **Field types (the full Amazing Fields catalogue, 112 types, plus 8 practice presets):**
  * *Basic (10):* Text, Checkbox, Dropdown, Segment Button, Coloured Chips, Number, Date / Time, Member, Progress Bar, Duration.
  * *Examples (16):* Status, Priority, URL, Phone, Email, Required Text, Multi-line Text Area, Like (thumbs up), Checklist Progress (worked out from the card's checklists, optionally one checklist by name), Percentage with Colour, Card ID Text (the card's number on the board with a prefix), Currency, Rating, Deadline Date (warning days), Ball Colour Progress (your own symbols), Last Updated (card created / last activity / due).
  * *Advanced (3):* Card Reference (link other cards; click to open), Field Header, Section Tab.
  * *Progress Bars (13):* Smooth, Block / Low, Braille Smooth, Braille Block, Circles, Squares, Block / Shade, Emoji Squares, Parallelogram, Rounded Rect, Tall Bar, Large Dots, Emoji Dots (plus a simple bar and your own symbols). Number and progress fields can be coloured by value (red / yellow / green thresholds, optionally reversed).
  * *Ratings (19):* Classic, Outlined, Pinwheel and 4-Point Stars, Circles, Large Circles, Bullseye, Squares, Diamonds, Hexagons, Hearts, Gold Stars, Red Hearts, Red Circles, Green Circles, Blue Squares, Moons, Batteries, Target; 3 to 10 symbols.
  * *Toggles (14):* Checkbox, Circle Check, Radio Dot, Check Only, Circle Check Only, Square Check Only, Toggle Switch, Star, Thumbs Up / Down, Lock / Unlock, Arrow Up / Down, Circle Arrow, Square Caret, Check / X (plus Like).
  * *Numbers (8):* Standard, No Grouping, Scientific, Engineering, Currency (any ISO currency), Accounting (brackets for negatives), Percent (0-1), Percent (0-100); 0–6 decimals.
  * *Dates (29):* 8 date formats (short, extra short, medium, medium weekday, full, huge, year only, month/year), 5 time formats (12-hour, 24-hour, with short or long timezone) and 16 date-and-time formats. Times are stored as HH:MM; dates with times as UTC and shown in each viewer's timezone.
  * *Practice:* VAT status, company number, UTR, year end, fee, services, things to check, time spent.
  * *Status ticks (3, Keel's own):* a tick box with several states instead of just on/off. Click the box to open the list of states and pick one; **Clear** empties it. Each state has a name, an icon (30 to choose from: ✓ ◕ ◑ ◔ ⏳ ✗ ? ! ⚠ – ✉ 👀 …) and a colour, edited under **States** in Manage fields (add, reorder, remove). Presets: **Status Tick** (✓ Done, ◕ Almost complete, ◑ In progress, ⏳ Waiting, ? Query, ✗ Not done, – Not needed), **Records received** (Received, Partly received, Chased, Waiting, Not needed) and **Review tick** (Ready for review, Reviewed, Needs changes, Query). On the card front the badge shows the icon and state in its colour; the table can filter and group by the state.
  * Not included: Amazing Fields' sample boards (they are board templates, not field types), formulas, and text validation / colour rules.
* **Card:** card back → **Fields** tab; each change saves immediately. **Visible fields** picks which fields this card shows (*All*, *None*, *Board default* or tick individual fields, grouped by section). Badges follow the card's visible fields; a required field that is empty shows a red "missing" badge if its badge is on.
* **Table view:** saved views as tabs (**+** saves the current settings as a new view; **Save view** updates the open one; views are shared by everyone on the board), search, **Filter** (per field: is / is not / contains / empty / before / after / > / <, and by list), **Sort** (or click a column heading), **Columns**, **Group by** (list, choice field or checkbox; groups collapse), **Show** 50–1000 rows, **Export to spreadsheet** (CSV of the filtered rows and shown columns, formula-injection safe). Choice buttons, chips, checkboxes and stars are edited directly in the cell; other cells become editable on click. ↗ opens the card.
* **Storage:** definitions, values and views are kept in the Keel worker's D1 database, not in Trello pluginData, so the 4 KB per-card limit does not apply (limits: 200 fields per board, 20,000 characters per notes field, 100 KB per card, 20 views). Every request carries the user's Trello token; the worker asks Trello whether that token can open the board/card before reading or writing, and caches a successful check for 5 minutes. Two people editing different fields of the same card do not overwrite each other.
* **Import:** **Fields → Import → Scan this board** reads other Power-Ups' data on the board and its cards through the Trello API (read-only) and lists what it finds. **Save a copy for import setup** stores that data in the D1 database so a mapping into Keel fields can be built from the real format.
* **Limits:** fields need the person to have authorised Keel; without it the tab shows an Authorise button and no badges are drawn. Badges refresh within a minute, or straight away after a change made in Keel.
* **Code:** `public/js/lib/fields.js` (types, gallery, formatting, badges, API), `public/js/lib/field-ui.js` (editors and card layout), `public/js/tabs/fields.js`, `public/js/views/fields-board.js` + `fields-manage.js` + `fields-table.js` + `fields-import.js`, `public/js/features/fields.js`, `worker/src/fields.js`, `worker/src/index.js`.

## 17. Card-front deadlines
* **Built:** Power-Up settings → **Card-front deadlines** chooses, per board, which deadline badges appear on card fronts: Companies House status (when not active), accounts due, confirmation statement due, corporation tax payment, CT600 return (off by default), and the client-stage badges for bookkeeping, year-end accounts, VAT and PAYE. Card-back details are unaffected. Badges for custom fields are chosen per field (**Show field value on card front**).
* **Code:** `public/js/lib/deadline-badges.js`, `public/js/features/companies-house.js`, `public/js/features/crm.js`, `public/js/views/settings.js`.

## 18. Several tabs at once on a card
* **Why not several Keel sections:** Trello allows one card-back section per Power-Up. A second copy of Keel registered as another Power-Up would have its own, separate storage, so it could not see Keel's data.
* **Built:** the Keel section's **⊞ Several tabs** button turns the tab bar into tick-boxes; each ticked tab shows as its own panel, one under another. **↑ ↓** on a panel moves it up or down (the tab bar follows the same order), **×** hides it; **✕ One tab** goes back to a single tab. Ctrl/Cmd/Shift-click on a tab adds it as a panel in one step. The choice is remembered per person (in this browser) and applies to every card.
* **Code:** `public/js/views/card-back.js`.

## 19. Print / handover
* **Built:** card button **Print / handover** opens a full-screen editor with a live page preview. **What to print:** tick and reorder (↑ ↓) Handover note, Card summary (board, list, start/due, priority, members, labels, card link), Description, Fields (only filled / shown on the card / all, grouped by section tab, notes as formatted text), Client stages (stage, since, deadline, note; period end), Companies House (details, deadlines, officers), Checklists (all or only open items, with sub-points), Subtasks & parent, Latest comments (3–25), Attachments. **Page:** always A4 portrait; text size, leave out empty sections, footer with who printed it, when, and "Page n of N" (the card's link is added to the footer only if **Card link in the footer** is ticked; off by default). The preview shows the real A4 sheets: a section that does not fit in the space left on a sheet moves to the next sheet instead of being cut off; only a section longer than a whole sheet is split (between list items, rows or paragraphs, never mid-line) and continues under "… (continued)". **Print / save as PDF** prints exactly those sheets, one page each.
* **Handover note:** written in the editor, saved on the card (up to 1,000 characters) and printed first in a highlighted box.
* **Board default:** **Save as board default** stores the layout for every card on the board; **Reset** returns to it.
* **Limits:** checklists, comments and field values need Keel to be authorised. The handover note shares the card's 4 KB Keel storage; if a card is full, Keel says so (the note still prints).
* **Code:** `public/js/views/print.js`, `public/js/lib/print-layout.js`, `public/js/lib/paginate.js` (A4 sheets), `public/css/print.css`, `public/js/features/print.js`.

## Data stored by the Power-Up

| Scope | Key | Contents |
|---|---|---|
| card | `priority` | `'urgent' \| 'high' \| 'medium' \| 'low'` |
| card | `company` | Companies House snapshot (number, name, status, dates, ≤8 officers) |
| card | `views` | `{ total, viewers: { memberId: { n, u, at, c } } }` |
| card | `parent` / `children` | `{ id, name }` / `[cardId]` |
| card | `crm` | `{ bookkeeping|accounts|vat|paye: { on, stage, changed, deadline?, note, period? } }` (`deadline` only when set by hand) (`period` only on cards set up before the title was used) |
| card | `schedule` | `[{ id, at, type, listId?, listName?, value?, temp? }]` |
| card | `fieldsRev` | time of the last Fields change (only used to refresh badges; values live in D1) |
| card | `handover` | handover note for Print / handover (≤1,000 characters) |
| board | `printLayout` | default print layout (only what differs from the standard) |
| card | `features` | per-card override `{ featureId: true/false }` (absent = follows board defaults) |
| board | `settings` | `{ chProxyUrl, cardBadges: { badgeId: true/false }, crmRules: { bookkeeping: { months, days } }, defaults: { featureId: true/false } }` |
| board | `routines` | `[{ id, name, steps[] }]` |
| board | `audit` | `{ members: { id: { n, u, first, last, v } }, log: [{ m, at }] }` |
| board | `scheduleLog` | last 15 executed scheduled actions |

Removing the Power-Up from a board (`remove-data`) clears the board-level keys; card-level data stays with the cards and is reused if the Power-Up is re-added.
