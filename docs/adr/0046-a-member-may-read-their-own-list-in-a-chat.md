# A member may read their own list in a chat app

Decided 29 December 2026. Changed 1 January 2027: the assistant asks over MCP, and every connection
has a secret of its own.
**Narrower than** [ADR-0012](0012-group-robot-messages-and-boundary.md), which stands unchanged
for the group. **Adds to** [ADR-0034](0034-email-is-the-channel-every-customer-has.md): Email
stays the channel every customer has, and nothing it sends changes.

## Decision

WeChat is the only chat app today. A member who has connected their own chat ID may send one word to a private bot and get their
own open work back as a short text: the prices they still owe, and the Tenders they own with what
each is heading for.

- **It only reads.** Nothing in Awardley can be changed from the chat, and Awardley never writes
  first. The bot is a program of its own, the member's private assistant, and it asks two
  addresses: `/api/chat/link` connects a chat ID, and `/api/mcp` answers with a list.
- **It says less than any other message.** A Tender's reference, a number of Items, a Milestone
  and a date. No client, title, Item, supplier, price, file, link or id. A group message may name
  a client and an Item; this may not, because a chat is forwarded with one press, and a reference
  means something only to somebody who can open it. The last line says to open the app in plain
  words.
- **Every open Tender they own is on it.** One whose Bid is out with no expected decision date has
  no Milestone to name, so it comes last and says that the client's decision is awaited.
- **It is in the reader's own language**, from the catalogue. The group's Chinese is fixed because
  it has no one reader. This has exactly one.
- **The rule for a price that is owed is My work's own**, called by both, so the two cannot come
  to disagree. The day is the organisation's day.
- **It is off unless two settings say otherwise.** `CHAT_BOT_KEY` is what the bot shows, and
  `CHAT_LINK_USER_IDS` names the people it answers. Taking a name out of the second hides the
  section, refuses its actions, and makes the answer the one a stranger gets. Without the first
  the section is not there either, because a code from it could not be used.

## How a chat ID becomes somebody's

The member presses a button in Settings and sends the code they are shown to the bot. The code
works once, for ten minutes, and only a hash of it is kept. A new one ends the older one.

- **The link names its organisation**: the one the member was looking at when they asked for the
  code. It does not follow the Active Org (ADR-0037), because the person reading in a chat cannot
  see which one that is. Sending a new code from the same chat ID moves the link.
- **A chat ID is one person's.** Somebody else's code does not take it over.
- **One database function redeems a code**, in one transaction, so two calls at once give one
  link.
- **The page asks again while it shows a code**, because the code is used in the chat and nothing
  tells the page. Then it offers to disconnect.
- **The buttons act on the organisation the page shows.** The page sends back which one it was
  drawn for, and is asked to reload when the member is in another one by then.
- **A connection has a secret.** It is made when the code is redeemed, handed to the assistant that
  one time, and kept here as a hash. A new code ends the older secret.
- **Whether the member may still be answered is asked every time**, before the list is read and
  again after it: the link, a live Membership of its organisation, an account that is not Disabled,
  and the setting. If one of them is missing, the answer is the one a stranger gets, and **the link
  is deleted**. Somebody who is put back connects again with a new code.

## The assistant asks over MCP

MCP is the common way for an assistant to use another program, so a later assistant needs nothing
new here.

- **One tool, `my_open_work`.** It is marked as only reading and takes no argument. There is no
  other tool, no resource and no prompt. It answers `ok` with the finished text, `not_connected`,
  or `busy`.
- **There is no session.** Each call stands on its own, under the protocol's rules of 28 July 2026.
- **Two locks on every call**: `CHAT_BOT_KEY` says it is our assistant, and the connection's secret
  says whose work is asked for. Without both, or from a web page, the answer is a bare 404 before
  anything is read. `src/lib/chat/caller.ts` is the one file that decides who is calling, so that
  OAuth can take its place. A session of ours is never taken there.
- **At most 20 calls a minute for a connection and 60 for the assistant as a whole**, counted in
  the database as sign-in's are (ADR-0010: by the run instant, not the database's clock).
- **The log has the time, the tool and whether it worked**, and the code of a fault.

## The service role reads here, and filters for itself

A chat message has no session, so no row policy applies to these reads. Every one of them names the
organisation and the person, on nested rows as well, and none names a column of money. What is
listed comes from one last read that holds the Item together with who has it. Three tables hold the
links, the codes and the calls of the last minute. No member's session can read or write any of
them, their own rows included, so Settings asks the server.

## What was turned down

- **Making up a session for the member**, so that the row policies would apply. It would be a
  second way to sign in, which is a far larger thing to hand a bot than one text.
- **Sending the list each morning.** That is what the Digest and the Reminders are for.
- **Answering with links.** A link would carry an id into a chat, and the person already has the
  app.

- **OAuth, for now.** There is one assistant and it is ours, so a key and a secret say all there is
  to say. The place for it is kept.

## Consequences

- Changing what the bot may be told is a change to this decision and to the rules in
  `src/lib/messaging/messages.test.ts`, which every message has to pass.
- The tables, the functions, the addresses and the settings are named for any chat app. `route` says
  which one a person writes from, and the code accepts `clawbot` alone, which is WeChat. Another app
  is opened there, with no change to the database.
