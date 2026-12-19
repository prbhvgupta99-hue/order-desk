# Order Desk

A single **Trader** places **Orders** for **Symbols**. **Rules** check each **Order**, **Approved** **Orders** fill in an **Order Book**, and **Fills** are recorded in the **Ledger**.

## Language

### Trader

**Trader**:
The one person who uses Order Desk. **Cash** and **Holdings** belong to the **Trader**.
_Avoid_: Account, user, customer

### Orders

**Order**:
An instruction the **Trader** submits to buy or sell a **Symbol**. It is kept whatever the result.
_Avoid_: Attempt, request, ticket

**Order History**:
Every **Order** the **Trader** has submitted, with its **Verdict**, its **Violations** or its current **Order Status**, and its **Fills**.
_Avoid_: Attempt log, audit trail

**Side**:
Whether an **Order** buys or sells.
_Avoid_: Direction, action

**Order Type**:
Whether an **Order** is a **Market Order** or a **Limit Order**.
_Avoid_: Kind

**Market Order**:
An **Order** that fills right away against the **Order Book**, best price first. It has no **Limit Price** and never waits.

**Limit Order**:
An **Order** that sets a **Limit Price**.

**Limit Price**:
The price, in whole cents, the **Trader** sets on a **Limit Order**. It cannot be changed; the **Trader** cancels and submits a new **Order** instead.

**Quantity**:
The number of whole shares an **Order** is for.
_Avoid_: Size, amount

**Verdict**:
The **Rules**' judgment of an **Order** at **Submitted At**: **Approved** if it has no **Violations**, **Blocked** if it has any. It never changes.
_Avoid_: Decision, result, rejected

**Approved**:
The **Verdict** of an **Order** with no **Violations**. Only an **Approved** **Order** reaches the **Order Book**.

**Blocked**:
The **Verdict** of an **Order** with one or more **Violations**. A **Blocked** **Order** never reaches the market and has no **Order Status**.
_Avoid_: Rejected, denied

**Order Status**:
How far an **Approved** **Order** has filled: **Open**, **Partially Filled**, **Filled**, **Cancelled** or **Expired**.
_Avoid_: State

**Open**:
An **Approved** **Order** with no **Fills** yet, still waiting.

**Partially Filled**:
An **Order** with some **Fills** and a **Remaining Quantity** above 0, still waiting.

**Filled**:
An **Order** whose **Remaining Quantity** is 0.

**Cancelled**:
An **Order** whose **Remaining Quantity** the **Trader** stopped. Its earlier **Fills** stay.

**Expired**:
An **Order** whose **Remaining Quantity** Order Desk stopped: at the close of the day it was submitted, or at once for the part of a **Market Order** the **Order Book** could not fill. Its earlier **Fills** stay.

**Filled Quantity**:
The total **Quantity** of an **Order**'s **Fills**.
_Avoid_: Executed quantity

**Remaining Quantity**:
An **Order**'s **Quantity** minus its **Filled Quantity**.
_Avoid_: Leaves quantity, open quantity

**Submitted At**:
The moment, on the **Market Clock**, the **Trader** submits an **Order**. **Rules** judge the **Order** as of this moment.

### Market

**Symbol**:
A known tradable asset, from a fixed list. Each one has a **Last Price**.
_Avoid_: Ticker, instrument

**Last Price**:
The price of the most recent trade in a **Symbol**'s **Order Book**. It moves only when a trade happens there, between **Book Orders** or with the **Trader**'s **Orders**; nothing else steers it. Before a **Symbol**'s first trade, it is that **Symbol**'s starting price. Each **Order** records the **Last Price** it was judged against.
_Avoid_: Quote, current price

**Price Band**:
The range of **Limit Prices** that are allowed: the **Last Price** plus or minus 10%, edges included.
_Avoid_: Price collar, limit range

**Order Book**:
The waiting buy and sell interest for one **Symbol**: the **Trader**'s waiting **Orders** plus **Book Orders**. It changes on its own during **Market Hours** and is frozen outside them: nothing arrives, leaves or fills, and the **Last Price** stays put. Better prices fill first, and at the same price, whoever waited longer fills first.
_Avoid_: Exchange, depth

