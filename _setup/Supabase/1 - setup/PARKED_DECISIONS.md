# Parked decisions (2026-12-13 call)

These are product decisions captured for future implementation. Schema scaffolding may already exist in this folder; app UI/edge functions may not.

## 1. Bulk invite emails / one-off email credits

- Free-tier Brevo allowance (~300/month) is insufficient for a ~50-driver bulk import.
- Bulk upload stays with admin / master admin.
- Add a **one-off email credit** controlled by **master admin**:
  - Tenant (admin) requests credits from the app.
  - Master admin **approves or denies** from the dashboard.
  - Approved credits do **not** roll into the regular monthly quota; they only cover the spike.
- Schema: `07_email_credits.sql` (+ `migrate_email_credits.sql` for existing DBs).

## 2. Field-driven invoice extraction (multi-provider)

- Extraction should become **field-driven**, not hard-coded only to Yodel.
- Each new provider gets its own **field mapping** rows.
- The **core extraction schema and calculations stay untouched** as the single source of truth — including the five uppercase finance tables below.
- Schema scaffolding for provider field maps is not in this folder; keep using the uppercase SOT tables as-is.

## 3. Uppercase finance table names — no rename

Tables (quoted uppercase, from an existing DB dump / Yodel invoice section names):

- `"ADJUSTMENT_DETAIL"`
- `"ADJUSTMENT_SUMMARY"`
- `"DAILY_PAY_QTY"`
- `"DAILY_PAY_SUMMARY"`
- `"WEEKLY_PAY"`

**No rename.** They remain the calculation / storage SOT. Provider maps point *into* these tables’ columns.
