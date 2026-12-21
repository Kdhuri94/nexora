# Nexora Purchase Flow — Education Build Schema Proposal

Purpose: Learn and demonstrate a complete construction purchase flow in Nexora with dummy/test data only.
This is a generic education implementation of the flow discussed: PR -> RFQ -> Comparative -> PO -> Advance -> GRN -> Purchase Bill -> Payment -> PO Closing/Amendment.
No company data, no copied branding, no real books.

## Already in Nexora
- Vendor and Item masters, branches/plants
- PR and PO linked documents with approvals
- GRN, SES/RA, vendor bills with 3-way match, GST/TDS, retention
- Advances/payments, notes/returns, reports, dashboard, document flow
- Server PostgreSQL schema v11, integer paise, audit, RBAC/SoD

## Gaps to build for the discussed flow
1. RFQ (Request For Quotation) with Process Type: RFQ / Project Transfer / Direct PO / Amend PO
2. Comparative Statement: supplier rates, payment days, effective amount, selection
3. PR line controls: Activity Code, Est Qty, Ind Qty, Bal Qty, Extra Received/Adjust, stock, lead period, required date
4. PO line controls: Estimated Rate, Previous Rate, Open Y/N + PO Open Till Date (GRN cutoff date, not unlimited qty), Due On, Purchase Category
5. Advance Payment form logic: Total PO Amount, Previous Advance, GRN Balance Amt, GST Type Yes/No, Percent or direct amount, Balance Available, Adjusted Payment
6. GRN controls: Search PO / From POs / Challan, Balance Quantity Allowed with item tolerance %, vehicle measurement, weight difference, godown/bin, expiry, QC fields, extra items
7. Purchase Bill controls: Search GRN, From POs/Challans, supplier bill no/date duplicate check, Bill Rate vs PO Rate difference, advance adjustment, 194Q auto logic, transportation GST/TDS, roundoff, Last Bill short-close summary
8. PO Closing / Amendment: Entry Type Amendment/Cancellation, GRN Closing Qty, Final PO Qty, Revised Rate/Amt/Tax/Net, Amended PO No, Est vs Actual and Budget vs Actual checks

## Proposed new tables (schema v12)
- rfq_header: id, company_id, branch_id, project_id, number, date, process_type, due_date_submission, from_project_id, from_godown_id, amend_po_id, delivery_address, narration, status, created_by, version, timestamps
- rfq_item: id, rfq_id, pr_item_id, activity_code, item_id, brand, specification, unit, secondary_unit, secondary_qty, qty, bal_qty, required_date, remarks
- rfq_supplier: id, rfq_id, vendor_id, sent_date, due_date, response_status
- comparative_header: id, company_id, rfq_id, number, date, status, selected_vendor_id, selection_reason, created_by, approved_by
- comparative_item: id, comparative_id, rfq_item_id, vendor_id, qty, basic_rate_paise, discount_percent, rate_paise, freight_paise, loading_paise, other_paise, gst_percent, tax_paise, total_paise, effective_rate_paise, payment_days, delivery_days, is_selected
- advance_payment_header: id, company_id, branch_id, project_id, vendor_id, po_id, number, voucher_date, gst_type, percent, amount_paise, previous_advance_paise, grn_balance_amt_paise, balance_available_paise, narration, status, payment_id
- po_closing_header: id, company_id, branch_id, project_id, vendor_id, po_id, entry_type, closing_date, amendment_no, amended_po_number, quotation_reg_no, remarks, terms, status
- po_closing_item: id, closing_id, po_item_id, pr_item_id, approved_qty, grn_received_qty, grn_balance_qty, return_qty, grn_closing_qty, final_po_qty, current_rate_paise, est_rate_paise, revised_rate_paise, revised_amt_paise, tax_paise, net_paise, po_expiry_date