**Book Order**:
Simulated buy or sell interest in an **Order Book**, from other traders who are not modelled. A **Book Order** either waits in the book or trades at once against whatever is waiting; it never waits after trading. **Book Orders** fill against each other and against the **Trader**'s **Orders**, can leave without filling, and stay in the book overnight. They never react to the **Trader**. A **Book Order** is never an **Order** and never appears in **Order History**.
_Avoid_: Quote, liquidity order

**Crowd Mood**:
How keen the traders behind a **Symbol**'s **Book Orders** are to buy rather than sell, right now. It drifts slowly and calms back toward even. When buyers are keen, more **Book Orders** trade at once on the buy side, and both sides place their waiting **Book Orders** a little higher. When sellers are keen, it is the other way round. It is a lean, not a price: the **Last Price** still moves only through trades. The **Trader** never sees it, and it never reacts to the **Trader**.
_Avoid_: Sentiment, trend, reference price, bias

**Best Bid**:
The highest buy price waiting in an **Order Book**.
_Avoid_: Top of book

**Best Ask**:
The lowest sell price waiting in an **Order Book**.
_Avoid_: Offer, top of book

**Market Hours**:
From 09:30 up to, but not including, 16:00 America/New_York, Monday to Friday, read on the **Market Clock**. There is no holiday calendar. Outside **Market Hours** the **Order Book** is frozen and every **Order** submitted is **Blocked**.
_Avoid_: Trading session

**Market Clock**:
Order Desk's own clock, which says what time it is in America/New_York. It is not the real time, and it only moves forward. It starts at the next open after the real time when Order Desk is first used, and it stands still while Order Desk is not running. **Submitted At**, **Fills**, expiry and **Market Hours** all go by it.
_Avoid_: System time, wall clock, now

### Checking

**Rule**:
One condition an **Order** must meet. Every **Rule** is checked once, at **Submitted At**, and never again.
_Avoid_: Check, validation

**Violation**:
A broken **Rule** on one **Order**, with the reason it broke. A **Rule** that cannot be judged because another **Rule** already broke, such as a cash check on an unknown **Symbol**, gives no **Violation**.
_Avoid_: Error, failure, reason code

### Money and assets

**Fill**:
An execution of part or all of an **Order**'s **Quantity**, at one price: the price of whichever side was waiting first. One **Order** can have many **Fills**.
_Avoid_: Trade, execution, transaction

**Ledger**:
The record of every **Ledger Entry**. **Cash** and **Holdings** are worked out from it.
_Avoid_: Journal, transaction log

**Ledger Entry**:
One line in the **Ledger**: a **Deposit** or a **Fill**.

**Deposit**:
Money the **Trader** puts in, at the start or later (the **Trader** starts with no **Cash**), at any time of day, inside or outside **Market Hours**. Money never leaves; there is no withdrawal.
_Avoid_: Funding, top-up

**Cash**:
The money the **Trader** has, worked out from the **Ledger**.
_Avoid_: Balance

**Cost**:
What a buy is judged to take from **Buying Power** at **Submitted At**. For a **Limit Order**: **Remaining Quantity** times **Limit Price**. For a **Market Order**: the sum of prices from walking the **Order Book**, counting only what it can fill.

**Buying Power**:
**Cash** minus the cash held back for the **Trader**'s **Open** and **Partially Filled** buy **Orders**. A buy must fit within it.
_Avoid_: Free cash, available cash

**Available Quantity**:
A **Holding** minus the shares held back for the **Trader**'s **Open** and **Partially Filled** sell **Orders**. A sell must fit within it.
_Avoid_: Free shares, sellable quantity

**Holding**:
How much of one **Symbol** the **Trader** owns, worked out from the **Ledger**. It is never negative. The **Trader** can have **Holdings** in many **Symbols**.
_Avoid_: Position, inventory
