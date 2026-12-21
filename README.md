# SRM Voice Log

Log daily supplier-relationship (SRM) work **by voice**, in Egyptian Arabic, from your phone or laptop.
Built for back-filling a year of notebook entries quickly, then for day-to-day logging.

**Stack:** Next.js 16 (App Router) · TypeScript · Tailwind CSS 4 · Motion (animations) · lucide icons · Firebase (Google sign-in, Firestore, Storage) · exceljs · Vitest.

**Bilingual:** full Arabic (RTL, default) and English (LTR) UI, switched from the «EN | ع» toggle and remembered per device. The five field labels (Case, Task By, Start Date, End Date, Comments) stay in English in both languages to match the `SRM_Issues_Log.xlsx` headers. Arabic text addresses the user in the feminine form («قولي»، «اضغطي»); this can be switched to masculine in **Settings**.

**Design:** blue-and-white light theme plus a dark mode (or Auto), with the DMC Contracting · Curve Landscape logo. Readex Pro for Arabic and Latin text, with Fraunces for English headings. Every screen is mobile-first: a bottom bar with a center mic on phones, a sidebar on desktop.

---

## Features

| Area | What you get |
|---|---|
| **Vendors** | Add, edit and delete vendors. **Vendor number, name and Material are required**; contact and notes are optional. **Import a whole supplier list from Excel** (Vendor Number · Vendor Name · Material Type). Search by name, number or material, filter by material; it ignores spelling variants (أ/ا، ة/ه، ى/ي) and accepts Arabic-Indic digits. Deleting a vendor deletes all of its cases. The vendor page lists all of that vendor's cases. |
| **Voice logging** | Open a vendor, press the big mic and dictate. **Guided mode** asks one field at a time. **Free mode** takes the whole case in one sentence. Hands-free: «حفظ» saves and starts the next case right away. |
| **Parsing** | Spoken dates (`15 مارس`, `15/3`, `خمستاشر تلاتة`, `النهارده`, `امبارح`, `اول امبارح`, `آخر فبراير`, English months, Arabic-Indic digits) and amounts (`801 ألف` → 801,000, `مليون وربع` → 1,250,000). A session-level **default year** applies to back-filled dates spoken without a year. |
| **Review** | Each saved case shows as an editable card. Tap a field to fix it by keyboard, or tap its mic to re-dictate just that field. The original audio is kept so you can replay it. |
| **Reports** | One table of all cases with search, sorting and filters (vendor, date range, status, keyword). Summary tiles, cases per month and per vendor, and average resolution time. |
| **Accounts** | Sign in with just a **name and a password**. Everyone works on the **same shared data**; there are no roles or approvals. |
| **Dues** | Upload the ERP sheet «DM AP Order To Pay» and download the **Supplier Invoices Analysis** and **Status Report**; a second tab builds the **Payment Scenarios** (Worst / Medium / Best) from any of the team's files; a third turns the ERP **Subcontractors Dues** export into the team's Analysis sheet. |
| **Manager report** | This week / this month / last month / custom range. Shows totals plus a table grouped by vendor. **Export to Excel** (grouped by vendor, with a Vendor column). |
| **Export** | **Excel** in the SRM_Issues_Log format (`Case | Task By | Start Date | End Date | Comments`, `DD-MMM-YYYY`, Arial 10, optional **Vendor** column), plus **CSV**. |
| **Experience** | Greeting with her name, today's count, and a «دفتر 2025» notebook ring (one dot per month), day streak and next milestone. The mic's aura follows her voice level, the chip for a recognised command flashes, and on save a check draws itself with a sparkle burst while the case drops into the session list. Milestones get a petal burst. Swipe a history row to close it today or delete it (with Undo). The phone vibrates on save and on field changes. Everything respects "reduce motion". |
| **Quality** | Per-user security rules, offline-tolerant (Firestore cache with queued writes), and loading, empty and error states. About 210 unit tests for the parsers, reports and export, plus 11 security-rules tests against the Firebase emulators. |

---

## 1. Try it in 1 minute (demo mode, no Firebase)

```bash
npm install
npm run dev
```

Open http://localhost:3000 in **Chrome or Edge**. Without Firebase settings the app runs in **demo mode**: data stays in this browser only, and there's a «تحميل بيانات تجريبية» button that loads sample data.

---

## 2. Firebase setup

