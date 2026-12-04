# Changelog

## 1.65.1

- **A tone for new alerts.** When a new alert arrives while LoyalFlow is open, a short two-note tone plays (a triple beat for urgent ones such as a P1 ticket). It needs no sound file. On the Notifications page, "Sound is on. Turn off" switches it off for that device, and "Play the tone" tests it. A phone or computer notification that arrives while LoyalFlow is closed uses that device's own notification sound.

## 1.65.0

- **New tickets reach the Support lead the moment they are raised.** A ticket with no owner now sends an alert, "New P2 ticket T-4301: needs an owner", to the Support head and Support leads (red for P1). The person who raised it is not alerted, and other teams are not. A ticket given an owner still alerts that owner, and a new task still alerts the person it is for.
- **Alerts appear on screen without a refresh.** The open page asks for anything new every 8 seconds while it is in front. A new alert shows as a pop-up, the bell count updates, and on Home, Tickets, Tasks and Approvals the list reloads by itself a few seconds later, but only when the person is not typing or in the middle of a form. The 8-second check stops while the tab is in the background. For when LoyalFlow is closed, the phone or computer notification (Notifications page, "Turn on notifications") already works.

## 1.64.1

- **A "To" date can no longer be before the "From" date.** In the leave request, task dates and other forms with a From and To, the To calendar greys out the days before the From date. If a To date was already chosen and From is moved later, To moves up to match.

## 1.64.0

- **Support Home shows tickets and tasks in one place, at the top.** Before, a support person's tickets, tasks and "Assigned to you" sat in different spots down the page, and a lead saw only tickets assigned to themselves. Now one card, "Support desk: tickets and tasks", comes right after the quick actions. A support lead sees the whole team's open tickets (past SLA first, then at risk, then by due time), who has each one, a count of tickets nobody owns yet, and the team's open tasks. A support executive sees their own. Buttons for the ticket board and all tasks are in the card.

## 1.63.0

Breaks come from the doors, not from tasks.

- **Entry and Exit devices.** Under Attendance, Punching machine, each device can now be marked Entry (way in), Exit (way out) or One device for both. With an Entry and an Exit device, a break is the time between going out and coming back in. The first punch of the day is the check-in; the last punch on the Exit device is the check-out; a person whose last punch is on the way in is still inside. Changing a device's door works the last two months out again.
- **"Take a break" is removed from My work.** A task now has only Start and Stop. Breaks marked on tasks in earlier versions are still counted in old days.
- **Where breaks show:** a Breaks column on each person's attendance month; each break with its out and back times in the day's details, with how far the total is over the lunch minutes in the attendance rules; a small label on the home page after check-in; and the break total on My work and Team at work.
- **New report: Breaks through the door** (Reports, Attendance): for each person and day, times out, minutes out, the longest break, minutes over the lunch allowance, and each out-and-back time. The "From check-in to first task" report now takes its break hours from the doors.
- Breaks are recorded and reported only. They change nobody's pay, hours or attendance status.
- Database step 0050 (door on each device; break time and count on each day).

## 1.62.0

Marking attendance from anywhere, and how long people take to start work.

- **Check in and Check out in the phone's bottom bar**, in the middle, on every page. It reads Check in, then Check out, then the day's two times. People who do not mark attendance (management) keep the earlier bar. Approvals moved out of the bar for everyone else; they are still under Waiting.
- **Home** already had Check in for everyone who marks attendance; it now has "Missed a punch?" beside it.
- **Miss-punch request for everyone.** It was always open to every employee, but only from the Attendance page. It is now also in the "New" menu on every page.
- **New report: From check-in to first task** (Reports, Attendance). For each person and day: check-in time, whether it was on the biometric device or in LoyalFlow, when the first task was started, the minutes in between, hours at work, hours on tasks, hours on breaks, hours on nothing recorded, and how many items were worked on. People who started no task are marked. For team leads, HR and management.
- No database change.

## 1.61.2

- **Dim background.** The coloured background was too strong. The page is now nearly white with only a faint hint of blue and mint in the corners; on phones it is plain. Panels are whiter with a thin outline and a soft shadow so they still stand out.

## 1.61.1

- **Calmer buttons.** The shine on buttons, the selected menu entry, tabs and filter chips was too strong. They are now plain solid colours with a soft shadow and gently rounded corners. The frosted panels and background stay.
- Each team's page icon keeps its own colour again (the glass look had turned them all blue).

## 1.61.0

A new look for the whole platform: glass.

- **Glass look on every page.** Frosted panels over a soft coloured background, round corners, shiny buttons, deeper shadows and larger text (14px). It is one stylesheet (`public/glass.css`) laid over the existing one, so every page changes together and nothing about how a page works has changed. Red, amber and green still mean late, at risk and good.
- **Lighter on phones.** Phones and small tablets get the same shapes without the frosting, with larger buttons and fields, so low-cost phones stay fast.
- **"New" button in the top bar** on every page: add a task, a leave request, an expense claim or (for people who work tickets) a ticket without leaving the page.
- **Gentle motion.** Panels rise in as a page opens, headline numbers count up, buttons lift when pointed at, and parts that load late show a shimmer. People who have asked their device for less motion get none.
- **Tables:** more room in each row, a header that stays in view, alternate rows lightly shaded.
- **Each person can switch back.** My account now has "Look": Glass (standard) or Classic. The choice is kept on that device only.
- The sign-in page keeps its own design. A dark version was tried and held back: boards and labels did not read well enough yet.
- No database change.

## 1.60.1

My work: the time on a task now adds up.

- **Fixed: time was lost on short stretches.** Each stretch of work or break was rounded to a whole minute on its own, so a stretch under 30 seconds counted as nothing and "Today" stayed at 0 min. Time is now kept to the second and added up, on My work, Team at work, the task's logged minutes and the work reports.
- **The clock carries on.** After a break or a stop, the clock on a task continues from the time already spent on it instead of starting again at 0:00:00. The line above it says how much was on it before.
- **Today's totals count live**, every second, while you work or are on a break. Under a minute is shown in seconds.
- An item you have started no longer says "Not started".
- Fixed the brown box behind the break reason list.
- Database step 0049 (seconds on each stretch; earlier stretches are recalculated from their start and end times).

## 1.60.0

Phone calls through Tata Tele Smartflo, for Support and Pre-sales.

