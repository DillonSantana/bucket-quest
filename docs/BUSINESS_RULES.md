# BucketQuest: Business Rules for the App

These rules are what the app must enforce once the marketing and financial model is set. They are a specification to build later. Prices are placeholders until the team sets them.

## 1. The model

| Use | Cost | What is allowed |
|---|---|---|
| Individual use | Free | Your own lists, ideas, AI ideas and tips, yearly goal, your photo album |
| Collaboration subscription | [Team to set] per month | Editing a shared list, inviting friends to it, shared albums, friends' streaks |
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
- It ends automatically after the set period, or when the list is archived.
- This turns the loophole into a product that students already understand: splitting one bill.

### Rule C. Each person can still subscribe

A friend who wants to edit without the group pass pays their own subscription. Nothing about the group pass removes that option.

## 3. What the app must enforce

| Rule | Check on the server |
|---|---|
| Free members can view only | Any write (add idea, vote, comment, edit, invite) requires an active subscription or group pass for that list |
| Group pass covers a list | A pass is tied to a list, has a start and end date, and lists its members |
| Pass ends | After the end date, members fall back to view-only |
| Invites | Anyone can be invited; invited people get view-only unless they subscribe |
| Individual use stays free | Lists with only their owner, and personal features, need no payment |

## 4. What changes in the current app

- Today, lists allow up to 5 members for free, and the cap returns an error above that. Under these rules, the cap is replaced by the view-only and subscription checks.
- Invites and joins by code stay the same. The change is what a member is allowed to do.
- Friend streaks and the yearly goal stay free for individual use. The streak *of a friend* is visible only to friends, as now.

## 5. Abuse checks (to build)

- A single person creating many accounts to get free editing: limit writes to accounts that are at least a day old and have a verified email **[to build]**.
- Sharing a list publicly for editing: invite links grant view-only access by default.

## 6. Decisions the team must make

1. The subscription price per person per month.
2. The group pass price, and how long it lasts (one trip, or a fixed number of days).
3. Whether view-only guests can see comments.
4. Whether to offer a student discount.
