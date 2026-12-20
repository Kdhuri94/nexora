# Field Coverage — P2 scope (Vendor, Item, Config)
Every field below has: DB column (schema v4) + API field + form control
(Server Vendors/Items/Config tabs; secondary fields via API/change request)
+ validation in `server/src/p2p.js`, tested in `server/test-p2p.js`.

Vendor: code(S), name, searchTerm, vendorGroup, status, posting/purchasing
block, address/city/state/stateCode/PIN/country/phone/email/contact,
PAN, GSTIN, registration type, MSME/Udyam/type, TDS applicable/section/
nature, lower-deduction cert no/rate/validity/limit, PAN-missing,
payment terms/method/currency/credit limit, bank name/beneficiary/
account(encrypted,masked)/IFSC, reconciliation + advance ledger,
incoterms, GR-based IV, purchasing group, approved flag, evaluation
score, branchId/plant (branch code), approval status/creator/approver.
Branch: code, name, address/city/state/stateCode/PIN/country, GSTIN +
gstRegistered, default storage, isDefault, active.
Item: code(S), name, description, type, base/purchase UoM + conversion,
material group, HSN/SAC, GST rate + effective-from, tax code, ITC
eligibility/percent, valuation method/class, default GL/cost centre/
project, batch/serial, shelf life, reorder level, plant/storage,
lead time, preferred vendor, last PO price, status, branchId/plant.
Config: numbering (branch/doc type/type code/FY/prefix/suffix/padding/next),
tolerances (key/percent/amount paise/days/scope/effective dates),
approval rules (doc type/level/min/max paise/approver role/effective).
P3+ document fields: not yet — FIELD_SPEC.csv for all docs is P8 scope.
