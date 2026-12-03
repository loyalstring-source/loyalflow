# Screen walk-throughs

Two scripts that sign in as each kind of user and press the real buttons through the flows built in December 2026:
payment to order to delivery, assets and handovers, office purchases, petty cash, the bank statement, stock, purchases, renewals and checklists.

They found faults the other tests missed (a form that lost all but its last line), so run them before every release.

    DATA_DIR=/tmp/lf-walk PORT=3120 node src/server.ts --demo &
    node e2e/walk/orders-assets-office.cjs <a folder holding qc/face-a.jpg>
    node e2e/walk/statement-stock-purchases.cjs <the same folder>

Each prints one line per step and the number of problems at the end. Run them only against a demo server: they create records.