1. **Create a project** at https://console.firebase.google.com.
2. **Authentication** → *Get started* → *Sign-in method* → enable **Email/Password** (used behind the scenes for name + password sign-in).
3. **Firestore Database** → *Create database* → **production mode**. Pick a nearby location, e.g. `europe-west1` or `me-central1`.
4. **Storage** → *Get started*. This holds the original audio clips.
   > Cloud Storage for Firebase needs the **Blaze (pay-as-you-go)** plan on new projects. It still has a free monthly allowance, and short voice clips are tiny (≈ 5–15 KB per case).
   > If you'd rather stay on the free Spark plan, skip Storage and set `NEXT_PUBLIC_FIREBASE_STORAGE_ENABLED=false`. Dictation works the same; the recording toggle is just hidden. If an upload fails because Storage isn't set up, the app also turns recording off on its own with one message.
5. **Project settings → Your apps → Web app (`</>`)** → register an app and copy its config.
6. Copy `.env.example` to `.env.local` and fill in the values:

   ```bash
   cp .env.example .env.local
   ```

   ```env
   NEXT_PUBLIC_FIREBASE_API_KEY=AIza...
   NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=your-project.firebaseapp.com
   NEXT_PUBLIC_FIREBASE_PROJECT_ID=your-project
   NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=your-project.firebasestorage.app
   NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1234567890
   NEXT_PUBLIC_FIREBASE_APP_ID=1:1234567890:web:abc123
   ```

   These values are public by design: they identify the project. Security comes from the rules in step 7.
7. **Deploy the security rules.**

   **Project shared with another app?** Don't deploy (that would replace the other app's rules). In the Firebase console, go to **Firestore → Rules**. Copy everything between the `SRM Voice Log — begin` and `SRM Voice Log — end` markers in `firestore.rules`, paste it inside your existing `match /databases/{database}/documents { … }` (replacing any older `srmVoiceLog` block), and **Publish**. Do the same with the two `match /srmVoiceLog/…` blocks of `storage.rules` under **Storage → Rules**. The blocks only affect `srmVoiceLog`.

   **Dedicated project?** Deploy both files:

   ```bash
   npx firebase-tools login
   npx firebase-tools use --add          # choose your project
   npx firebase-tools deploy --only firestore:rules,storage
   ```

8. Restart `npm run dev` and create an account (name + password).

### Accounts

Sign-in is just a **name and a password**. **Create account** takes a name and a password (6+ characters), and you're in right away. Everyone who signs in works on the **same shared data**. There are no roles or approvals.

- Names are matched loosely, so «أحمد» = «احمد», and extra spaces or capital letters don't matter. Two people can't pick the same name.
- Under the hood, Firebase Auth needs an email, so each name maps to a fixed internal address (a hash of the name). Keep **Email/Password** enabled in Firebase. People never see that address.
- There's no email, so there's no "forgot password" link. To reset someone's password, delete their user in Firebase console → Authentication → Users and let them create the account again. Their cases stay.
- The app is public, so anyone who has the link can create an account and see the data.

### Importing your supplier list

On the Vendors page, tap **Import from Excel** and choose an `.xlsx` with the columns **Vendor Number**, **Vendor Name** and **Material Type** (Arabic headers such as «رقم المورد»، «اسم المورد»، «الخامة» work too, in any order). The app shows how many vendors are new, will be updated, or are already there before writing anything.

- Vendors are matched by number, so importing the same sheet again never duplicates anyone.
- For a vendor that already exists, only its name and material are updated. Its contact, notes and cases are kept.
- Extra spaces are removed, and spellings of the same material are merged («Arab» / «Arab »).
- Rows missing a number, a name or a material are listed and skipped.

### Data layout and rules

```
srmVoiceLog/shared/vendors/{vendorId}       Vendor (shared by everyone signed in)
srmVoiceLog/shared/cases/{caseId}           Case (flat, with vendorId; stamped with who logged it)
storage: srmVoiceLog/shared/audio/{caseId}  original recording
srmVoiceLog/{uid}/…                         data from before shared accounts (read-only for its owner)
```

The app keeps everything under its own `srmVoiceLog` root, so it can **share a Firebase project with another app** without touching that app's collections.

- `firestore.rules`: anyone **signed in** reads and writes vendors and cases; signed-out visitors get nothing. Every case is still validated: a required Case, ISO dates, **End Date ≥ Start Date**, `status` = `closed` exactly when End Date is set, and `createdBy` can only be your own uid.
- `storage.rules`: signed-in accounts only, audio content types only, 20 MB max.

---

## 3. Deploy to Vercel