- **Call from LoyalFlow.** A Call button beside the phone number on a ticket, a customer and a pre-sales lead. Pressing it rings the person's own Smartflo phone first; when they answer, Smartflo calls the customer. The voice stays in the Smartflo softphone.
- **Incoming call card.** When Smartflo rings a person, a card appears on their LoyalFlow screen with the customer's name, open tickets, and buttons to open the customer or lead or raise a ticket.
- **Phone calls page** (`/calls`). Each person sees the calls they made, took or missed; team leads of Support and Pre-sales and management see everyone's. Calls made from a ticket are listed on the ticket; calls also show on the customer and the lead.
- **Missed calls** stay on a "to ring back" list, warn the people who were rung (or the Support leads), and count in "Waiting on me" for the Support lead until someone rings back.
- **Recordings** stay with Tata. LoyalFlow keeps the link, and opens it only for the person who took the call, their team lead and management.
- **Phone settings** (`/calls/settings`): management enters the Smartflo API key (stored encrypted, never shown again), the number the customer sees, and switches calling on. The page lists the webhook addresses to enter in the Smartflo portal. Team leads and management save each person's Smartflo number.
- **Two reports** under Support: Phone calls by person, and Missed calls and ring-backs.
- Database step 0048 (calls; each person's Smartflo number). No new server setting: the key is entered on the settings page.

## 1.59.0 — 4 Dec 2026

**Punching from LoyalFlow with a photo and the position**
- Check in and Check out on a phone or a computer now open a punch window: the camera takes a photo at that moment and the position is read. Both are needed (HR can switch either off under Attendance, Office locations). Where the camera cannot be opened, the person takes the photo with the phone's camera button instead.
- The punching machine still works as before and needs neither.
- **Office locations** (Attendance, for HR and executives): each office gets a position and a fence in metres. "Use where I am now" fills the position from the phone; a pair copied from Google Maps can be pasted. More offices can be added.
- A punch inside a fence is **Work onsite**; outside every fence it is **Remote**. A day built from the machine is onsite. The day is counted by where it started. Until an office has a position, punches are saved as "not recorded" and never guessed.
- A vague position cannot pass as the office: the allowance for a poor fix is capped at 100 metres.
- The attendance sheet shows Onsite or Remote for each day. Clicking it shows the photo, the time, the place on the map and the distance from the nearest office. A person sees their own; a manager their team's; HR and executives everyone's.
- Punch photos are deleted after 90 days (HR can change this). The punch, its time and its place stay.

**Reports** (People, Reports, Attendance and leave)
- New: Onsite and remote working; Remote punches, day by day; Attendance register, day by day; Absent without leave; Late-coming violations and warnings; Miss-punch requests: every request; Headcount by department; Policies: who has accepted; Performance summary by person; Attendance and pay; Attendance and PF; Salary slips.
- Changed: "Miss-punch requests" is now "Miss-punch requests against accepted" with the share accepted. "Leave taken and balance" shows the policy's leave types and balances for dates from 1 January 2027.
- Pay reports are open only to people who run payroll. The performance summary is listed by name, not ranked, and leaves out Software Development and QA, which are reported as a team.

## 1.58.0 — 4 Dec 2026

Attendance and Leave Policy HR-AL-001, as decided by the COO on 4 Dec 2026. In force for dates on or after **1 January 2027** (HR can change the date under Leave rules). Leave and attendance before that date are left exactly as they were.

**Leave**
- Types: Earned leave, Sick or casual leave (one balance), Leave without pay, Maternity leave. Work from home is a separate request. The old Casual, Sick and Privilege types stay for dates before the policy only.
- Earned leave: 1.5 days credited each month to confirmed staff (18 a year), on the last day of the month by default. Sick or casual leave: 7 a year, in proportion for a person confirmed during the year.
- Probation: six months from joining, or the date on the person's record. No earned or sick or casual leave during probation; time off is without pay.
- The balance is enforced. A request beyond it is refused unless the person ticks "take the rest without pay"; the unpaid days are shown before sending.
- Only working days are counted: week offs and holidays inside a leave are free. A single day can be a half day (first or second half).
- Marked as exceptions for the approver: earned leave asked less than 7 days ahead, more than 4 earned or 3 sick or casual days in a row, planned leave in a notice period. HR can ask for a medical certificate on sick leave; only the person and HR can open it.
- Approval is unchanged: the manager, then HR. **Work from home is decided only by the COO or the CEO** and the approved day counts as worked.
- A person can cancel their own leave before it starts; HR can cancel any. HR can correct a balance, with a reason.
- **My leave** (left menu): balances, the leave book month by month, requests. HR and executives can open anyone's; a manager can open their own people's.
- **Year end**: unused earned leave per person at 31 December, to be paid out. Every balance starts fresh on 1 January.

**Attendance**
- Late coming: the first 3 late arrivals in a month, each up to 30 minutes, are excused. Later ones are violations with no cut in pay. More than 30 minutes late is a violation and a half day. The old automatic half day from the fourth late arrival applies only to dates before the policy.
- Hours: fewer than 5 working hours (lunch taken off) is not counted as a day; a day short of full hours by more than 60 minutes is a half day. The uncovered part of a day is without pay unless half-day leave covers it.
- **Late coming and warnings** (Attendance): after every 3 violations the next step is due: Warning 1, Warning 2, then a two-week Disciplinary Action Plan. HR, the COO or the CEO records each step with a note. HR, the person's manager, the COO and the CEO are told when a step is due. Managers see their own people.
- HR and the manager are told when someone is absent three working days in a row with no leave.
- **Work timings**: HR can add a timing (for example 10 to 7, five days) under Attendance, Rules, and chooses each person's timing and probation end date on their record.
- Executives remain outside attendance.

**Pay**: leave without pay, the unpaid part of a leave and the uncovered part of a short day reduce pay. Late violations alone do not.

**Policies** (left menu): HR publishes a policy as text, a PDF or both. Each person presses "I have read and understood"; the home page asks until they do, and again when the version changes. HR sees who has not.

**Joining checklist**: new steps for work timing and probation date, Teams account, induction and training plan.

## 1.57.0 — 4 Dec 2026

- **Internal entries are restricted.** Internal sales documents (every price list) and knowledge base entries marked "Internal reference only" are now open only to Sales, Pre-sales, Support leads and management (the COO, the CEO, other executives, heads of department and administrators). Everyone else cannot open them, download their files, see them in lists, find them by search, get them as ticket suggestions, or receive a written answer drawn from them.
- Entries loaded from a file are marked internal when their `evidence` column says "Internal ... only". Entries already loaded are marked by this update.
- A checker can mark any article **internal only** or **open to everyone** from the article's page.

## 1.56.0 — 4 Dec 2026

- **Sales documents** (left menu, and a tab in Sales): tech sheets, the company profile, brochures, presentations, case studies, price lists, certificates, manuals and videos, each with a kind, product, version and optional valid-until date.
  - Only the COO adds and changes documents for now. A document is available to the team as soon as it is saved. A new file replaces the old one, so only the current version can be opened.
  - Files: PDF, PowerPoint, Word, Excel or a picture, up to 25 MB. The words inside PDF, Word (.docx) and PowerPoint (.pptx) files are searchable. A video is added as a link.
  - Asking the knowledge base for "tech sheet for the handheld reader" returns the document.
  - **Sending to a customer uses the document's link on the company website.** LoyalFlow gives out no public link of its own. A document with no website link, an internal document, or one past its valid-until date cannot be sent. Copy, WhatsApp and Email buttons carry the website link, and the sender can note who it went to.
  - A price list is always internal only: no link, a clear warning on its page, and the same warning carried into search results and written answers.
- The largest upload the server accepts is raised from 8 MB to 36 MB to make room for a 25 MB document. **The developer must allow the same on the web server in front of LoyalFlow** (for nginx: `client_max_body_size 40m;`), otherwise large files fail before they reach LoyalFlow.

## 1.55.0 — 3 Dec 2026

Knowledge base, made ready for the prepared Loyal String package (504 entries in four collections).

- **Loader understands the package.** Columns `id`, `collection`, `category`, `keywords`, `source_id` and `evidence` are kept. In a zip, a folder that has a sheet is read from the sheet and its Markdown copies are ignored; folders named "do-not-index", "admin" or "product-review" are held back and named in the report. Loading a corrected file later updates the same entry by its `id` instead of adding a second one.
- **Delete.** Under "Files loaded", **Delete this load** removes everything one file brought in, published or not (Support lead, COO, CEO). Under Settings, **Empty the knowledge base** removes everything after typing DELETE (COO or CEO only). Both are recorded in the audit log.
- **The Support lead checks and publishes**, as well as the COO and CEO. Settings and emptying stay with the COO and CEO.
- **"This answer is wrong."** Anyone reading an article can report it and write the right answer. The article and its search result show "reported as wrong, being checked". The Support lead sees the reports on the Knowledge base page and in "Waiting on me", corrects the article (which closes the reports and tells the people who raised them) or confirms it is right.
- **Checking in bulk.** Waiting entries can be taken one collection at a time, approved per collection or per file.
- **Search.** No one collection takes more than half the results, so a large reference set does not crowd out the short direct answers. Entries marked as a design, an internal figure or "confirm first" carry that note in results, on the article and in the written answer.
- Browse by collection.

## 1.54.0 — 3 Dec 2026

- **Knowledge base: load many from a file** (Knowledge base, "Load many from a file"). A CSV or Excel sheet with `question` and `answer` columns (or `title` and `body`; optional `product`, `tags`, `source`, `video`), a Markdown file (one article; the first heading is the title, a `source:` line is kept at the foot), or a zip holding any number of these. Titles already in the knowledge base are skipped, so a file can be loaded again safely. The page reports what was loaded, skipped and left out.
- Loaded entries wait for approval like any other. The COO or CEO can tick "Publish straight away" when loading, or press **Approve all new** on the waiting list.

## 1.53.0 — 3 Dec 2026

- **Knowledge base** (Home, Knowledge base; also a tab in Support). Anyone types a question in English, Hindi or a mix and gets the matching articles with the exact passage marked.
  - Four kinds of entry: an article, a question and answer, a file (PDF, Word, text or picture, up to 5 MB; the words inside a PDF or Word file become searchable), and a video link (YouTube plays on the page).
  - Support, team leads, heads of department and executives write. Nothing can be seen or found until the COO or the CEO approves it. A change to a published article is held as a proposal; the published text stays until it is approved. Approvals show in "Waiting on me".
  - Written answer (AI): off until the COO or CEO switches it on under Knowledge base, Settings, and a Gemini key is saved (the same key Hiring uses). The question and the best-matching passages go to Google's Gemini, which must answer only from those passages and say so when they do not hold the answer. The answer names the articles it used. It arrives a moment after the search results.
  - "Did this help?" on every article and answer. Questions that found nothing, or whose answer did not help, are listed for the writers as what to write next.
  - Each article has a "check again by" date, six months after approval unless set.
  - A ticket shows up to three matching articles, and a closed ticket can be turned into an article.
- **My jobs** for the production floor (`/my-jobs`). People in Production who are not leads see one screen instead of the work orders board: their own jobs as large cards in English and Hindi, with one large button (Start, then Done), a Problem button that tells the team lead, and free jobs they can take. Leads keep the board.
- A part of a page can now arrive after the page (`data-load`).

## 1.52.0 — 3 Dec 2026

- **I need to buy or pay**: one page (Home shortcut "Buy or pay", and "Not sure which form?" on Expenses) that lists the ways money goes out in plain words and opens the right form. Where a person may not raise a request themselves, it says who to ask.
- **One joining list**: the Hiring onboarding list keeps only the three steps that decide "hired" (employee record, training completed, training assessment started). Documents, laptop, email, logins, payroll details and induction are on the person's joining checklist, which now starts by itself when HR creates the employee record from an accepted offer. The "New-hire onboarding" SOP is switched off, and the old "Onboard …" task is no longer created.
- **Executives and attendance**: executives do not check in. They are no longer shown as absent or late on their own sheet, are left out of today's attendance on Home, the team list and the attendance summary report, and never lose pay for a day without a record.

## 1.51.1 — 3 Dec 2026

- The left menu is grouped under short headings: My work; Money, orders and assets; Field.
- Claiming a payment: when none of the salesperson's customers has an unpaid estimate, the page now says what to do and links to Estimates.

## 1.51.0 — 3 Dec 2026

A full quality pass over every module, with fixes, and profile photos beside names.

**Profile photos**
- Each person adds or changes their own photo from My account (top right, their name). Until they do, the home page asks once at the top.
- The photo shows in a circle beside the person's name in more places: orders, the asset register, assets by person, handovers, office purchases, petty cash, purchases, the ledger, attendance, and joining and leaving checklists. A page that only knows a name still finds the right face.

**Faults found and fixed**
- Forms with several lines lost every line but the last when sent from the browser. This broke raising an office purchase, raising a purchase with more than one item, and "Ask Accounts to buy what is short". Fixed, with a browser test.
- The Accounts cash box listed the cash and payments of the people who hold their own petty cash, so its running balance was wrong. It now shows only its own lines.
- A salesperson's home page showed the company's ₹60 lakh bookings target as if it were their own. Removed; their own collections target stays.
- "Work orders past the promised date" counted jobs already dispatched, and a production person's home page listed dispatched jobs as late. Both now count only jobs still on the floor.
- The Production board's Dispatched and Delivered columns grew without end. They show the latest eight, with a link to the older ones.
- Staff could not see the customer's design approval link to send it again. It is now on the order.
- Bills and photos attached to assets, purchases, dispatches and designs were kept in a folder any signed-in person could read by guessing the file name. They are now in the private store and reach only the people allowed to see that record.

**Less duplication and confusion**
- The menu no longer shows a team's module to people outside it just because it holds Orders or Reports (a salesperson saw "Support" and "Production" with only Orders inside).
- "Waiting on me" now also lists requests waiting for the person's decision and tasks past their due date, so it is the one list of what a person has to do. For the COO and CEO, things waiting on one named person are gathered under one heading.
- Accounts desk: "Petty cash" is now "Accounts cash box", with a link to the petty cash held by HR and others, and the other way round. "Vendor bill" is now "Enter a bill", with a line saying when to use Purchases, Office purchases or Renewals instead.
- "Company → Dashboard" is renamed "Weekly KPI review", so it is not mistaken for Company overview.
- Home page shortcuts follow the team: Production, Accounts and HR get their own; "New lead" and "New ticket" no longer show for them.
- Phone: the bottom bar is Today, the team's main page, Tasks, Waiting and Approvals.
- Hiring: the row of eleven buttons is cut to the daily ones; set-up pages are a line of links below.
- Joining and leaving checklist steps can be changed under Settings → Lists and options → Organisation. The four leaving steps checked against the records cannot be switched off.
- My account: the developer's API token box shows only to administrators.

## 1.50.0 — 2 Dec 2026

Less chasing: a morning list of what is waiting on each person, joining and leaving checklists, a tracking page for the customer, and the old purchase screens closed.

- **Waiting on me** (left menu, everyone): what is waiting for that person to act on, worked out live from orders, payments, purchases and assets. It clears by itself when the thing is done. For the COO and CEO the same page is **What is stuck**: everything, grouped by the team it is stuck with.
- **Every working morning from 9:45** each person with something waiting gets one notification listing it, and the COO and CEO get one summary. Nobody is told when nothing waits on them. Covered: payments unclaimed for 2 days; welcome calls not made; full payment to confirm or verify; orders not taken up, designs unanswered for 3 days, orders ready and not dispatched, shipments not delivered in time; implementation not planned; purchases waiting for approval, to be ordered, to be received; money owed to vendors and credit bills due; asset handovers, assets to confirm, assets with people who left, warranties and renewals ending, unused paid seats, assets not confirmed by the holder; open joining and leaving checklists.
- **Joining and leaving checklists** (People → Joining and leaving). A joining checklist starts when a person is added; a leaving checklist starts when a person is marked inactive, or HR starts it earlier for someone on notice. A leaving checklist cannot be closed while the person still has an asset, a paid seat, petty cash or an unsettled advance in their name. A step can be marked "not needed" with a reason.
- **Tracking page for the customer**: every order has a private link (no login, no prices) showing order placed, design approval, manufacturing, dispatch with courier and tracking number, delivery, and the implementation date. Every message to the customer carries the link, and staff can open it from the order.
- **Old screens closed**: the simple "Purchase request" form in Approvals is removed (HR and Accounts raise purchases from Office purchases and Purchases). The old Procurement item list takes no new entries and shows only while it still has open items; the page is now "Forecast and material check".

## 1.49.0 — 2 Dec 2026

Assets, office purchases and petty cash.

- **Assets** (left menu, for everyone). **My assets** shows each person what is in their name: devices, SIM cards, and the subscriptions and logins they use. They confirm receipt ("I have received this"), report a problem, hand an asset to a colleague or back to HR, and can tell HR about something they hold that is not listed.
- **Company register** (HR): every physical and digital asset with tag (LS-LAP-001 and so on), serial number, cost, bill, warranty, condition and history. A subscription has seats: one for an individual plan, several for a team plan, each seat given to a person. Unused seats and what they cost a month are shown.
- **Handovers**: anyone can ask to hand over what is in their own name; nothing moves until HR approves, from the Handovers tab or from Approvals. HR can also give, take back and transfer directly.
- **Upload from Excel**, with a sample file, and a "By person" view. HR is told when someone marked as left still holds assets, and those assets are flagged in the register.
- **Office purchases** (HR, Accounts, COO and CEO): HR raises a request by category (stationery, toiletries, pantry, repairs…), the COO or CEO approves, HR records it received with the bill, and Accounts pays. A purchase can be **on credit** with a date to pay by; **Owed to vendors** shows what is unpaid and what is past its date. Payments go into the ledger under their category.
- **Petty cash held by people**: Accounts chooses the holders (to start with, the first person in HR and Lukman Nishad), gives them cash, and each holder enters every payment with category and bill photo. Balances per holder, a cap per payment, and a request for more cash. The Accounts petty-cash box stays separate.
- **Reports** under "Assets and office": Asset register; Assets by person; Subscriptions and licences; Office spend by category; Petty cash: every payment; Owed to vendors.

## 1.48.1 — 2 Dec 2026

- Home, today's attendance: the CEO is left out of the count and of the list of people not in, since he does not check in.

## 1.48.0 — 2 Dec 2026

Orders, part three: full payment, dispatch with insurance, shipment status, implementation and delivery (steps 11 to 15). The order-to-dispatch flow is now complete.

- **Full payment** (step 11): the salesperson confirms the customer has paid in full; Accounts verifies it or sends it back with a reason. If money is still to come, the salesperson must say why the order counts as settled (TDS, credit note). Accounts gets a task for each one.
- **No dispatch before full payment.** Only the COO can let an order go earlier, with a reason that stays on the order. Anyone on the order can ask, and the request reaches the COO in Approvals. The right can be given to others in Settings → Roles and permissions → "Orders and dispatch: Manage"; it is not automatic for anyone else, administrators included.
- **Dispatch with insurance** (step 12), entered by Production: courier, CHA for exports, transport or our own person; tracking number, invoice number, packages, expected date, insured value, insurer and policy, an optional packing photo and tracking link. An order can go without insurance only with a written reason. Dispatch is refused while manufacturing is unfinished.
- **Shipment status** (step 13): the customer is told on dispatch and on every status change (in transit, at customs, out for delivery, held up, coming back), unless the order is set not to notify. Support and the salesperson are told every time.
- **Implementation** (step 14): on dispatch the salesperson and the Support lead each get a task to agree the date with the customer. The plan (date, at the customer or remote, who from Support) is entered on the order, can be changed, and gives the Support person a task for that day.
- **Delivery** (step 15): Production confirms who received the goods, with an optional proof of delivery. That closes the order.
- The production jobs linked to an order move to dispatched and delivered with it, so the Production board and its on-time figures stay right.
- **Five new reports**: Orders at each stage; Open orders by age; Dispatches (time taken, on time, insurance, any before full payment); Orders with payment pending; Payments not claimed yet.
- WhatsApp Business templates used by these steps: `order_dispatched`, `shipment_update`, `implementation_planned`, `order_delivered`.

## 1.47.0 — 2 Dec 2026

Orders, part two: BOM, stock, buying with vendors, design approval and manufacturing (steps 6 to 10 of the order-to-dispatch flow).

- **Stock** (left menu → Stock and BOM, for Production, Accounts and the people who run the company). A list of parts bought and goods made, with the quantity in the store, a level to buy again at, a count-or-adjust with a reason, and the history of everything in and out.
- **BOM by product**: what one unit of each product needs. **Order BOM**: made on the order from its lines, times the quantity, and editable by hand.
- **Needed for orders**: one list across every open order: needed, in stock, being bought, short. Orders that can be made from stock today are listed. One button asks Accounts to buy everything that is short.
- **Vendors**: name, contact, GSTIN, what they supply, payment terms, number of purchases and the amount paid so far.
- **Purchases**, following the company's practice: Accounts raises the request with vendor and rates (or completes one Production asked for); the COO or CEO approves, from Approvals or from the purchase; Accounts marks it ordered, which gives it a PO number and a printable purchase order; Production receives the goods, in full or in part, straight into stock; Accounts records the payment, which goes into the ledger.
- **On each order**: Production starts the order, uploads the tag design and sends it. The customer opens a link, with no login, and approves or asks for changes; an answer given on the phone can be recorded instead. Manufacturing cannot start before approval. Starting it takes the order's materials out of stock. The two steps, laser marking then data binding, are ticked off, and the order becomes ready to dispatch.
- The customer is sent the design link, a confirmation when it is approved, and a message when manufacturing starts, by email and WhatsApp Business. A switch on the order stops the progress messages; the design link is always sent.

## 1.46.0 — 2 Dec 2026

- **Claiming a payment now follows the estimate.** The bank does not say who paid, so the salesperson says it. Step 1: choose the customer (only customers with an unpaid estimate are listed). Step 2: that customer's unpaid estimates are shown one at a time as the estimate itself, with Previous and Next to move between them. Step 3: claim.
- With one unpaid estimate the salesperson simply claims. With more than one, a tick is required to confirm that the estimate on screen is the one the customer paid for.
- The order takes its lines and its value (with tax) from the chosen estimate, and each payment on the order shows which estimate it was claimed for.
- If the deal is still open when the money arrives, claiming marks it as won. A discount still waiting for approval stops the claim until it is decided.

## 1.45.0 — 2 Dec 2026

Orders, part one: from a closed deal to an order that Production and Support can see (steps 1 to 5 of the order-to-dispatch flow).

- **Payments sheet.** Accounts uploads the bank statement as downloaded (Excel or CSV, with Value Date, Description and Credit Amount). Only money coming in is taken. The way of paying, the reference and the payer's name are read from the bank's description. A line loaded before is skipped.
- **Claim.** Each salesperson sees the payments nobody has claimed and ties one to their own won deal. Deals whose customer name matches the payer are offered first. One payment can be shared between deals, and a deal can take several payments. Accounts can set aside money that is not a customer payment, and undo a wrong claim.
- **Order.** The first claim on a deal creates its order, with its lines from the deal's estimate. The customer gets an email at once, and a WhatsApp message through WhatsApp Business when the server has its keys (until then the message waits on the order to be sent with one tap). The salesperson gets a welcome call to make and tick off.
- **Seen by everyone who needs it.** Orders is in the left menu for Sales, Production, Support, Accounts and the people who run the company: a board by stage, a list, and a page per order with a 15-step strip, payments, messages to the customer and its production jobs. Production and Support are notified of each new order.
- Home shows payments nobody has claimed on the Accounts card.

## 1.44.0 — 2 Dec 2026

Colour across reporting. Red, amber and green are kept for late, at risk and good; each team has one colour of its own on every screen; every colour comes with a label or number.

- **Target against collected**: a card for each salesperson with a ring for the percentage (green target met, amber on the way, red behind for the date), a bar with the target marked on it, and a trend line of the last 30 days.
- **Home**: coloured tiles with icons; attendance and today's tasks as a coloured tile for each team with a ring; a large progress bar for the month's collections against target; each team card in its own colour.
- **Every report**: coloured headline tiles, charts shaded by size with the latest month picked out, coloured chips for status words (Paid, Late, Won, Lost and so on), and number columns tinted so the big figures stand out. Hover on a bar for the exact figure.
- **Company overview**: each team's badge in its colour, and the bar against target coloured by standing with the percentage beside it.
- **Wins**: a colour for each kind of win. **Daily review**: coloured tiles and a done / partly / not done strip for each person. **Leads**: the stages as a coloured funnel, and a deeper colour scale on the India map.

## 1.43.1 — 1 Dec 2026

- **Target against collected, by person**: the target is now shown for the month only. Today, this week and the last three months show what was collected, with no target beside them. A new column shows what is still to collect in the month.

## 1.43.0 — 1 Dec 2026

- **Sales report: Target against collected, by person.** One line per salesperson with target, collected and percentage for today, this week, this month and the last three months, a total line, a chart, and Excel download. Under Sales → Reports, and linked from Home and the Targets page.
- The monthly target is spread evenly over the month's working days to give the day and week targets. Three months is this month and the two before it. A person or month with no target shows none; nothing is assumed.

## 1.42.0 — 1 Dec 2026

- **A target for each person.** On the Targets page, under the team targets, Sales has a table with one row per salesperson: the Collections target for the month (collections only; there is no individual target for sales won). Pre-sales has the same for Calls made and Leads passed to field sales. Each row shows the target, what is achieved so far and the percentage.
- Set by the COO, the CEO, the team's head, and anyone given the right to set that team's targets. A target carries on to later months until it is changed. Enter 0 to remove one. An empty box means no target; nothing is assumed.
- The foot of the table adds up the people and shows it against the team target, so a mismatch is seen at once.
- The person is told when their target is set, and sees **Your targets** with progress at the top of their day.
- The COO and CEO see each person against their target on Home.
- **Settings** now has a Targets link beside its sections.

## 1.41.0 — 1 Dec 2026

- **Left menu on computers.** Home, Company overview, My day, Wins, Daily review, Approvals, Tasks, Expenses and Notifications are always in view on the left, with their counts. Near me, Field team and Travel plans follow below a line for people who have them. A button at the bottom shrinks the menu to icons; the choice is remembered on that device.
- **Pages use the whole screen.** The empty margins on wide screens are gone. Forms keep a comfortable width.
- **Top bar unchanged.** The grid icon still opens every team area, and each team area keeps its row of tabs.
- **Panel on the right** of the Home pages on large screens: approvals waiting for you, your open tasks, new notifications and your day.
- **New Home for the COO and CEO: today across the company.** Attendance by team with who is not in, today's tasks by team from the daily review, collections expected and received today, and one card each for Sales, Pre-sales, Support, Production, Development, Accounts and the field team. The Company overview (the month against targets) is the next item in the menu.
- Phones are unchanged.

## 1.40.0 — 1 Dec 2026

- **Renewals and repeating payments** (Expenses → Renewals, for Accounts, the COO and the CEO). Add anything paid again and again: ChatGPT, Claude, hosting, internet, office tea, water. Each has an amount, how often (week, month, 3 months, 6 months, year), the date it is next due, how it is usually paid, and who uses it.
- The page shows what is late, due today and due soon, and the cost of an average month.
- **Record payment** writes the bill and its payment in the ledger and moves the due date on to the next round. The amount can be changed when the price was different that time. An invoice can be attached.
- Accounts (and the person who uses it) are reminded a few days before, on the day, and every week while it stays unpaid.
- A renewal can be stopped with a reason and started again. Each one keeps its history of payments.
- The Ledger page now shows **Vendor bills and renewals** to Accounts, below the people entries.
- Travel and fuel requests from **Support and Pre-sales**, as well as Sales, are now checked by the verifier before the COO or CEO approves. Other teams go straight to the COO or CEO.
- Card added as a way of paying.

## 1.39.1 — 1 Dec 2026

Travel money: the verifier (Rudrat Kumar Dey) now checks only the **Sales** team's requests. Travel and fuel requests from every other team go straight to the COO or the CEO for approval. The final approval is by the COO or CEO in every case, as before.

## 1.39.0 — 1 Dec 2026

**Where the field team is, on the map of India (Home → Field team).** A dot for each place people were last seen today, with their names; a dashed ring where someone planned to be. The table beside it gives the time, place, visits and distance for each person, and their travel plan for the day. The arrows and the date box move to any day: a past day shows where people were, a future day shows where they plan to be.

**Travel plans (Home → Travel plans).** Before a journey the person enters the days, the places in order (with dates for each if they differ), the purpose, who they will meet, how they will travel and the likely cost. The manager is told at once. Managers and executives see their team's plans for the next 60 days, and the next 14 days on the Field team page. A plan can be cancelled with a reason. "Ask for an advance" on a plan raises the advance tied to that trip.

**Travel money is verified first, then approved by the COO or the CEO.** This applies to reimbursements, advances and advance bills in the Travel and Fuel categories, and to any money raised for a travel plan. Step 1: the verifier (Rudrat Kumar Dey unless the COO or CEO chooses someone else, under Expenses → Limits and reminders) checks it. Step 2: the COO or the CEO approves; it appears in both their approval lists and either can decide. Nothing is owed and Accounts is not told until step 2. The person's manager no longer approves travel money. The verifier cannot give the final approval; the COO or CEO can decide at step 1 and skip the check. The verifier's own travel goes straight to the COO; the COO's own goes to the CEO. Other categories follow the existing rules.

Database: migration `0032_trips_travel_approval`.

## 1.38.1 — 1 Dec 2026

**Leads by state now uses the real map of India** in place of the grid of squares: every state and union territory in its true shape, shaded by number of leads, clickable for its towns. Very small territories (Chandigarh, Delhi, Puducherry, Lakshadweep and others) also get a dot so they can be seen and clicked. Jammu and Kashmir and Ladakh are drawn to their full extent. The outlines are built into LoyalFlow, so the map shows without an internet connection. Outline data: github.com/udit-001/india-maps-data, simplified for the screen.

## 1.38.0 — 1 Dec 2026

**Leads by state (Sales → Pre-sales leads → Map by state).** A map of India with one square per state, darker where there are more leads; a ranked table beside it; click a state for its towns (leads, open, never called, interested, demo, passed to sales, won, customers). Filters: caller, source, dates. The state is worked out from what was typed, the PIN code, or the town; towns whose state is not known are listed and set once.

**Where field staff were (Home → Field team / My trail).** For Sales and Support (the leadership can change the teams): the position is recorded at check-in, at each visit, at check-out, and every few minutes while LoyalFlow is open on the phone between check-in and check-out. Each person is shown a notice first and sees their own trail. Managers see their own people; executives see everyone. Any past day can be opened: positions in order with times, the shop or town, the distance, a map, and the month's days in a list. Executives are never tracked; nothing is recorded after check-out.

**Near me (Home → Near me, and on the phone home page).** Reads the phone's position and lists customers, the person's open deals and leads within 2 to 50 km, nearest first, with Call and Directions. Records in the same town with no position yet are listed separately. Support staff see customers and their open tickets.

**Positions.** A shop's exact position is saved whenever someone saves a visit there, or ticks "I am at this customer's place now". A PIN list gives the middle of the PIN area: upload a small list on the Map page, or the developer puts India Post's full list on the server as `pincodes.csv` in the data folder. With `GOOGLE_MAPS_KEY` set on the server, Google's address lookup fills street-level positions (button for the next 100, and up to 300 each night). A better position is never replaced by a rougher one.

**Customers** now have Area, State, PIN code and a position (Customer page → Place).

Maps use OpenStreetMap tiles loaded in the browser; where they cannot load, the lists carry everything.

Database: migration `0031_geo`.

## 1.37.0 — 1 Dec 2026

**Pre-sales daily activity log (Sales → Reports → "Pre-sales: daily activity log").** The sheet the team kept by hand in Excel, one line per person per day: Calls made, Potential clients, Details shared, Appointments booked, Deals closed, Status, Notes. LoyalFlow now fills it from what callers record on leads (calls, Interested, collateral sent, demos planned, won deals that began as that person's lead), with Status from attendance and leave and Notes from the day's Daily review lines. Exports to Excel like every report.

**Load the old log.** Pre-sales → Import from Excel → "The old daily activity log" takes the existing Excel or CSV sheet, title rows and all. NA, A, absent and other words in a figure column are kept as empty, never as zero. Names that are not in People are kept as written. Loading the same file again replaces the same days.

Database: migration `0030_presales_history`.

## 1.36.0 — 1 Dec 2026

**Quick visit (Sales → Pre-sales leads → Quick visit, and on the phone home page for Sales and Pre-sales).** One screen to fill at the shop: shop name, location, what happened. Optional: area, person met, phone, remark, follow-up date (one tap), and a photo of the visiting card or shop board (shrunk on the phone before sending). The phone's position is saved when allowed. The last location used is filled in already. If the phone number is already on the list, the visit is added to that lead. Visits show on the lead's history with a map link, in the team table, and in the note written on the deal when the lead is passed on.

**Location is now needed on every lead.** Adding a lead by hand needs a city or town. An Excel file must have a location column (City, Location, Town, District or Place); rows without a location are skipped and counted. New lead fields: Area or market, PIN code, map position, visit photo. A lead from a visit can have no phone number until one is added.

Database: migration `0029_lead_visits`.

## 1.35.0 — 1 Dec 2026

**Pre-sales leads (new, Sales → Pre-sales leads).** The Pre-sales flow from the first list to the handover:

- **Import from Excel or CSV.** The usual column names are read as they are (Shop name, Mobile, Location, Language, Source and so on). Only Phone is needed. A phone number already on the list is skipped and counted as a duplicate.
- **Share out** the unassigned leads: evenly at random among the people ticked, by location, or by language. Ticked leads can also be moved from one person to another on the list.
- **Call screen.** "Start calling" opens the first lead in the caller's queue (follow-ups due first, then leads never called). After the call: Interested, Asked to call back, No answer, Busy, Not interested or Wrong number, with a remark and a follow-up date. "Save and go to next lead" moves on.
- **Collateral on WhatsApp.** Files (up to 5 MB) and links are kept under Collateral. Ticking items opens WhatsApp with the message and links typed in; the lead moves to "Collateral sent". The message wording can be changed.
- **Demo**, online or offline, with date and time, then "Demo given" with a remark.
- **Pass to field sales.** Opens a deal in the pipeline for the chosen salesperson, with the calls, remarks and demo written on it. The lead then shows where the deal has reached.
- The team table (open leads, follow-ups due, calls today, collateral, demos, passed on), two reports (calls and results by caller; leads by source) and two measures on the Pre-sales row of the overview: Leads passed to field sales, Calls made.

Leads are kept apart from deals until they are passed on, so a bought list does not fill the pipeline, the forecast or the customer list.

Database: migration `0028_presales_leads`.

## 1.34.1 — 1 Dec 2026

Fix for "redirected you too many times" on the hosted site.

- Every page, redirect and data response now says `Cache-Control: no-store, private` (plus the CDN and LiteSpeed equivalents), so a CDN or the host's page cache can no longer store a "go to sign-in" or "go to home" answer and serve it to the next visitor. Static files are still cached as before.
- A sign-in cookie the server does not recognise (expired, or issued by another copy of the app) is now removed on the way to the sign-in page, which ends the back-and-forth.
- `/health` now reports the real version, an `instance` value that changes on each start, and the number of people on record, so it is easy to see whether the new version is live and whether two copies are running.

## 1.34.0 — 1 Dec 2026

**Wins wall (new, for everyone).** Home → Wins shows deals won in the last 14 days, people whose every planned task was confirmed Done on the last reviewed day (with "days in a row"), and today's birthdays and work anniversaries, each with the person's photo. Anyone can press Congratulate (once per win; the person is told). A strip on the home page shows the latest wins, and confetti plays once for each new win. When a deal is marked Won, every active employee gets a notification. Deal amounts are never shown on the wall or in that notification; only the day and month of a birthday are used.

**Hand over work.** On a person's page, People administrators can move all of that person's open work to new owners in one step: deals, customers, tickets, development issues, work orders, tasks and approvals, projects, hiring records, onboarding steps, direct reports and department headship. Closed work stays under the original name. The new owner is notified and the handover is audited.

**Morning summary and reminders.** At 9:30 on a working day, executives get the company summary and heads of department get their own team's: who is in, on leave, not in, what was left unfinished, overdue tickets, approvals waiting. At 11:00 anyone checked in with no task started gets a private reminder; at 11:45 their lead gets one message naming who. Each goes once a day, even if the server restarts.

**Reports.** The overview has a Period picker (the last 12 months), "Compare with the month before", and Saved views (private, with moving periods such as "This month"). Detailed reports have "Save this view". New page: What each measure means. Three new reports: Sales forecast (open deals by expected close month, weighted by stage), Bugs found after release (team level only), Staff leaving rate (People administrators only).

**People.** The profile page shows what the person is working on now, today's plan, and this month's attendance. Edit has Birthday, Last working day and Reason for leaving; marking someone inactive records the day.

**Hiring.** HR can write the English test (Hiring → English test): title, time, passage, questions with the correct answer, writing task. Each save is a new version; candidates already invited keep the paper they were sent.

Database: migration `0027_final_build` (job_marks, cheers, assessment_papers, dev_issues.found_after_release, employees.left_on, employees.leave_reason).

## 1.33.0 — 30 November 2026

- **Profile photos.** Each person can add a photo from their own profile page (People → their name → Add photo); a People administrator can add or change anyone's. The photo is cropped to a square and shrunk in the browser before it is sent, so any phone picture works.
- The photo then shows **wherever that person appears**: the top bar, the people list, boards and task lists, team views, the hiring calendar, and **in reports** beside the person's name, including the new department reports. Someone with no photo keeps their initials.
- Photos are kept in the data folder with the other private files, are only served to people who are signed in, and are included in the normal backup of the data folder. Only JPG, PNG and WebP pictures are accepted. Changing or removing a photo is written to the audit log.
- Excel exports are unchanged (names only).

## 1.32.2 — 30 November 2026

Four people have left the company: Amruta Junnarkar, Tirupati Jadhav, Rahul Pund and Sanpreet Singh.

- **On a new system** they are no longer in the employee list. The list now has 40 people.
- **On a system that is already running** they are marked as not active when this version starts: they are signed out at once, cannot sign in, are not counted in headcount or attendance, and lose administrator rights. Nothing is deleted: their deals, tickets, expenses, attendance and tasks stay on record under their names.
- HR requests (leave, miss-punch, onboarding tasks) that went to Amruta now go to the COO, who heads HR, until a new HR owner is chosen in Settings → Company.
- The demo now uses a sample HR person ("Meera Joshi, HR Executive (sample)") so the hiring screens can still be tried. She exists only in the demo, never on the real system.

## 1.32.1 — 30 November 2026

- The new company overview and department reports now fit a phone screen without sliding sideways.

## 1.32.0 — 30 November 2026

Reporting redesign, step 1: the new home page and department reports.

- **New home page for the leadership team: Company overview.** How many departments are meeting their own targets (a count, not a blended score), four company figures, every department's lead measure against its own target, what changed since last week, what needs attention, and approvals waiting. Status is always a colour, a symbol and a word; a department with nothing recorded shows "No data yet", never zero.
- **Click a department and its report floats up over the page.** The panel grows out of the place you clicked, with the charts drawing in. It shows the department's main result, supporting measures, trend, a breakdown, items needing attention, next actions that open the work itself, and all of that department's detailed reports. Esc or the cross closes it; "Open as a page" gives it its own address (`/reports/dept/SAL` and so on).
- **Ten department reports**: Sales, Pre-sales, Design & Marketing, Technical Support, Software Development, QA, Production, HR, Accounts & Finance, Leadership. Each is built only from figures LoyalFlow already works out. What it does not record is listed in a "Not collected yet" box.
- **Heads of department now see the company overview** and every department's summary. What lies behind a figure still follows each report's own rule; individuals see their own department's totals only.
- **Indigo accent on reporting pages only** (overview, department reports, the reports list, each report, and the 3D view, whose blocks are now one indigo family). The rest of LoyalFlow keeps its blue.
- Charts can be reached by keyboard, show a small card on hover or focus, and have a "Show as a table" switch. Motion is switched off for people who ask their device to reduce it.
- The earlier rotating view (today, this week, this month) is kept as "Wall display" for a screen on the wall, and remains the overview for team leads.

Not in this step (see the specification): period and comparison filters, site filter, saved views, the measure dictionary page, and report settings for administrators.

## 1.31.0 — 30 November 2026

- **CVs from the Apply link are now read properly.** Before, a CV sent through the public link was only read by simple rules, which cannot read most designed or scanned PDFs, so the summary stayed empty. Now it is read in the background straight after the person applies, with AI (Gemini) when that is switched on in Hiring → Settings. The applicant does not wait for it.
- The summary is never empty: until the CV is read, it shows what the applicant typed in the form (experience, employer, city, expected salary, notice).
- **"Read again" button on the CV card**, for CVs that came in before this fix or before the Gemini key was added. The card also says plainly when a CV could not be read, and why.
- **Public careers page** at `/careers`: lists every open vacancy whose Apply link is on, with the job description and an Apply button. Put it on the company website once (as a link, or shown inside a page with the code in Hiring → Settings); after that, opening or closing a vacancy updates the website by itself.

## 1.30.4 — 26 November 2026

CV upload is easier to find.

- **"Add candidate" now has a CV field.** Choose the file while adding the person; LoyalFlow stores it, writes the summary and fills in any details left blank (phone, employer, experience, location). If the file cannot be stored the candidate is still saved and you are told why.
- **"Upload CVs" button on the Hiring home page.** Pick the vacancy, then drop many CVs at once. Before, this button was only on each vacancy's own page.
- "Add candidate" opened from a vacancy now has that vacancy already chosen.
- The candidate side panel shows the CV with a link to open it.
- The public Apply page no longer offers old .doc files, which LoyalFlow cannot read; it asks for PDF or .docx.

## 1.30.3 — 26 November 2026

- **"Set password" on a person's page** (administrators only). Gives the person a temporary password, with a suggestion already filled in. They sign in with it and must choose their own straight away, so nobody else knows the password they use. Their other sign-ins are ended and the action is in the audit log. It cannot be used on your own account or on another administrator's.

## 1.30.2 — 26 November 2026

Sign-in links for new people.

- **"Sign-in link" button on a person's page** (administrators only). It shows a link you can copy or send by WhatsApp; the person opens it, chooses a password and signs in. Works for 24 hours, once. Use it for anyone without a company mailbox, or whenever an email does not arrive.
- LoyalFlow no longer says a password link "has been emailed" when no mail service is set up. Adding a person, "Reset password" and the "Forgot password" page now say plainly that email is not set up, and the administrator is given the link instead.
- **Password and sign-in emails now go through Microsoft 365 (the same Entra setup as hiring messages)** once the four GRAPH_ values are on the server. No separate SMTP setup is needed. Only these account emails use it; nothing else starts emailing.
- The emailed link for a newly added person now lasts 24 hours instead of 60 minutes.

## 1.30.1 — 26 November 2026

Review before deployment. No new screens; the site is lighter and a little safer.

- **Pages load faster on slow connections.** Pages, styles and scripts are now sent compressed (about one fifth of the size: a typical page goes from 60–240 KB to 10–40 KB).
- **Styles, scripts and images are kept by the browser** for as long as the version does not change, and are held in the server's memory instead of being read from disk on every request. A new release is picked up at once.
- The app's offline helper (service worker) is always checked for a newer copy, so updates reach phones sooner.
- The candidates list makes one database query instead of one per candidate; three indexes added for the calendar and overdue list.
- The public Apply page now also limits applications per vacancy (60 an hour), because the address a request claims to come from can be faked.
- The public Apply and assessment pages now really send no referrer, as intended.

## 1.30.0 — 26 November 2026

Hiring, second round. Six additions for HR.

- **Public Apply link for each vacancy.** HR turns it on from the vacancy page and shares the link (copy, WhatsApp, LinkedIn). Anyone can apply without signing in: details, CV (PDF or Word, 5 MB) and consent. The application lands in the vacancy as "Applied" with source "Apply link", the CV is read and attached, and the recruiter is notified. A person already on record (same email) is matched, not duplicated. The salary budget is never shown. Protected against scripts and floods; "New link" stops an old link; the page closes by itself when the vacancy is not open.
- **Time limits per stage, with an overdue list.** Hiring → Overdue shows who has waited longer than the limit, by stage, with a Message button. HR sets the days for each stage (0 = no limit). The recruiter gets one reminder when a candidate goes over. The candidate page shows the waiting time.
- **Interactive interview calendar.** Hiring → Calendar, week and month views. Drag an interview to another day or time to move it (a reason is asked), click an empty time to book, drag a waiting candidate onto a slot, click an interview for details. Filters by interviewer and vacancy, interviewer load, overlapping interviews shown side by side. Interviewers see only their own interviews.
- **Dynamic message templates.** Hiring → Templates: seven standard templates plus your own. Click a field (candidate, role, interview date and time, panel, offer salary, joining date…) to drop it in, with a live preview. "Message" on a candidate fills everything in; anything not known yet is shown in [brackets] and cannot be sent blank. Sends through Microsoft 365 when connected; until then it opens in HR's own mail and is recorded.
- **More hiring reports**, all with Excel export: Source by stage, Waiting time and overdue, Days spent in each stage, Vacancy summary, Interviews by interviewer, Work by recruiter, Why candidates were closed, Applications week by week, Messages to candidates.
- **Merging duplicate candidates.** Hiring → Duplicates lists records with the same email, phone or name. Compare side by side, choose what to keep on each line, and merge: applications, interviews and messages move to the kept record; the other is hidden (not deleted) and the merge is in the audit log. "Not the same person" removes a pair from the list.

Fixes

- Interview times typed into a form are now always treated as India time, whatever clock the server runs on. On a server set to UTC they were stored 5½ hours late.
- Adding a candidate to a vacancy that is not open no longer leaves a half-added candidate behind.
- Hiring reports show sources with consistent capital letters.

## 1.29.0 — 25 Nov 2026
A new app menu (the grid button beside the section name).
- **It scrolls.** The menu was cut off on smaller screens, so Company and Settings could not be reached. It now fits the window and scrolls inside.
- **Coloured cards with an icon on every page.** Each module is a card in its own colour; each page has its own icon; numbers show what is waiting (approvals, notifications).
- **Drag to rearrange.** Drag a card by the handle at its top right to put the modules in your own order. On a phone or tablet, use the up and down arrows on each card. "Reset order" puts it back.
- **Pin pages.** Press the star beside any page to keep it in a row at the top. Up to twelve.
- **Find a page.** Type part of a name, for example "pay"; Enter opens the first match.
- Each person's order and pins are saved for them and follow them to any device. Esc or a click outside closes the menu.

## 1.28.0 — 25 Nov 2026
Notifications on the phone and in the browser (web push).
- **Every LoyalFlow notification can now reach the person's phone or computer even when LoyalFlow is closed**: new tasks, approvals needed and decided, "To pay" for Accounts, payments made, advance reminders, ticket and board updates, and everything else that already appears on the bell. Tapping it opens the right page.
- **Each person turns it on once per device.** A bar offers it the first time ("Get LoyalFlow notifications on this device?"), and Home → Notifications has an "On this device" card with Turn on, Turn off and Send a test, and lists the devices it is on for.
- **Where it works:** Chrome and Edge on Android, Windows and Mac; Firefox; Safari on Mac. On an iPhone or iPad (iOS 16.4 or later) LoyalFlow must first be added to the Home Screen from Safari and opened from that icon. It needs the hosted https address, so it does not work on a plain http address.
- **No outside service or cost.** Messages go through the browser makers' own push services, encrypted so that only the person's device can read them. The server keeps one key pair for this in `push.keys.json` beside the database; keep it with the data backup, otherwise people simply turn notifications on again.
- A device that has removed LoyalFlow or withdrawn permission is forgotten automatically. Up to ten devices per person.
- For the server: `BASE_URL` must be the public https address, so that a tapped notification opens the right page.

## 1.27.0 — 25 Nov 2026
Accounts: limits, advance reminders, vendor bills, petty cash, GST on bills, month close and a file for Zoho Books.
- **Spending limits per category (optional).** Accounts desk → Limits and reminders. One limit per category for a single claim. A claim above it still goes for approval, but it is marked "Above the limit" and the approver is told. No limits are set to begin with, so nothing is flagged until one is entered.
- **Reminders on old advances.** When an advance has been open for 15 days (changeable), the person and their manager are reminded each morning it falls due, then every 7 days. If the person spent more than the advance, Accounts is reminded to pay the difference.
- **Vendor bills.** Accounts enters a supplier's bill (vendor, GSTIN, bill number and date, amount, GST, which team it is charged to, and the bill itself). It is approved by amount like any expense, appears under "To pay", and is paid and recorded the same way. Vendor lines sit in the same ledger but never touch an employee's balance.
- **Petty cash.** Accounts adds cash to the box and records small payments from it, each with a receipt. One payment is capped (₹2,000 unless changed) and cannot exceed what is in the box. The desk shows the cash in the box and each movement.
- **GST details on bills.** Any claim, vendor bill or petty payment can carry the supplier's name, GSTIN, bill number and the GST amount. The GSTIN is checked for its form. New report: **GST on bills (input credit)**.
- **Month close.** Accounts closes a month once it has ended; after that no ledger line can be dated in it. Only an executive or administrator can reopen it. The desk shows the last six months with lines, net cash out and expense booked.
- **File for Zoho Books.** For each month Accounts downloads the expenses booked (claims, bills accepted against advances, vendor bills, petty cash) in the columns Zoho Books imports, and marks the month as posted so it is not imported twice. Direct posting through Zoho's API is not built yet; it needs the Zoho credentials.
- "Money paid out, month by month" now includes vendors paid and petty cash; the ledger report shows whether a line is an employee's, a vendor's or petty cash; budgets charge a vendor bill or petty payment to the team it was entered against.

## 1.26.0 — 25 Nov 2026
Expenses go on to Accounts: reimbursements, advances and advance settlements, with documents and a ledger.
- **New tab: Home → Expenses.** Three things a person can raise: **Claim an expense** (reimbursement), **Ask for an advance**, and **Settle an advance** with bills. Each goes to the same approver as before (team lead, head of department or COO by amount).
- **After approval it goes to Accounts.** The Accounts team is notified and the item appears on the new **Accounts desk** under "To pay". Accounts records the payment with date, how it was paid (bank transfer, UPI, cash, cheque) and the transaction number, and can attach the payment proof. The item is then marked **Paid** and the person is told.
- **Advances.** An approved advance is given by Accounts and stays open against the person. They submit bills against it; once approved, the bills reduce what they hold. Accounts records unspent money returned, or pays the difference when more was spent than advanced. The advance closes as **Settled** when the two sides match. A person may have at most three advances open.
- **Supporting documents.** Bills, receipts and payment proofs (PDF or photo, up to 5 MB) attach to each claim, by the person or by Accounts. A reimbursement cannot be paid without a bill. The files are kept outside the public uploads folder and open only for the person, their managers, the approver and Accounts.
- **Ledger.** Every amount approved, paid, advanced, accounted for or returned is one line, with how and the reference. Each person has a running balance: above zero they hold company money, below zero the company owes them. A recorded line cannot be edited.
- **Nothing goes through payroll.** Reimbursements and advances are paid directly by Accounts and never appear on a payslip.
- **Four reports for budgeting** (Reports → Finance, all export to Excel): Expense and advance ledger; Approved and waiting to be paid; Advances given, accounted for and outstanding; Money paid out month by month (reimbursements, advances, returns, net cash out, and expense booked).
- **Spend figures corrected for advances:** an advance is not counted as spend until its bills are accepted. Budgets, the company overview and the expense reports follow this.
- Claims approved before this version appear under "To pay" until Accounts marks them paid.

## 1.25.0 — 25 Nov 2026
Drag and drop on the boards, assigned work on the home page, and the COO's new email.
- **Drag and drop on the Support and Development boards.** Drag a ticket or a board item to another column to move it. A small box asks for an optional remark and then moves it. The remark is kept on the ticket's history or the item's comments.
- **Remark button on every tile.** Press it to write a remark without opening the ticket or item, or to choose a column to move to. On a phone, where dragging is not available, this is how a tile is moved.
- Rules stay as they were: a ticket cannot be dragged back to New; dragging to Resolved resolves it and starts the customer's rating link; dragging a resolved ticket back reopens it; a ticket nobody holds is assigned to the person who moves it; the Development board refuses moves its rules do not allow and says why.
- **Home page: "Assigned to you".** Every person's home page lists their pending tasks, today's daily-review lines, tickets and board items, with Start on each and what they are working on now.
- **The COO's sign-in email is now sridhar.ngowda@loyalstring.com.** An existing system is updated when it restarts; the password does not change.

## 1.24.0 — 25 Nov 2026
- **New report: "Time spent on each task"** (Reports → Show as a list → Daily review, the "Time by task" button on Team at work, or `/reports/time-by-task`). One line for every task, daily-review line, ticket or board item that someone timed: the person, the team, the task, how many times they worked on it, first started, last worked, hours worked, break hours and number of breaks during it, and its status now. Totals on top, a chart of hours by task, the usual period buttons, filters by team and person, and Export to Excel.
- Clicking a name opens "What each person did" for that person, with each session and break listed by time.
- Demo data now includes timed sessions and breaks for Development, Support and QA.

## 1.23.0 — 25 Nov 2026
Work in hand: pending work, a running timer, breaks, and a live view for leads.
- **Tasks is now "My work".** One list of everything waiting for a person: tasks given to them, today's daily-review lines, tickets assigned to them and development board items. Each shows who gave it, when it is due and the time already worked.
- **Start, and the timer runs.** Pressing Start on an item shows "Working since …" with a running clock. A person works on one item at a time: starting another stops the first.
- **Breaks.** "Take a break" (Lunch, Tea, Personal, Meeting, Other) pauses the work and times the break; "Back to work" resumes the same item. The page shows hours worked and break time for the day.
- **Team at work** (button on My work, or `/tasks/team`). Team leads see their people; the COO, CEO and administrators see everyone, with a team filter. For each person: working, on a break or not on a task; what they are on and since when; hours worked; breaks; first start; pending items and how many are overdue. Opening a person shows the day session by session and their pending list. It refreshes every minute, and earlier days can be opened.
- **Anyone can give or pass on a task.** "New task" can be for yourself or anyone in your own team (managers: anyone who reports to them). "Pass on" hands one of your tasks to a team-mate with a reason; they are notified, and so is the person who gave it to you.
- A timer left running is counted for at most 10 hours and a break for at most 3. Finishing or passing on a task stops its timer.
- The report "What each person did" gains hours timed on tasks and break hours, and lists each work session and break for one person.

## 1.22.0 — 25 Nov 2026
New sign-in page.
- **The sign-in page follows the new design:** a company bar with the Loyal String logo, "LoyalFlow" and "Workforce Management"; "Sign in to LoyalFlow" on the left; "The future of work flows together." with Vision 2030 and the flowing ribbons on the right; "Loyal String International" at the foot. The reset-password pages use the same frame.
- **Show password:** the eye in the password box shows or hides what was typed.
- **Remember me:** when ticked, the sign-in is kept on that device for 14 days as before. When not ticked, the browser forgets it when it is closed.
- **Need help signing in?** opens a short note on resetting a password and whom to ask.

## 1.21.0 — 25 Nov 2026
One report for what every person did, and the Loyal String logo throughout.
- **New report: "What each person did"** (Reports → Show as a list → Daily review, or `/reports/emp-activity`). One line per person for the period: days at work, days late, hours at work, daily-review lines planned and done, hours logged, tickets closed, deals won and their value, money collected, customer contacts, development items released and checklists completed.
- **Click a name to see everything that person did, entry by entry**, newest first: when they came in and left, each daily-review line or work-log entry, collections, tickets closed, deals won, customer calls, visits and demos, development items released, checklists completed, approvals decided and timed work.
- **Period buttons on every report:** Today, This week, This month, Last month, Last 3 months, Last 6 months, This financial year, Last 12 months. Any other dates can be typed in.
- **Export to Excel** downloads exactly what is on screen, for the whole company or for one person.
- Managers see only their own people. Employees who manage no one cannot open the report.
- **Logo:** the Loyal String mark replaces the shield-and-rings logo on the sign-in page, the top bar, the browser tab and the phone app icon. Estimates already carry it.

## 1.20.0 — 25 Nov 2026
Reports seen from above, in 3D.
- **Reports opens on a view of the company from above** for executives, administrators and anyone who leads a team. Each team is a group of blocks on the floor with a pulsing marker over it. The marker is green, amber or red for the team's outlook this month, and the number on it is how many items need attention. Each block is one of the last four weeks against target.
- **Click a marker and a panel opens at the side** with the team's figures against target, a three-dimensional bar chart, what needs attention, and the team's reports. Every bar carries its figure. Esc or the cross closes the panel.
- Before anything is clicked, the side shows "Where to look first": teams in order, worst first.
- **"Show as a list"** opens the plain list of all reports as before; "View from above" comes back. Reports opened from a module's own menu stay a list. Managers see only the teams they lead. Everyone else keeps the list.
- Works on a phone (the panel opens under the floor) and from the keyboard.

## 1.19.3 — 25 Nov 2026
- **Estimates carry the new monochrome Loyal String logo** in place of the red and blue one. The LoyalFlow logo elsewhere is unchanged.

## 1.19.2 — 25 Nov 2026
- **Daily review: a confirmed amount now shows at once.** Typing a figure in "Confirmed by lead" saved it only after leaving the box, and the totals at the top did not change until the page was reloaded, so it looked as if nothing had been saved. Each line now has a **Save** button (Enter also saves), and the totals, the person's line and the status refresh straight after. The same applies to a person's own update.
- The sideways scroll bar under each person's lines is gone.

## 1.19.1 — 25 Nov 2026
- **Fix for the build on the server.** `npm run build` stopped with three type errors in `src/routes/brief.ts` and `src/routes/today.ts` (the overview page's reply type was not imported). The build now completes. Nothing changes on screen.

## 1.19.0 — 24 Nov 2026
Estimates in the company's own format, and an hour-by-hour work log for Accounts.
- **Estimates now print like the company's existing estimates.** Loyal String logo, "Loyal String International Pvt. Ltd.", the Bhosari address, email, website, phone and GSTIN at the top; Estimate number, date and valid-until; Place of supply and Sales person; Bill To; items with HSN/SAC, quantity, rate, amount, taxable amount and the tax columns; Sub total, Total and Total in words; Notes, Company bank details, Terms and conditions and Authorized signature. The customer's link shows the same page.
- **Place of supply decides the tax.** Choose the customer's state on the estimate: Maharashtra gives CGST + SGST, any other state gives IGST.
- **Company details are filled in by default** and can be changed under Sales → Estimates → Settings (website, note, bank details, and whether to show the logo).
- **Hour-by-hour work log** as a new daily-review style, switched on for Accounts. The person logs what they did against the time they did it (from, to, what). Entries cannot overlap, run past four hours or be in the future. Nobody accepts or closes their own log: for Accounts, an executive or administrator does it.
- The home page shows "Your work log today" for people on this style, and after midday the company overview flags anyone who has logged nothing.
- Any team can be moved to this style under Daily review → Meeting style for each team.

## 1.18.0 — 24 Nov 2026
Readiness check before hosting, and a fuller demo.
- **Every screen checked as every kind of user.** A new check (`node tests/crawl.ts demo` or `real`) signs in as 11 kinds of people and opens every link the screens offer: about 6,000 page loads on demo data and 5,400 on an empty real system. It found no crashes. It did find links that led to "not allowed" pages; those are fixed:
  - A KPI's "look at one department" list now shows only the departments you may open, and the "Company page" button appears only if you may open it.
  - On a person's profile, the open tickets and open deals figures link only if you have Support or Sales; HR can open the detail behind a person's KPI tiles.
  - People who are not on any interview panel now get an explanation on Hiring instead of an error.
  - HR and Accounts are told where statutory rates are set instead of being sent to a page they cannot open; HR can open their own draft payslip.
- **Type check is clean** and the four browser tests left behind by the redesign are updated. All 174 tests and 18 browser tests pass.
- **Demo data for the newer screens** (demo mode only, never on a real system): six sample products and an estimate sent to a customer; eight working days of daily review for Development, Support and Sales; six months of history so month-by-month graphs have a shape; monthly targets set so the overview shows a mix of outlooks; attendance filled up to today each time the demo starts.

## 1.17.1 — 16 Nov 2026
Graphs at the top of the overview.
- **One graph card per team, first thing on the page**, in the chart-wall format: team and title, "Open report", a headline figure with its outlook, the chart and a legend.
  Sales: won and collected by month. Support: tickets opened and closed. Development and other daily-review teams: tasks done against planned for the last seven working days. Production: orders dispatched and how many on time. People: at work each day this week. Hiring: candidates at each step. Accounts: spend by month.
- Teams with nothing to draw yet are named in one line under the graphs instead of showing an empty card.
- What needs attention and the one-line-per-team table follow below. The separate "Money this month" card is gone because the Sales graph shows it.

## 1.17.0 — 16 Nov 2026
Company overview for the people who run the company, with monthly targets.
- **Company overview is now the home page for executives and administrators.** It opens on what needs attention (worst first) and one line per team: this month so far, progress against target, the last 8 weeks, today's daily review and a status. Their own day (check-in, tasks) moves to the "My day" tab.
- **Three views that change by themselves**, one minute each by default: Today, This week (against last week, day by day) and This month (target, achieved so far, projected month-end figure and outlook such as "Will meet" or "Short by ₹3.8 L"). Pause, jump to a view, or go full screen for a wall display. Figures refresh after each round.
- **Team managers get the same page for their own teams** under Home → Team overview.
- **Settings → Targets.** One monthly target per measure. The team's head or team lead sets it; a target not set for a month carries on from the month before. Administrators and executives can let more people set targets, for one team or all, and choose how long each view stays.
- **Settings → Administrators.** An executive or administrator can make any person an administrator, who can then manage everything (settings, roles, targets, every team) without involving the executives.
- Measures: Sales won, Collections (from the Sales daily review), Tickets closed in promised time, Orders dispatched on time, Roles filled, Attendance, Spend against budget, and "Daily tasks done as planned" for every other team that holds a daily review.
- **Fix:** unfinished daily-review lines were being carried to Sunday when a Saturday was closed. They now go to the next working day as intended.

## 1.16.0 — 12 Nov 2026
Daily review (DSR) for every team.
- **Home → Daily review**: one sheet per team per day. The team lead plans it in the morning, each person updates their own lines during the day, and the lead confirms each line and closes the day in the evening.
- **Each team runs it its own way** (Daily review → Meeting style for each team; administrators and executives):
  - *Tasks for the day* (Development and most teams): tasks with planned hours, free text or picked from the board; marked done, partly done with a percentage, not done or blocked, with a remark.
  - *Collections expected today* (Sales): customer and amount expected in the morning; amount received in the evening; the sheet shows expected, collected and still to come.
  - *Tickets and follow-ups* (Support): yesterday's new tickets, everything pending oldest first, and implementations under way, with follow-up tasks per person that can point at a ticket.
- **Closing the day** keeps it as the record. A line nobody reviewed takes the person's own update, or counts as not done. Unfinished lines move to the next working day (for collections, only the balance) unless set to Drop, and show how many times they have been brought forward. A lead can reopen a day.
- "Confirm from own updates" accepts everyone's own update in one click; the lead then changes only the ones that differ.
- People see "Your day plan" on their home page and get a notification when the lead adds a line or closes the day.
- Two new reports under Company → Reports: Daily review by day, and by person.

## 1.15.2 — 12 Nov 2026
New logo.
- **Shield, linked rings and RFID waves** (option S6) replaces the black-and-gold rings: the shield for security, the rings for people working together, the waves for RFID. Navy and blue with one gold ring.
- The name is now set as **LoyalFlow** in the same typeface as the rest of the app, with "Flow" in blue; larger in the top bar.
- The sign-in page side panel and the app icon moved from black to navy to match.

## 1.15.1 — 12 Nov 2026
Reports are easier to read at a glance.
- **Headline tiles** at the top of every report show the totals (for example Won, Won value, Win rate) in large figures.
- **Month reports draw as columns**, left to right, with the value above each month; other reports keep bars and now show each line's share of the total.
- **In the table**, percentages carry a small meter and the main count or amount column is lightly shaded by size, so the biggest lines stand out.
- Hovering a bar or column highlights it and shows the exact figure. Excel export is unchanged.

## 1.15.0 — 12 Nov 2026
Reports for every module.
- **A Reports tab in every module** (Sales, Support, Development, Production, People, Company) and one page, Company → Reports, that lists every report a person may run.
- **38 reports**, all with a date range (and quick choices: this month, last month, last 3 months, this financial year, last 12 months), most with department and person filters, a chart, a totals line, Print and **Export to Excel**.
  - Sales: won and lost by month; by person; why deals were lost; stage by stage; estimates sent and accepted; by product; by source.
  - Support: by customer; by type and priority; by person; repeat problems; customer ratings; implementation timelines.
  - Development: release history; work by project; bugs.
  - Production: on-time dispatch by month; time in each stage; late orders.
  - Finance: expenses by category and by person; purchases by supplier; budget against spend.
  - Attendance and leave: attendance summary; late arrivals; leave taken and balance; miss-punch requests.
  - Hiring: time to hire; candidates by source; where candidates drop off; offers.
  - Appraisals: ratings by department; increments; probation reviews due.
  - SOPs: checklist compliance; checklists by person. Approvals: how long approvals wait. Administration: who changed what (Settings → Change history).
- **Who sees what:** a report shows only if the person's role includes that module. Team leads see their own team; a sales person sees their own deals; people with company-wide access, and the managers of a module, see everyone.
- Code: `src/modules/reports/engine.ts` (one definition per report), `src/routes/reports.ts`, `src/ui/pages/reports.ts`.

## 1.14.0 — 12 Nov 2026
New look across the whole app (the "Final set" chosen on 12 Nov 2026).
- **Top bar instead of the side menu.** Logo, search, notifications and your account on the first row; the all-modules button, the module name and that module's tabs on the second. Modules: Home, Sales, Support, Development, Production, People, Company, Settings. What a person sees still follows their role.
- **One style on every page:** light grey page, white cards with a thin border, 13px text, blue for links, primary buttons and the active tab, colour otherwise only for status. The logo keeps its black and gold.
- **Every page opens with a header card:** a square icon for the module, the title, a line of key facts, and the actions on the right.
- **Home:** the header is the greeting with what is waiting for you and the Check in button; approvals come first; a "Your apps" card opens each module.
- **Deal page:** stages are an arrow bar (done, now, next) you can click; details on the left; activity and the customer on the right. The development issue page uses the same stage bar.
- Tables, boards, forms, tabs, status labels, drawers and the phone layout restyled to match. Estimates, Products and Customers are now tabs of Sales; Lists and Roles are tabs of Settings.
- No change to data, permissions or behaviour. `public/theme.css` is the single place the look lives; the old black-and-gold theme is replaced.

## 1.13.0 — 11 Nov 2026
Sales: product catalogue and estimates.
- **Products** (Pipeline → Products): name, picture, description, unit, price before GST, GST rate, HSN/SAC. Sales managers add and change them; a product can be retired without touching old estimates.
- **Estimates** on a deal: lines picked from the product list (or typed by hand) with quantity, unit, rate, discount % and GST % on each line; live totals; CGST + SGST for the same state or IGST for another state.
- Draft → finalise (fixes the figures, sets the deal value and discount, and sends a discount above the limit for approval) → send (a link the customer opens without signing in) → accepted or declined, by the customer on the link or recorded by the sales person. A change after finalising is a new version; the old one is kept.
- The customer page and the staff page both print cleanly; "Print or save as PDF" uses the browser.
- Company name, address, GSTIN, validity days, terms and bank details for estimates are set on the Products page. Units and GST rates are lists under Settings → Lists and options → Sales.
- The Proposal stage now needs a finalised estimate (or the quick figure, kept for deals with no product list).
- Estimates list (Pipeline → Estimates) with search, status filter and paging.
- Database: migration `0013_estimates` (tables `products`, `estimates`, `estimate_items`; `customers.address`, `customers.gstin`). Zoho Books ids are stored on products and estimates, ready for the Zoho link; nothing is sent to Zoho yet.

## 1.12.0 — 11 Nov 2026
Roles and permissions.
- New screen **Settings → Roles and permissions** (`/roles`). A role sets, module by module, how much a person can do (No access, By link, View, Work, Manage) and whose records they can open (own, team, everyone).
- Everyone starts on the automatic role for their department and level, which gives exactly the access they had before (checked for every person and every action by an automated test). Automatic roles can be edited and put back.
- Your own roles: create (from scratch or as a copy), give to particular people, delete. "Who has which role" lists everyone with search and paging; "What can they do?" shows one person's access in plain words.
- The menu and the server-side page check now follow the role. HR's restriction is now simply the HR role.
- Hiring, attendance rules, appraisal cycles, payroll and the Lists screen now follow the role instead of the department code.
- Administrators can always do everything, so the company cannot be locked out. The named Sales Head and Production HOD keep their rights.
- Every change to a role, and every change of a person's role, is in the audit trail.
- Database: migration `0012_roles` (table `roles`, column `employees.role_id`). Applied automatically on start.

## 1.11.0 — 11 Nov 2026
Lists and options: the choices in every module are now settings.
- New screen **Settings → Lists and options** (`/lists`), one tab per module. Every change is recorded and each list has a Reset.
- Organisation: add and rename departments (head, shift, dashboard group) and sites.
- Sales: lead sources, lost reasons, stage names and win chance, currencies, call outcomes.
- Support: priority names, ticket type names, ticket channels.
- Development: issue type names, board column names, project kind names.
- Production: stage names in English and Hindi.
- Finance: expense categories.
- Attendance and leave: leave types with days per year (new types can be added), miss-punch reasons.
- Hiring: candidate sources, stage names, interview kinds, scorecard areas, work modes, onboarding checklist (gate steps cannot be switched off), limits for bulk CVs and English test batches and link life.
- Appraisals: rating names, probation length.
- HR can change the Attendance and leave, Hiring and Appraisals tabs; executives and admins change all.
- Leave quota moved from Settings → SOPs to the leave types list (existing numbers carried over).
- Fixed: the Statutory & payroll tab in Settings did not open.
- `GET /api/v1/today`: `leave` is now a list of `{code, label, quota, used}`.
- Scale check script `tests/scale.ts` (1,000 employees, a year of attendance).

## 1.10.0 — 11 Nov 2026

**Attendance: punching machine, two-step miss-punch and leave, the late rule, and a quieter look.**
- **Late rule, set by HR.** Arriving within 15 minutes of shift start is on time. Later than that is a late arrival; three are tolerated in a calendar month; from the fourth, each late arrival makes that day a half day. All three numbers are settings under Attendance → Rules, with a history of changes. Each person sees "Late arrivals this month: 2 of 3 allowed".
- **Miss-punch requests in two steps.** The reporting manager (team lead) validates, then HR approves; both must write a comment. Attendance changes only after HR approves. No cap on requests; the window (7 days) and the flag level (3 in a month) are settings.
- **Miss-punch report** (Attendance → Miss-punch report): by person, team and period — requests, approved, declined, usual reason, who validated, who approved, their comments; people flagged; approvers who never decline. Download for Excel. HR and executives see everyone; a manager sees their team.
- **Leave in two steps.** Reporting manager first, HR final. The balance and the attendance sheet change only after HR approves. A decline needs a reason.
- **Punching machine.** ZKTeco machines can push punches to LoyalFlow over the internet (their push / ADMS protocol): HR approves each machine by serial number and gives each person their machine user ID. First punch of the day is IN, last is OUT. Raw punches are kept. A punch file exported from the machine can be uploaded instead. Punches from IDs with no person wait and are attached when the ID is linked.
- **Quieter look.** One typeface, black, white and one gold, colour only for status, thin lines instead of shadows and filled blocks, smaller corners, lighter weights.
- Migration `0011_attendance_machine`. 130 automated tests.
- Not verified: a real ZKTeco machine (none available to test with; written to the published protocol). The machine can reach the app only once it is hosted or on the same network.
- Not built: sending leave to the next manager when the first does not act.

## 1.9.0 — 11 Nov 2026

**LoyalHire: faster sourcing and screening.**
- **CV upload and summary.** Upload a PDF or Word (.docx) CV on a candidate. The system reads it and fills the summary, skills, education and most recent job; HR can edit the summary. Empty fields on the candidate (phone, company, experience, location) are filled; anything HR typed is kept.
- **Reading by Google Gemini (optional).** Paste an API key under Hiring → Settings. PDFs are sent as the file, so scans can be read. The key is stored encrypted and never shown again. Without a key, CVs are read by simple rules inside the app (Word files and plain PDFs; not scans). If Gemini fails, the rules take over and say so.
- **Bulk upload.** From a vacancy, "Upload CVs" takes up to 20 files, shows what was read in an editable table with duplicate warnings, and creates only the rows HR ticks.
- **Assessment link shared by hand.** "Get link" on an invitation shows the candidate's link to copy and send yourself. Each time it is shown is recorded. Invitations no longer need email to be set up.
- **Screening questions with points.** A default set of nine questions; each is scored on the application with a note. Total and missed must-haves show on the application and in the vacancy pipeline. Questions are edited under Hiring → Questions, for the company or for one vacancy; editing makes a new version and old scores keep theirs. A score never rejects anybody.
- **Interview plan.** Each vacancy has an ordered plan (default: HR, team manager, COO, CEO) that can be changed freely. The application shows where the candidate is, and "Schedule" on the next round fills in its name and interviewer. Nothing is enforced.
- Migration `0010_loyalhire_sourcing`. 121 automated tests and 36 browser checks.
- Not verified: a real call to Gemini (no API key yet; the request follows Google's published format).

## 1.8.1 — 11 Nov 2026

**Fix: forms in Hiring, Assessments and Appraisals did not send what was typed.**
- Cause: these forms were sent by a click anywhere inside them, with no fields, instead of by their Save button. "Add candidate" answered "The candidate needs a name" whatever was typed. The fault dates from v1.3 and affected all 22 forms in those three areas (new vacancy, add candidate, schedule interview, scorecard, offer, hold, decision, review, appraisal steps).
- Fixed in one place (`public/app.js`): such forms are now sent on submit with their fields. Cancel buttons in those dialogs now close the dialog. Ticked lists (interview panel, batch applicants) are sent as lists.
- Why the tests missed it: they posted data straight to the server and never used the form. Added `tests/browser/hire-walkthrough.cjs`, which fills in and submits the hiring and assessment forms in a real browser (29 checks).

## 1.8.0 — 11 Nov 2026

**LoyalHire, step 2 of 3: the Workplace English assessment.**
- **Two tests, A2 and B1,** written for LoyalFlow: a reading passage with 5 questions, 10 language-at-work questions and one short piece of writing. 25 minutes. In-house content, not a formal CEFR certificate.
- **Invitations:** one candidate from their application, or a batch of up to 20 active applicants from one open vacancy with one level and one expiry (1 to 14 days). Reissuing cancels the earlier link.
- **Candidate page** (no sign-in, private link): instructions first; the timer starts only on Begin; answers save as they go and resume on the same link; one submission; when time runs out, what was saved is submitted. The candidate is never shown a score. Works on a phone.
- **Scoring:** multiple-choice items are scored by the system. The writing is scored by HR on five parts (0 to 4 each) with an outcome for the role. The result is advisory: it never moves, ranks or closes an application.
- **Assessments queue** (Hiring → Assessments): filter by vacancy, status and name; email status; scores; what is waiting for review; pilot summary by level.
- **Email through Microsoft 365 (Graph).** States are kept apart: accepted (not proof of delivery), failed, and uncertain (never retried automatically). Reminders 48 hours after an accepted invitation and 24 hours before expiry, only while the candidate has not started. Every message is logged on the application.
- **Link safety:** only a hash and an encrypted copy of the link are stored; neither appears on any HR page.
- **Without Microsoft 365 settings** invitations are switched off, except in demo mode, where nothing is emailed and HR gets an "Open candidate link" button for testing.
- New settings: `GRAPH_TENANT_ID`, `GRAPH_CLIENT_ID`, `GRAPH_CLIENT_SECRET`, `GRAPH_SENDER`, and optional `ASSESSMENT_LINK_SECRET`.
- Migration `0009_loyalhire_assessment` adds two tables. 109 automated tests.
- Not verified: a real send through a Microsoft 365 tenant (no credentials yet).

## 1.7.0 — 11 Nov 2026

**LoyalHire, step 1 of 3: the workflow core, to the Developer Specification v1.0.**
- **Approval moved outside the app.** A vacancy is a draft until HR opens it with an approval reference ("Approved by COO, email of 3 Nov"). Offers are drafted and issued by HR by hand. Nothing goes to the Approvals inbox any more; approval tasks raised earlier are withdrawn and vacancies or offers that were waiting return to draft.
- **Stages:** Applied, Screening, Assessment, Interview, Decision, Offer, Onboarding, Hired. Offer, Onboarding and Hired are never reached by moving a card.
- **Hiring decision** is its own record (Hire, Hold or Reject, with reasons, who and when, and the scorecards it rests on). Hire moves the application to Offer and needs at least one submitted scorecard.
- **Hold** keeps the application open with a reason and a follow-up date; the Hiring page lists holds and flags overdue ones. Closing outcomes are Rejected, Withdrawn and No show; HR can reopen with a reason.
- **Vacancies** can be paused and resumed; closing asks whether to keep or close the applications still in play. Work mode and target date added.
- **Offers:** Draft, Issued, Accepted, Declined, Expired, Cancelled. An issued offer past its validity date expires.
- **Onboarding checklist** starts when an offer is accepted. A person becomes Hired only when onboarding is completed, which needs the employee record, "Training completed" and "Training assessment started".
- **HR access:** HR accounts reach Today, Company KPIs, People, Attendance, Appraisals, Hiring, Payroll, Approvals, Tasks and SOPs only. Service desk, Development, Pipeline, Production, Procurement, Budgets and Analytics are closed to them in the menu and on the server; search returns people only.
- Database migration `0008_loyalhire_workflow` runs by itself on start and only adds tables and columns.
- Not yet built (steps 2 and 3): the Workplace English assessment, message log, question bank, calendar screen and reports.

## 1.6.0 — 11 Nov 2026

**New logo and colours.**
- Logo: the Loyal Flow rings (two woven rings, one gold) with the wordmark in Playfair Display; "Vision 2030" line on the sign-in page. Replaces the blue "LF" square everywhere, including the browser tab and app icons.
- Theme: black sidebar, warm off-white pages, gold as the action colour (primary buttons, focus, active navigation). Red, amber and green remain reserved for status.
- Colour: navigation icons and card headings carry the module colours; the Today and Company hero panels are black with a gold glow.
- Fonts (Playfair Display, Sora, Plus Jakarta Sans) load from Google Fonts; without internet the app falls back to system fonts.
- All in one new file, `public/theme.css`, loaded after the existing styles. No data or behaviour changes.

## 1.5.2 — 2026-11-10
- **Fixed: `npm run seed:demo` and `npm run demo` did nothing on Windows.** Both scripts began with `LOYALFLOW_DEMO=1 node ...`, which is Unix shell syntax; on Windows `cmd` it fails with "not recognized as an internal or external command", so the command errored and no demo data was ever loaded. The demo flag is now `--demo`, which behaves the same on every platform, and `LOYALFLOW_DEMO=1` still works where the shell supports it.
- `npm run seed` now says plainly when it has loaded no demo data, and how to ask for it, instead of finishing silently.

## 1.5.1 — 2026-11-10
- Hiring now gets real volume from `seed:bulk`: 10 requisitions across the company at every stage (5 open, 2 awaiting the COO, 1 draft, 1 declined, 1 closed after a hire), with candidates spread across the open roles instead of all queueing for one job.
- 14 offers covering every state of the flow — drafted, with the COO, approved but not issued, out with the candidate, accepted and declined — so each button on the page has something to act on.
- The COO and the HR lead are put on upcoming interview panels, so whoever is testing sees interviews and scorecards of their own rather than an empty panel.
- Fixed: a notification's email callback wrote to the database after the process had closed it, crashing the CLI. It also had no error handler, so a failing mail server became an unhandled rejection. Both are now contained — the in-app notification is saved either way.

## 1.5.0 — 2026-11-10 (bulk test data)
- `npm run seed:bulk` fills every module with 50 or more realistic records: 70 jeweller customers, 106 deals, 262 tickets, 76 development issues, 74 work orders, 56 procurement items, 210 approvals (54 leave, 54 expense, 52 purchase, 50 discount), 60 tasks, 250 time logs, 83 SOP runs, 72 candidates, 60 applications, 51 interviews and 91 scorecards.
- Everything is backdated across about six months, so SLA clocks, ageing, trends and the red-streak callout all have real history. Roughly a quarter of the rows are deliberately awkward — breached, reopened, blocked, late, declined, withdrawn — because that is where the bugs are.
- 13 weeks of KPI history are rebuilt from the generated data, so every sparkline and trend line means something. Date-range KPIs are computed correctly per week; point-in-time ones repeat today's figure and say so.
- SOP runs are worked at about 78% compliance with a tail of late and missed steps, so the escalation chain is testable.
- The test suite keeps its own small deterministic dataset and is untouched by any of this.
- `docs/TESTING.md` gains a test path written for one person without a QA team.

## 1.4.0 — 2026-11-10 (Today and Company rebuilt: depth, motion and page morphing)
- A new motion and depth layer (`public/motion.css`), loaded after `app.css` and entirely additive — remove the one `<link>` and the app returns to 1.3 exactly.
- **Today** rebuilt: an aurora hero with a live clock, the check-in as a tactile press with a drawn checkmark and a particle burst, quick actions as floating cards with a hover sheen, staggered card and row entry, leave balances as small meters, and a proper empty state for a clear day.
- **Company** rebuilt: a "where we stand" hero that states the position in one line with a green/amber/red bar, bands as labelled sections rather than plain cards, and every tile carrying a coloured status edge.
- **Tile to detail is now a morph, not a page load.** Each KPI tile and the big number on its detail page share a `view-transition-name`, so the browser interpolates one into the other across a real navigation. No framework, no JavaScript — the same technique Framer Motion's `layoutId` provides, done natively and across documents.
- Sparklines and progress rings draw themselves in; numbers count up to their value; buttons show a spinner in place rather than shifting the layout.
- `prefers-reduced-motion` disables all of it, including the view transitions.
- Fixed: offer and appraisal approvals were created with the `discount` task type, so the approvals list rendered a ₹4,70,000 offer as "470000%".
- Fixed: a side panel closed while its contents were still loading could reopen when the slow response arrived.
- Fixed: sections below the fold were revealed only by scrolling, so they were blank when printing or capturing the page. They now reveal on print, and unconditionally after a moment, whatever the observer does.

## 1.3.0 — 2026-11-03 (Phase 4: payroll, attendance, appraisals, LoyalHire)
- **Payroll** replaces PagarGuru. Salary structures are effective-dated, so an old payslip never changes when a salary does; a CTC can be split into basic / HRA / conveyance / special with one click. Monthly run: build a draft, read every payslip, approve, mark paid. A draft can be rebuilt as often as you like; an approved run can be pulled back; a **paid run is locked for good** — corrections go in the next month.
- Statutory: PF (12% / 12% with the ₹15,000 ceiling, EPS 8.33%, admin and EDLI 0.5% each), ESI (0.75% / 3.25% below the ₹21,000 gross ceiling), Maharashtra professional tax including the February top-up and the separate slabs for women, and TDS under both the new and the old regime with section 87A, HRA exemption and 80C / 80D / 80CCD(1B). **Every rate and slab is editable in Settings → Statutory, and every payslip carries a warning until your CA has ticked "we have checked these rates".**
- Payslips: printable, amount in words, year-to-date column. Employees see only their own, and only once the run is approved. HR and Accounts see everyone. Per-run PF, ESI, PT and TDS challan totals, a NEFT bank file and an Excel export.
- Employees can file a tax declaration (regime, 80C, 80D, 80CCD(1B), home-loan interest, rent) and the next run uses it.
- **Attendance** is now complete: late marks against the shift, half days for a very late start or a very short day, a month sheet per person and a team summary, and the holiday calendar is editable per year. During roll-out a day with no record counts as present by default (Settings → Payroll) so nobody loses pay to a missing punch.
- **Attendance corrections**: an employee asks for a missed day within 45 days, it routes to the reporting manager as an approval, and the attendance row is written only when it is approved.
- **Appraisals**: yearly cycles created as a draft, opened to everyone at once. Self review → manager review → HOD moderation (final rating and recommended increment) → COO approval. KPIs from the KPI engine are captured when the cycle opens and sit next to the review as evidence — nobody is rated by a formula. HR applies an approved increment as a new effective-dated salary; nothing changes pay by itself.
- **Probation reviews** appear three weeks before six months from the join date. The reporting manager confirms, extends or exits; confirming makes the person permanent.
- **LoyalHire**: requisitions (with a justification that goes to the COO for headcount approval), candidates kept separate from applications with duplicate detection on email, phone and name, stage history with the workflow version each application started on, interviews with panel clash warnings, and offers.
- Hiring privacy: candidate records and CVs are open to HR and to the people actually working on that hire — the hiring manager, the recruiter, the owner and anyone on a panel. Everybody else gets a plain refusal.
- Scorecards: each interviewer writes their own with evidence, and **nobody sees anyone else's until the whole panel has submitted** (HR can open them early for calibration). A low score never rejects anybody: closing an application takes a named person and a written reason.
- Offers are drafted, approved by the COO, and then **issued by hand by a named person** — approval alone sends nothing. An accepted offer can be turned into an employee record on probation with an onboarding task.
- Fixed: a side panel closed while its contents were still loading could pop back open when the slow response arrived.
- Tests: 94 unit/integration + 18 e2e passing.

## 1.2.0 — 2026-11-03 (Development project management, focused navigation, visual refresh)
- Navigation is scoped: team members and team leads see their own module plus the shared pages (Today, Analytics, SOPs, Approvals, Tasks, People); HODs and executives see everything. Developers' service desk shows only tickets escalated to development (add `?all=1` to see all).
- Development: Projects (kind, owner, customer, start/target date, health on track / at risk / late, progress by issues and points, risks), Sprints (one week Mon–Fri, planning view backlog → current → next, start with commitment, close with carry-over, burndown, Friday demo list), Releases (version, QA sign-off by QA, approval by the Development HOD, ship = issues released + tickets back to support + generated release notes), issue detail (type, points, estimate, component, acceptance criteria, due date, customer, blocked with reason, comments with notifications, sub-tasks, QA test cases where a fail sends the issue back and notifies the developer, timer and hours, linked tickets).
- Development metrics page: velocity (8-week chart), cycle and lead time, carry-over, open bugs and age, escaped defects, QA first-pass rate, estimate accuracy, blocked count, per-developer table (managers) and per-type breakdown.
- Today for developers: "My sprint work" with one-click Start / To review / To QA; "New issue" quick action.
- Visual refresh: system typography (SF on Apple devices, Segoe on Windows), translucent sidebar and top bar, rounder cards without borders, segmented tabs, softer inputs and buttons, calmer kanban columns, refined drawers, modals and toasts. Google Fonts request removed.
- Demo data: three projects, last/current/next sprint, two releases (one shipped), comments, sub-tasks, QA tests and logged hours.
- Tests: 46 unit/integration + 10 e2e passing.

## 1.1.0 — 2026-11-03 (Phase 2)
- Import data: templates and upload for customers, leads/deals, open tickets and work orders (.xlsx or .csv), loose header matching, dd/mm/yyyy and Excel dates, validation preview, commit, history. Managers only.
- Procurement: items (planned → ordered → received) linked to work orders or deals, demand forecast for 90 days from qualified pipeline (weighted by win chance) and queued orders, material check on work orders (ready/short with note), "Buy" from the work-order panel.
- Man-hours: timers and manual hour logs on work orders (and tasks), Man-hours page by person and by item, Excel export.
- Sales travel: report per salesperson (visits, km, estimated cost at a configurable ₹/km, claims, deals won, open pipeline, cost per ₹1 L won), map links on visits, Excel; expense claims can reference a deal and km.
- Budgets: annual budget per department (admin sets), spent = approved expenses + purchases, waiting approvals shown, remaining budget shown to approvers and on the claim form.
- Settings: travel rate per km; Import data shortcut.
- Navigation: Procurement (production, accounts, executives), Budgets (managers), Travel from the Pipeline, Man-hours from Analytics links.
- Tests: 6 more (readers, import preview/commit, procurement and forecast, budgets and timers, travel report, HTTP flow). 40 unit/integration + 8 e2e passing.

## 1.0.0 — 2026-11-03
First complete release, built from the discovery of 1 Nov and the questionnaire answers of 2 Nov 2026.

- Platform: Node 22 + TypeScript (no build step), SQLite with migrations and nightly backups, server-rendered UI with progressive enhancement, PWA, JSON API.
- Modules: Today, Company page (16 tiles, exports), Analytics and KPI detail (32 KPIs, targets, proposals, manual entry), Service desk (SLA clocks, escalation, ratings), Development board, Pipeline (exit rules, quotes, discount routing, GPS visits, won hand-offs), Production (stages, dispatch evidence, Hindi), SOPs (checklists, evidence, escalation, compliance, editor), Approvals and tasks (leave, expenses, purchases, timers), People (directory, tree, profiles, HR admin, payroll exports), Settings (roles, SLA, shifts, holidays, thresholds, jobs, backups), notifications and email.
- Master data: 44 employees (LS001–LS044), 10 departments, 2 sites, 5 starter SOPs; optional demo data set.
- Tests: 16 unit, 18 integration (service flows and real HTTP), 8 Playwright end-to-end scenarios on desktop and phone; GitHub Actions CI with a Docker build.
- Deployment: Dockerfile, Docker Compose with Caddy (automatic HTTPS), `.env.example`, DigitalOcean guide, runbook, security notes.
