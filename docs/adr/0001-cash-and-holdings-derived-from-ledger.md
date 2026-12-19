# Cash and Holdings are derived from the Ledger

Cash and Holdings are never stored as balances. The Ledger, which holds only Deposits and Fills, is the single source of truth, and both are worked out from it. We picked this over stored balances so the two can never drift from the record of what happened, and so every number can be explained by listing its Ledger Entries. Changing this later would mean migrating every reader of balances.
