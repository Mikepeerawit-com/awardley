# A supplier is the company's, and what they charge is not

Decided 1 January 2027. **Builds** the supplier with a screen that
[ADR-0042](0042-a-won-item-is-bought-on-a-purchase-order-and-the-sale-is-the-item-itself.md) asked for,
which stands.

**Replaces** the rule of [ADR-0044](0044-the-database-keeps-prices-to-the-owner.md) that somebody reads
only the suppliers whose prices they can see, and of
[ADR-0048](0048-an-order-copies-the-chosen-price-and-an-item-is-ordered-once.md) that only the Owner of
a request with a Quote of theirs corrects one. The rule for prices is unchanged. Suppliers are one
place more in the bar of [ADR-0021](0021-two-destinations-and-the-device-follows-the-role.md).

> **2 January 2027.** To record a supplier's bill the accountant is told its name, legal name, tax number and branch, and can add a supplier with those four. The pages and everything else of a supplier stay closed to them: [ADR-0052](0052-a-suppliers-bill-is-saved-by-a-person-and-the-accountant-is-told-four-things-of-a-supplier.md).

## Decision

**Everybody in the company sees and corrects its suppliers**: the names, the contact, what they sell
and what is good to know. A supplier is known to the company and not to whoever found them first.

**Prices, their Items and Tenders, marks and orders stay with who could see them before**, and a page
says nothing of what it leaves out. Whatever is worked out from them (the newest price, the order of
the suggestions, a search, "Usually answers") is worked out from what the reader can see, by
functions that run as the reader. What the Owner alone is told of a price, ordered, chosen or not, is
asked of the Owner's own functions.

**The accountant sees none of it** ([ADR-0049](0049-a-tax-invoice-is-made-from-a-clients-po-and-the-accountant-sees-no-more.md)):
no place in the menu, no page, and nothing from the database.

**One rule says whether two names are the same supplier**, `supplier_key` in the database. Capitals,
spaces, full stops and the words that only say "company" do not count, in English, Thai and Chinese. A
supplier has a name and another name, and either finds it: in the form, in the price panel and in the
function a price is saved with. The key is held while one is added, so two people adding one at the
same moment get one. A name that only looks alike is asked about, and the person decides. Names are
for what somebody types: a supplier that was picked, or that a price is from already, stays that one
while its name is left as it was shown, also when a colleague has renamed it since. If it has been
deleted, that is said and nothing is saved.

**One form adds and corrects a supplier**, from the list, its page and an order. A correction is saved
over the version that was shown. If a colleague saved first, nothing is overwritten: the form takes
their words where nobody typed, and where both did it shows theirs beside what is typed.

**A way to reach somebody is kept as what it is**: phone, LINE, WeChat or email. What was typed before
there were four places is moved only where it says itself what it is. The rest stays as it was typed,
under Phone, until a person moves it. An ID typed without "LINE" or "WeChat" is asked about.

**"I asked them" is a person's own note.** It is saved for an Item, a supplier and the person, and
Awardley sends nothing. It is read by that person and the Tender's Owner. It counts for nothing: the
Item still needs a price in the list, on My work, in the next step and in every Reminder. It ends

- with a price from that supplier for the Item, for whoever can see that price;
- when its writer takes it back, or answers "No supplier found";
- with an Outcome on the Item. Taken off the Tender, the Item takes its marks along.

When that price is corrected to another supplier, the mark waits again, unless its writer can see
another price from the one they asked, which answers it from then on.

A colleague's price for the same Item and supplier does **not** end somebody's own mark: a note that
vanished by itself would say that there is a price they may not see. The Owner, who sees both, is no
longer shown that one as waiting.

**Whom to ask is suggested and never filled in.** Under an empty supplier stand at most three who sell
something with a word of the Item's name in it, or gave a price for such a thing that the reader can
see, the newest price first. Pressing one fills in the name. What they gave last time is said and not taken
over, because a price is what somebody said this time (ADR-0042).

**"Usually answers" needs three answers**, and is the middle one of the days between a mark and the
price that ended it.

**Deleting tells nothing.** One that a price, an order or a mark is about stays, and the answer is the
same sentence whether or not the person may see what that is. So the menu offers it on every supplier,
and the refusal comes only after the press.

**A sent order keeps the name its supplier had** (`supplier_known_as`), beside the words of the paper
that it kept already. A correction changes neither.

**Who corrected a supplier last is told to an Org Admin** and to nobody else. When one was added, and
by whom, is told to nobody: it would say who found them.

## What was turned down

- **Hiding a name until somebody has a price of theirs.** Two people then keep the same supplier twice
  or are refused a name that they cannot see.
- **Saying why a supplier cannot be deleted.** "3 prices" is a count of what somebody may not see.
- **Filling in the last price**, or counting a mark as half an answer.

## Left out on purpose

- Suppliers' bank accounts.
- Stars or any other mark for a supplier.
- Anything that leads to a public list of suppliers, or from one.

## What can wait

- A message ready to copy when asking.
- Pasting suppliers from Excel, and making one out of two.
- A reminder when nobody has answered, and who delivers on time.
- Files of a supplier, and a second contact.
- A limit of the Plan. There is none for now.

## What must not be quietly undone

- **Nothing on these pages counts, orders, finds or refuses by something the reader may not see**
  without using the same words for everybody.
- **Names are compared by `supplier_key` alone.**
- **A mark never changes what needs a price.**
- **A new column on `suppliers` is unreadable until it is granted**, and when one was added and who
  corrected it stay that way.