## Fields to add to existing tables
- pr_item: activity_code, est_qty, ind_qty, extra_received_qty, extra_adjust_qty, bal_qty, lead_period_days, required_date, secondary_unit, secondary_qty, estimated_rate_paise
- po_item: activity_code, estimated_rate_paise, previous_rate_paise, open_flag, po_open_till_date, due_on, purchase_category, close_po_qty, cur_po_qty (computed)
- grn_header: challan_no, eway_bill_no/date, gate_pass_no/datetime, transporter, vehicle_no, vehicle_measure_required, length/breadth/height, volume_brass, weight_required, in/out/net/avg weight, weight_difference, allow_wt_difference
- grn_item: challan_qty, secondary_qty, balance_qty_allowed, qc_approved_qty, deviation, qc_remarks, bin/godown, expiry_date, test_report_no, direct_issue
- bill_header: bill_received_date, supplier_bill_no, supplier_bill_date, nature_of_creditor, last_bill, total_turnover_paise, tax_category_194q, tds_principal_paise, tds_percent, transportation principal/tax, roundoff
- bill_item: bill_rate_paise, bill_discount_percent/amt, po_amt_paise, bill_amount_difference_paise, gst_on_all, purchase_ledger_id, cost_centre_code

## Core logic / formulas
- PR Bal Qty = Est Qty - Ind Qty - Extra Adjust Qty - Quantity + Close PR
- Ind Qty = sum(previous PR Quantity + Extra Adjust Qty - Close PR), same activity + item, cancelled excluded
- RFQ PR Balance = PR Qty - Close PR - already quoted Qty + PO Close Qty; only balance > 0 shown
- PO Rate = (Basic Rate x Approved Qty - Discount Amt) / Approved Qty
- Cur PO Qty = Approved Qty - GRN Received Qty - Close PO Qty
- GRN Balance Qty = Approved Qty - GRN Received Qty - GRN Closing Qty + Goods Return Qty
- Balance Quantity Allowed: Open Y -> Challan Qty; Open N -> (100 + Tolerance %) x GRN Balance Qty / 100
- PO Open Till Date is the GRN cutoff date; after that date GRN cannot be done. Open Y is not unlimited qty.
- Advance: GST Yes -> Total PO Amount x Percent / 100; GST No -> Total PO Amount Without GST x Percent / 100; Balance Available = Total PO Amount - Previous Advance - Advance
- GRN Balance Amt = (Approved - Received - Closed) x Basic Rate, plus GST if GST Type Yes
- Purchase Bill Total Amt = Received Qty x Bill Rate - Bill Discount Amt
- Bill Amount Difference = Total Amt - PO Amt
- Net Amt = Total Amount-PB - Total Adjusted Amt - Lump-sum Discount - Other Debit/Credit
- 194Q: Total Turnover auto for supplier+company+FY; if turnover > 2,50,000 then TDS Principal = Total Gross Amount else 0; TDS Amount = Principal x Percent / 100; threshold system message
- PO Closing Final PO Qty = Approved Qty - GRN Closing Qty (if closing > 0)
- Revised Amt: if GRN Balance <= Closing then 0 else (GRN Balance - Closing) x Revised Rate + GRN Received x Current Rate
- Revised Net Amt = Revised Amt + Tax + Freight + Loading + Others

## Validations
- Mandatory fields per form as discussed; duplicate PR line (activity+item+date+brand), duplicate PO line, duplicate supplier bill, duplicate challan warning
- Unlocked FY and unlocked project checks; relation count locks edit after next document
- Approval authority by amount; maker cannot approve own document
- Est vs Actual balance negative check; Budget vs Actual check
- GRN only for approved PO, PO date <= GRN date, balance > 0 or Open Y within till date
- Purchase Bill only for GRN state approved and not already billed

## Build phases (approval gated)
- Phase 1: Schema v12 + RFQ + Comparative + PO from comparative
- Phase 2: PR/PO/GRN field controls (activity, Bal Qty, tolerance, Open till date, weight/vehicle, QC/expiry)
- Phase 3: Advance Payment form + Purchase Bill 194Q/advance adjustment/duplicate checks
- Phase 4: PO Closing/Amendment + reports (Est vs Actual, Budget vs Actual, pending PR/PO/GRN/Bill)
- Each phase: tests with failing list explicit, live verify, dummy data only, free hosting only

## Account mapping (existing, no change proposed)
- GRN: Dr Inventory/WIP, Cr GRNI
- Purchase Bill: Dr GRNI + Price Difference + Input GST, Cr Trade Payables + TDS + Retention + Vendor Advance
- Advance: Dr Vendor Advance, Cr Bank (+ Cr TDS Payable if applicable)
- Payment: Dr Trade Payables, Cr Bank/TDS
