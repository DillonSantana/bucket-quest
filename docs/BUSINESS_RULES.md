# BucketQuest: Business Rules for the App

These rules are what the app must enforce once the marketing and financial model is set. They are a specification to build later. Prices are placeholders until the team sets them.

## 1. The model

| Use | Cost | What is allowed |
|---|---|---|
| Individual use | Free | Your own lists, ideas, AI ideas and tips, yearly goal, your photo album |
| Collaboration subscription | $7 per month | Editing a shared list, inviting friends to it, shared albums, friends' streaks |
| Live travel data | Paid add-on, per search | Live flight and hotel prices (when a provider is connected) |

## 2. The loophole: one person plans for everyone

The concern: one friend buys the subscription, and the rest of the group uses the list for free.

**Recommendation: combine three rules.**

### Rule A. Read-only guests are free

Anyone with an invite can *view* a shared list for free: ideas, votes and comments, but no editing, voting, commenting or adding.

- Guests can see the plan and share it, so they remember to use the app.
- Editing needs a subscription, so anyone who wants a say has to pay for it.
- This follows the common pattern of free viewers and paid editors in shared documents.

### Rule B. A group pass for one planner's trip

The planner can buy a **group pass** for one list. The pass covers every member of that list for a fixed time, such as one trip, for a single price.

- Price the pass below the sum of individual subscriptions, so it is the cheaper option for a group. **[Team to set the price and the discount]**
- It lasts 45 days from purchase, or until 3 days after the list's latest target date if that is later.
- It covers up to 10 members. A larger group buys a second pass.
- It ends early if the list is archived.
- This turns the loophole into a product that students already understand: splitting one bill.

### Rule C. Each person can still subscribe

A friend who wants to edit without the group pass pays their own subscription. Nothing about the group pass removes that option.

## 2a. Adding people to a list

- Anyone can join a shared list with its invite code. They can view it, including comments, for free.
- Only people with a subscription, or covered by an active group pass, can add ideas, edit, vote, comment, add photos, or invite friends.
- Inviting or adding someone does not give them editing rights. They are view-only until they subscribe or are covered by a group pass.

## 3. What the app must enforce

| Rule | Check on the server |
|---|---|
| Free members can view only | Any write (add idea, vote, comment, edit, invite) requires an active subscription or group pass for that list |
| Group pass covers a list | A pass is tied to a list, has a start and end date, and lists its members |
| Pass ends | After the end date, members fall back to view-only |
| Pass size | A pass covers at most 10 members; the 11th member needs a second pass |
| Invites | Anyone can be invited; invited people get view-only unless they subscribe |
| Individual use stays free | Lists with only their owner, and personal features, need no payment |

## 4. What changes in the current app

- Today, lists allow up to 5 members for free, and the cap returns an error above that. Under these rules, the cap is replaced by the view-only and subscription checks.
- Invites and joins by code stay the same. The change is what a member is allowed to do.
- Friend streaks and the yearly goal stay free for individual use. The streak *of a friend* is visible only to friends, as now.

## 5. Abuse checks (to build)

- A single person creating many accounts to get free editing: limit writes to accounts that are at least a day old and have a verified email **[to build]**.
- Sharing a list publicly for editing: invite links grant view-only access by default.

## 6. Decisions

| Decision | Status |
|---|---|
| Subscription: $7 per person per month | Decided |
| Group pass: $35 | Decided |
| Group pass: lasts 45 days, or until 3 days after the trip's latest target date if that is later | Decided |
| Group pass: up to 10 members | Decided |
| View-only guests can see comments | Decided |
| Student discount | Open |

### Group pass review (superseded by the decisions above)

The $7 subscription and $35 pass are reasonable. For a group, the pass costs $7 per person for two weeks, which is cheaper than a monthly subscription for each person. The price works, but the duration and group size need two changes:

1. **Two weeks is too short for planning.** Trips are usually planned for one to three months, so the group would have to buy the pass again and again while still deciding. Proposed: 45 days, or until three days after the trip's latest target date, whichever is later.
2. **No group size limit.** A pass for $35 covers any number of people, so a large group pays less per person than a small one. Proposed: up to 10 members per pass. Larger groups buy a second pass.

Also, a member who already has a monthly subscription should not be charged twice. Their subscription stays in place while the pass runs.

## 7. Decisions the team must make (remaining)

1. The subscription price per person per month.
2. The group pass price, and how long it lasts (one trip, or a fixed number of days).
3. Whether view-only guests can see comments.
4. Whether to offer a student discount.