1. Push this folder to a GitHub repository.
2. On https://vercel.com → **Add New… → Project** → import the repository. The framework is detected as Next.js; the defaults are fine.
3. Under **Environment Variables**, add the six `NEXT_PUBLIC_FIREBASE_*` values from `.env.local`.
4. **Deploy.**
5. In Firebase → **Authentication → Settings → Authorized domains**, add your Vercel domain (for example `srm-voice-log.vercel.app`, plus any custom domain). Google sign-in won't work on that domain without this step.

Voice and microphone only work over **HTTPS**, which Vercel provides, or on `localhost`.

---

## 4. Using it

### Guided mode (default)

The app asks for each field in turn: **Case → Task By → Start Date → End Date → Comments**. Speak, then say a command:

| Say | Effect |
|---|---|
| «التالي» | next field |
| «تخطي» | clear this field and move on (e.g. no End Date yet) |
| «رجوع» | previous field |
| «امسح» / «امسحي» | clear the current field |
| «حفظ» / «احفظي» | validate, save, and **start the next case immediately** |

The commands also show as tappable chips, and the one just heard flashes. Feminine forms («ارجعي»، «فوتي») and English («next», «skip», «back», «clear», «save») work too.

Commands count only at the **end** of what you said («…الخامات التالي»), or at the start for navigation nouns («التالي»، «رجوع»، «تخطي»). That way «حفظ المستندات» inside a sentence stays as text, and so do:

- «التالي»/«السابق» right after a time word: «الشهر التالي»، «اليوم السابق».
- Verbs at the start of a sentence: «ارجع للمورد…» is text (said at the end, «ارجعي» still goes back).
- «بعده» is never a command.

Several cases in one breath work too: «… حفظ كيس …» saves the first case and starts the next one. If a case can't be saved, the cases said after it are shown so you can say them again.

### Free mode

Say everything at once, then «حفظ»:

> «كيس تأخير توريد الخامات تاسك متابعة مع المورد من 15 مارس لحد 20 مارس ملاحظة المورد وعد بالتوريد»

| Field | Keywords |
|---|---|
| Case | كيس، الكيس، case. Text before any keyword also counts as the Case. |
| Task By | تاسك، تاسك باي، تاسك بار، task، task by، مهمة |
| Start Date | من، بداية، تاريخ البداية، بدأ، start. These only count when a date follows them, so «طلب من المورد» stays text. |
| End Date | لحد، لغاية، إلى، حتى، نهاية، خلص، اتقفل، end |
| Comments | ملاحظة، ملاحظات، كومنت، تعليق، comment |

In free mode only «حفظ» and «امسح» are commands, so «التالي» and the like always stay in the text.

If something is missing, for example a Start Date, the parsed fields stay on screen with the problem highlighted, ready to fix. You can fix it by voice: say just the missing part («من 15 مارس حفظ») and it fills that field without touching the others. Words said without a keyword go to Comments. Saying «كيس …» again starts the case over.

### Dates and numbers it understands

- `15 مارس` · `١٥ مارس ٢٠٢٤` · `15/3` · `15-3-2024` · `15/3/24` · `2024-03-15` · `15 من مارس` · `March 15`
- `خمستاشر تلاتة` (15/3) · `واحد وعشرين اتناشر` (21/12) · `خمسة عشر شهر تلاتة` · `15 شهر 3`
- `النهارده` · `امبارح` · `اول امبارح` · `بكرة` · `أول مارس` · `آخر فبراير`
- Year: `… 2024` · `… سنة 24` · `… الفين اربعة وعشرين`. Without a year, the **default year** selector applies.
- Across New Year: «من 20 ديسمبر لحد 5 يناير» ends on 5 January of the **next** year, when no year is said for the End Date and the case lasts at most about 6 months. «من 20 مارس لحد 15 مارس» is still flagged as an error.
- Amounts inside text: `801 ألف` → `801,000`, `مليون وربع` → `1,250,000`, `ربع مليون` → `250,000`, `ألف ونص` → `1,500`. Plain words like «واحد من الموردين» are left alone.
- Note: in Egyptian speech «تلاتة عشرة» is read as **day 3, month 10**. Say «تلتاشر» for 13.

### Back-filling last year

Set **السنة الافتراضية** to the notebook's year. It stays set for this browser session only, so it won't leak into tomorrow's normal logging. Use guided mode and keep going case after case with «حفظ».

### Typing instead of speaking

On a vendor page, tap **«أو اكتبي الحالة بإيدك»** under the mic to log by keyboard. Inside a logging session, the **«🎙 صوت | ⌨ كتابة»** toggle switches between the two at any time, and what's already in the fields is kept.

