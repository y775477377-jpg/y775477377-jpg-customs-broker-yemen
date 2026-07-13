# Customs Calculation Engine

`src/services/customsCalculationEngine.js` uses fixed-point decimal arithmetic (8 internal decimal places) rather than JavaScript binary floating point.

Supported allocation methods: `BY_ITEM_VALUE`, `BY_NET_WEIGHT`, `BY_GROSS_WEIGHT`.
Supported component methods: percentage of customs value, percentage of previous component, percentage of base plus components, fixed per declaration, fixed per item, per quantity, and per weight.

`POST /declarations/:id/calculate` creates a versioned snapshot. No real Yemeni rates are seeded. Tariff data must come from an approved source.
