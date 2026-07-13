# Tariff Rules

Rules belong to approved, dated rule sets. Resolution filters by HS code and effective date, then optional customs office, origin country, declaration type and customs regime. The most specific rule wins, then priority. Equal specificity and priority produce `AMBIGUOUS_TARIFF_RULE`; the engine never guesses.

Super Admin endpoints:
- `POST /admin/tariff-rule-sets`
- `POST /admin/tariff-rule-sets/:id/approve`
- `POST /admin/tariff-rules`

All inserted development rates must be labelled TEST DATA. This project contains no asserted official Yemeni tariff rates.