In typing mode the mic, prompts and command chips are hidden. The caret starts in **Case**, **Enter** moves to the next field, and Enter on **Comments** saves (Shift+Enter adds a line). After each save, the caret returns to Case for the next one. **«حفظ الحالة»** saves in both modes.

### Keyboard

Every field is a normal input. In guided mode, **Enter** moves to the next field, and Enter on the last field saves. **Ctrl/⌘+Enter** saves from anywhere, and **Space** pauses or resumes the mic. Date fields also have a calendar picker.

### Dues (Supplier Invoices Analysis + Status Report)

The **المستحقات / Dues** tab takes the ERP export **«DM AP Order To Pay»** and gives back the finished **Supplier_Invoices_Analysis** workbook. The workbook is split exactly like the hand-made one:

| Sheet | Rows |
|---|---|
| **Filtered** | everything else, by Due Date (Amount Remaining = `L-M` formula) |
| **Advance** | Filtered rows that are PREPAYMENT with an empty Check Status |
| **Applied** | Applied Amount ≠ 0 and Check Status empty/blank, by Due Date |
| **Fixed** | vendors on the *Fixed* list, grouped by vendor with a «… Total» row each and a Grand Total, collapsed |
| **Masader** | vendors on the *Masader* list (DEBIT notes excluded), by Due Date |
| **Original** | the uploaded sheet |

DEBIT notes and vendors on the *left-out* list go to no sheet. The layout follows the hand-made file:

- SUBTOTALs on row 1 and headers on row 2.
- Panes frozen at E3, zoom 90 %, and AutoFilter.
- Segoe UI 10; amounts `#,##0.00_ ;[Red]\-#,##0.00\ `; dates `d-mmm-yy`.
- Org Name shortened to DMC / Curve, and «supplier» capitalised.

**The lists are learned, not hard-coded.** Which vendors are Fixed, Masader or left out, and the few invoices placed by hand, are the analyst's decisions.

- **First time:** upload your latest hand-made Analysis workbook (**«ارفع ملف Analysis»**). The app learns the lists and the single-invoice decisions from it.
- **After that:** every new ERP sheet is split the same way.
- **Vendors that aren't on any list** are shown after each run, with one-tap *Fixed* / *Leave out* buttons. You can also remove vendors from a list, or re-learn from a newer workbook.
- **Where the lists are stored:** in Firestore (`srmVoiceLog/shared/settings/duesAnalysis`) so the whole team shares them, plus a copy on the device. They are never stored in the code, because the repository is public.

Checked against the hand-made 14-11-2026 workbook: the generated file matches it cell for cell in all six sheets, in the same order. The only difference is the row-1 SUBTOTAL of Masader, which the hand-made file saved while a filter was on. The 06-11-2026 workbook has the same rows in every sheet, but sorted the older way.

The **Status Report** (original + Final + Breakdown) is one more button on the same page. Final holds the invoices still to be paid: Check Status empty, blank or `UNDER_SIGNATURE`, Applied Amount 0, and Due Date ≤ the report date. Breakdown sums Invoice Amount by Org › Invoice Type › Check Status across due-date years and months. Both files are processed in the browser and never uploaded.

### Dues › Payment scenarios

The second tab of **المستحقات** (**سيناريوهات الدفع**, `/dues/scenarios`) gives back the **Supplier_Payment_Scenarios_Dues_report_<DD_MM_YYYY>** workbook, laid out like the team's report. You can upload any of these files:

- the scenarios model, or a report this tab made before;
- a monthly payment file with a **Payment** column (Cash / CashHold / Facility / MV1.1 / Standalone-… / PDC);
- a Supplier Invoices Analysis (its **Filtered** sheet);
- the raw ERP export (split first with the Analysis lists).

The workbook has three sheets:

| Sheet | What's in it |
|---|---|
| **Filtered** | every open invoice due up to the chosen date: Amount Remaining, the amount in one of **Standalone · Cash · MV1.1 · Facility**, the three scenario columns (each with its total above it), and **Payment** |
| **PDC <Mon>-<Mon><YYYY>** | deferred cheques (Term Name says *deferred/deffered*) due in the 3 months after the chosen date |
| **In_Safe** | invoices whose cheque is in the safe (Check Status `IN_SAFE`), with the cheque columns from the ERP |

Each scenario column holds what that scenario pays on the row, and its total sits above it (row 1):

