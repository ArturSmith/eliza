# Purchase payments

Delivery and payment statuses are independent. Receiving stock alone does not mark an order paid. The explicit checkout cash-payment action below can record receipt and payment together.

Open Suppliers & purchases, choose a supplier and open Purchase history (or All purchase orders for the full list). Open an order, then use Update payment to open its dedicated page, select Paid or Unpaid and optionally set a payment due date. Save payment status records the change in the activity log. This records the shop’s confirmation; it does not transfer money.

Unpaid placed, partially received, and received orders become overdue after their due date in the store timezone. The list has a separate payment filter, including Overdue. An order due today is not overdue. Draft and cancelled orders are not flagged overdue.

New purchases start unpaid. Existing purchases start with Payment not recorded; review them before assigning a status. Only users with purchase-writing permission can update payment information. Cancelled orders retain their recorded payment information and cannot be edited.

This is whole-order payment tracking: mark Paid after full settlement. Partial payment amounts and supplier account balances are not tracked.

Deployment requires migration 0012_purchase_payments.sql.

## Approved delivery payments from checkout

A manager can authorize a product and supplier in **Suppliers & purchases → Quick receiving → Add/Edit shortcut → Allow cash payments from checkout**. This requires both the existing procurement configuration rights and `cash.manage`. Every existing/new shortcut defaults to disabled. An active shortcut authorizes only its selected product/supplier pair, not arbitrary cash withdrawals.

An employee signed into an open register can use **Pay deliveries**. The list contains only completed (`received` or `closed`), unpaid deliveries for which every actually delivered product has an active cash-approved shortcut for that supplier. The product and supplier must also be active. Mixed deliveries with an unapproved product are excluded. Partially delivered orders, drafts, cancelled orders and historical orders with unrecorded payment status cannot be paid this way. The list is paginated.

The cashier reviews the products, supplier, actual total and drawer balance, then confirms handing over cash. This authorization is deliberately narrower than general `cash.manage`: an ordinary cashier can settle approved deliveries without receiving permission or unrestricted cash-out permission. Cashiers with `purchases.quick_receive` can also choose **Pay this delivery from register cash** when recording a quick receipt. They must explicitly select this for each new receipt. Management quick receiving remains unpaid; it cannot silently withdraw money from a register.

The payment amount is the sum of actual goods-receipt totals including purchase tax. It does not use the original planned order total when receiving costs changed. Only a full payment is supported. The server checks the current cashier/device/shift, latest purchase version, current manager approval and cash availability. It locks the shift and purchase and records one immutable linked `cash_movements` outflow (`purchase_id`) together with the paid status and audit entry in one transaction. A receipt paid immediately is in that same transaction: insufficient cash leaves no partial receipt, batch or payment behind.

A retry with the same request returns the original result, including after a lost response. Competing registers and different requests cannot pay the same purchase twice. Concurrent payments cannot overdraw a shift. Closed shifts cannot pay new deliveries. The frontend retains unresolved requests in tab session storage for safe recovery. All lookups, approvals and foreign keys are scoped to the shop.

Purchase details show the paid amount, register and employee. An already recorded cash payment cannot be erased by changing the purchase back to unpaid. This flow does not yet include supplier cash refunds or partial settlement.

The outflow reduces expected shift cash and is included in shift closing. It does **not** create an operating expense or reduce sales revenue. Inventory and batch costs are created at receipt; cost of goods sold affects profit when the products are sold. Paying the supplier later must not charge that cost to profit a second time.

Deployment requires migration `0074_purchase_cash_payments.sql`. It adds the opt-in shortcut setting and nullable purchase link on cash movements; existing balances, purchases and payment statuses are preserved. Store export/import and deletion include the link through the existing foreign-key metadata handling.