- **Scenario 1 – Worst:** Under_Signature and MV1.1 not paid.
- **Scenario 2 – Medium:** Under_Signature not paid.
- **Scenario 3 – Best:** everything paid.

These are formulas: changing a Check Status or moving an amount to MV1.1 in Excel updates them. Row 1 holds `SUBTOTAL`s, so the totals follow the filter.

**Which rows go in:** not DEBIT; Check Status empty or `UNDER_SIGNATURE` with Due Date on or before the chosen date (default: the end of next month) → Filtered, or a deferred cheque due in the 3 months after → PDC; Check Status `IN_SAFE` → In_Safe. Rows marked Paid in a payment file, and other Check Statuses (e.g. DELIVERED), are left out.

**Which column a row goes to:**

1. The file's own column or Payment label.
2. Otherwise, the project's column. Every project sits in one column.
3. Otherwise, Cash. New projects are listed after each run with one-tap buttons to place them.

**Material** comes from the file, then from the learned list, then from the app's vendors.

**Learning:** the project → column and vendor → Material lists are learned from the model or a payment file (**«ارفع الـ Model»**). They are shared through Firestore (`srmVoiceLog/shared/settings/paymentScenarios`), never stored in the code. The file is rebuilt by itself when a list or the date changes.

**Checked against the real files:**

- The model reproduces itself: 0 differences across 1,629 invoices.
- The team's own Dues report reproduces itself: 0 differences on Filtered (1,614 rows), PDC (9) and In_Safe (54), with the same Amount Remaining total.
- The ERP export and its Analysis give identical rows.
- After LibreOffice recalculates them, every formula matches its stored value.

### Dues › Subcontractors

The third tab of **المستحقات** (**مستحقات المقاولين**, `/dues/subcontractors`) takes the ERP export **Subcontractors_Dues_Dmc__Curve_Till_<DD-MM-YYYY>** and gives back **Subcontractors_Dues_Dmc__Curve_Analysis_<DD_MM_YYYY>** with the edits the team used to make by hand:

- **Company Name** shortened to `DMC` / `Curve`.
- A **Payment** column after Project Name (Cash, Facility, …), from the learned project list. Projects not on the list get Cash and are listed with one-tap buttons to place them.
- **Vat** and **VAt Flag** removed.
- A **Due Date** column after Posting Date: `=M{row}+60`.
- Empty **Check Amount** and **Invoice paid amount** become 0.
- Rows sorted by Posting Date (ties keep the ERP's order).
- The invoices highlighted in the last Analysis are highlighted again, on the same cells, in the same colour.
- The team's layout: headers in row 2, `SUBTOTAL` of Amount To Pay in T1, frozen panes at K3, AutoFilter, accounting and `d-mmm-yy` formats, column widths.

**Learning:** upload the last hand-made Analysis once (**«ارفع شيت Analysis»**). The project → Payment list and the highlighted invoices are shared through Firestore (`srmVoiceLog/shared/settings/subcontractorDues`), never stored in the code. Payments can be changed per project on the page; the sheet is rebuilt by itself.

**Checked against the real files:** the ERP export, after learning from the team's Analysis, gives the same Analysis cell for cell (values and highlights) across all rows.

### Settings

Your name (saved on your account; shown in greetings and on the cases you log) · language · appearance (Light / Dark mode / Auto) · Arabic form of address · dictation language (Arabic-Egypt or English) · sign out.

### Browser support

Speech recognition needs **Google Chrome** or **Microsoft Edge**, on desktop or Android. Other browsers (Firefox, and Safari in most versions) show a clear notice, and the keyboard still works. Chrome's recognizer runs on Google's servers, so **dictation needs internet**. Offline, keep logging by keyboard.

### Offline

Firestore keeps a local cache. Cases you save offline appear immediately and sync when the connection returns (tested). Recordings made offline are kept on the device (IndexedDB) and upload automatically when the connection returns or on the next visit.

Deleting a case can be undone for 6 seconds. If the app is closed or sent to the background during that time, the delete is committed right away.

In demo mode, recordings are stored in IndexedDB, not localStorage, so they don't fill the browser's ~5 MB localStorage limit.

The app is installable (PWA). The service worker is registered only in production builds, so `npm run dev` always serves fresh code.

---

## 5. Excel export format

`Reports → Excel` exports the cases currently shown (with the current filters and sort):

- Sheet **SRM Issues Log**, columns in this order: **Case | Task By | Start Date | End Date | Comments**, plus **Vendor** last when «عمود Vendor» is ticked. It's appended at the end so the original column positions don't change.
- Every cell is **Arial 10**. The header row is bold, frozen, and has an AutoFilter.
- Dates are **real Excel dates** formatted `[$-409]dd-mmm-yyyy` (e.g. `15-Mar-2025`), so they sort and filter as dates. The `[$-409]` prefix keeps English month names even on Arabic Windows.

> The original `SRM_Issues_Log.xlsx` wasn't available while this was built. The layout follows the description: same columns, order, date format and font. To match details such as column widths, header styling or the sheet name, adjust `src/lib/export/excel.ts`. `src/lib/__tests__/reports.test.ts` checks the format.

CSV is UTF-8 with BOM, so Excel shows Arabic correctly. Dates are `DD-MMM-YYYY` text.

---

## 6. Plugging in an LLM parser later

Free-mode parsing sits behind an interface (`src/lib/parsing/caseParser.ts`):

```ts
export interface CaseParser {
  readonly id: string;
  readonly label: string;
  parse(transcript: string, ctx: DateContext): Promise<ParsedCase>;
}
```

To add one, implement it. Typically you'd call your own API route so the API key stays on the server. Then register it:

```ts
class LlmCaseParser implements CaseParser {
  readonly id = "llm";
  readonly label = "LLM";
  async parse(transcript: string, ctx: DateContext): Promise<ParsedCase> {
    const res = await fetch("/api/parse-case", { method: "POST", body: JSON.stringify({ transcript, ctx }) });
    if (!res.ok) return ruleBasedParser.parse(transcript, ctx); // fall back to rules
    return res.json();
  }
}
CASE_PARSERS.llm = new LlmCaseParser();
```

…and pass `"llm"` to `getCaseParser(...)` in `VoiceLogger.tsx`. The UI, validation and saving stay unchanged. A good pattern is to run the LLM output's dates back through `parseSpokenDate` and validation.

---

## 7. Development

```bash
npm run dev          # http://localhost:3000
npm test             # unit tests: Arabic date/number parsers, voice commands, guided flow, free-mode parser, reports, Excel/CSV
npm run test:rules   # security-rules tests on the Firebase emulators (needs Java; fetches firebase-tools via npx)
npm run lint
npm run build
```

### Running against the local Firebase emulators

```bash
npm run emulators    # auth, firestore, storage on 127.0.0.1
```

Then create `.env.local` with any demo values plus the emulator switch, and run `npm run dev`:

```env
NEXT_PUBLIC_FIREBASE_API_KEY=demo-key
NEXT_PUBLIC_FIREBASE_AUTH_DOMAIN=demo-srm-voice-log.firebaseapp.com
NEXT_PUBLIC_FIREBASE_PROJECT_ID=demo-srm-voice-log
NEXT_PUBLIC_FIREBASE_STORAGE_BUCKET=demo-srm-voice-log.appspot.com
NEXT_PUBLIC_FIREBASE_MESSAGING_SENDER_ID=1
NEXT_PUBLIC_FIREBASE_APP_ID=1:1:web:1
NEXT_PUBLIC_USE_FIREBASE_EMULATORS=1
```

### Project structure

```
src/
  app/                      routes: / (vendors), /vendor?id=, /reports, /reports/manager
  components/
    AppShell.tsx            top bar + bottom nav (phone), sidebar (desktop), vendor picker, sign-in
    ui.tsx                  design-system primitives (buttons, fields, sheet, segmented, toggles…)
    providers/              auth + data repository, toasts, motion config
    home/                   greeting, stats, notebook ring, vendor cards
    vendors/                vendor page, vendor form sheet
    cases/                  case card (compact row ↔ review card, swipe actions), audio player
    voice/                  VoiceLogger, mic orb, stepper, chips, transcript, field cards, save burst
    reports/                reports page, manager report, charts
    settings/               settings page
  hooks/                    live Firestore subscriptions, voice preferences
  lib/
    parsing/                normalize · numbers · arabicDates · caseParser (+ tests)
    voice/                  speech (Web Speech API), recorder (MediaRecorder), commands, guided state machine (+ tests)
    data/                   DataRepo interface · FirestoreRepo · LocalRepo (demo) · sample data
    export/                 excel (exceljs) · csv
    i18n/                   all UI text (Arabic f/m + English) and the useI18n hook
    reports.ts, progress.ts, fuzzy.ts, dates.ts, validation.ts, types.ts
firestore.rules, storage.rules, firebase.json
tests/rules.test.ts         security-rules tests (emulators)
```
