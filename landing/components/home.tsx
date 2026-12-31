import Link from "next/link";
import { useLocale, useTranslations } from "next-intl";

import { switchLocale } from "@/app/actions/locale";
import { Playback, PriceArrival, SheetTransfer } from "@/components/home-motion";
import { Wordmark } from "@/components/mark";
import { WaitingListForm } from "@/components/waiting-list-form";
import zh from "@/messages/zh-Hans.json";
import "./home.css";

// One fixed example, shared by the list, the owner's view and the file.
// The chosen supplier comes first. All amounts here are display strings.
const items = [
  ["blade", 20, "230.00", "185.00", "45.00", [["A", "THB 185.00"], ["B", "THB 210.00"], ["C", "CNY 32.00"]]],
  ["belt", 12, "520.00", "385.00", "135.00", [["D", "CNY 68.00"], ["E", "THB 420.00"]]],
  ["roller", 8, "1,090.00", "890.00", "200.00", [["F", "THB 890.00"], ["C", "CNY 145.00"]]],
  ["spring", 30, "120.00", "95.00", "25.00", [["A", "THB 95.00"]]],
  ["motor", 2, "3,600.00", "2,950.00", "650.00", [["F", "THB 2,950.00"]]],
  ["sensor", 6, "780.00", "640.00", "140.00", [["G", "THB 640.00"]]],
] as const;
const total = "37,492.80";
const login = "https://app.awardley.com/login";

function useExample() {
  const t = useTranslations("home");
  return items.map(([key, n, sale, cost, profit, prices]) => ({
    name: t(key),
    quantity: t(key === "spring" ? "sets" : "pieces", { n }),
    sale, cost, profit, prices,
  }));
}

function Offer() {
  const t = useTranslations("home");
  const rows = useExample();
  return (
    <div className="offer" data-example="">
      <p id="example-story" className="sr-only">{t("story")}</p>
      <div className="request" aria-hidden="true">
        <p>{t("request")}　/　T-1012　/　{t("sheet")}</p>
        <strong>{t("client")}</strong>
        <p>{t("parts")}</p>
        <div className="facts">
          <span>{t("due")}<b>{t("date", { day: 26 })}</b></span>
          <span>{t("reply")}<b>{t("date", { day: 30 })}</b></span>
          <span>{t("owner")}<b>Mali Chen</b></span>
          <span>{t("people")}<b>Anan, Wei</b></span>
        </div>
        <div className="offerHead">
          <span>{t("item")}</span><span>{t("qty")}</span>
          <span>{t("unit")}</span><span>{t("selling")}</span>
        </div>
      </div>
      <div className="itemRows" aria-hidden="true">
        {rows.map(({ name, quantity, prices, sale }, index) => (
          <div key={name} data-item="">
            <div className="product">
              <span>{index + 1}</span><b>{name}</b><span>{quantity}</span>
            </div>
            <div className="offers">
              {prices.map(([supplier, price]) => (
                <div key={supplier} data-price="">
                  <span><small>{price.slice(0, 3)}</small> {price.slice(4)}</span>
                  <span>{t("supplier")} {supplier}</span>
                </div>
              ))}
            </div>
            <span className="sale">{sale}</span>
          </div>
        ))}
      </div>
      <div className="result">
        <div className="amounts" aria-hidden="true">
          <div><span>{t("net")}</span>35,040.00</div>
          <div><span>{t("vat")}</span>7</div>
          <div><span>{t("total")}</span><strong>{total}</strong></div>
        </div>
        <div className="caption">
          <div aria-hidden="true">
            {["items", "prices", "choice", "sell", "ready"].map(key => (
              <b key={key}>{t(key)}</b>
            ))}
          </div>
          <Playback key={t("stop")} stop={t("stop")} again={t("again")} />
        </div>
      </div>
    </div>
  );
}

// The colleague uses the Chinese interface even on the English page.
function Phone() {
  const t = useTranslations("home");
  const [first] = useExample();
  const labels = zh.phoneExample;
  return (
    <section className="split scene" id="how">
      <h2><span>{t("phone")}</span> <span>{t("choose")}</span></h2>
      <p className="explain">{t("languages")} {t("reminder")}</p>
      <p className="sr-only">{t("phoneStory")}</p>
      <div className="device" aria-hidden="true" lang="zh-Hans">
        <b>×　{labels.add}</b>
        <div className="between"><span>T-1012 · {labels.first}</span>{labels.need}</div>
        <strong>{zh.home.blade}</strong>
        <p>{zh.home.supplier}</p>
        <div className="field">{zh.home.supplier} C</div>
        <p>{labels.unit}</p>
        <div className="currencies">
          <span className="field">32</span>
          <span>THB {labels.baht}</span><b className="field">CNY {labels.yuan}</b><span>{labels.other}</span>
        </div>
        <div className="save">{labels.save} CNY 32.00</div>
      </div>
      <div className="choices" aria-hidden="true">
        <p>{t("request")}　/　T-1012</p>
        <div className="between">
          <span>⌄　1　<b>{first.name}</b>　{first.quantity}</span>
          <span className="count"><span>{t("count", { n: 2 })}</span><span>{t("count", { n: 3 })}</span></span>
        </div>
        {first.prices.map(([supplier, price], i) => (
          <div className="option" key={supplier}>
            <div>{t("supplier")} {supplier}<span>{i === 2 ? "Wei" : "Anan"} · {t("date", { day: i === 2 ? 23 : 22 })}</span></div>
            <div>{price}{i === 2 && <span>{t("approx")}</span>}</div>
            <b>{t("select")}</b>
          </div>
        ))}
      </div>
      <PriceArrival />
    </section>
  );
}

function Sheets() {
  const t = useTranslations("home");
  const rows = useExample();
  return (
    <section className="split scene">
      <h2><span>{t("export")}</span> <span>{t("only")}</span></h2>
      <p className="explain">{t("excel")}</p>
      <p className="sr-only">{t("exportStory")}</p>
      <div className="clientSheet" data-client="" aria-hidden="true">
        <div className="between"><b>{t("sees")}</b>T-1012-price-sheet.xlsx</div>
        <div className="sheetHead"><span>{t("item")}</span><span>{t("qty")}</span><span>{t("selling")}</span></div>
        {rows.map(({ name, quantity, sale }, i) => (
          <div data-line="" key={name}>
            <b><span>{i + 1}</span>{name}</b><span>{quantity}</span><span>{sale}</span>
          </div>
        ))}
        <div className="between">{t("total")}<strong>{total}</strong></div>
      </div>
      <div className="internal" aria-hidden="true">
        <div>
          <b>{t("private")}</b>
          <span>{t.rich("costEach", {
            currency: (text) => <bdi className="hidden min-[1200px]:inline">{text}</bdi>,
          })}</span>
          <span>{t("profitEach")}</span>
          <span>{t("supplier")}</span>
        </div>
        {rows.map(({ name, prices, cost, profit }) => (
          <div key={name}>
            <b>{name}</b><span>{cost}</span><span>{profit}</span><span>{t("supplier")} {prices[0][0]}</span>
          </div>
        ))}
        <div className="between"><span>{t("cost")} <b>28,030.00</b></span><span>{t("profit")} <b>7,010.00</b></span></div>
      </div>
      <SheetTransfer />
    </section>
  );
}

export function HomeContent() {
  const t = useTranslations();
  const other = useLocale() === "en" ? "zh-Hans" : "en";
  return (
    <div className="homePage">
      <header className="split">
        <Link href="/"><Wordmark name={t("site.name")} /></Link>
        <a href={login}>{t("footer.signIn")}</a>
      </header>
      <main>
        <section className="split opening">
          <h1><span>{t("home.in")}</span> <span>{t("home.out")}</span></h1>
          <div className="intro">
            <p>{t("home.intro")}</p>
            <a id="hero-cta" href="#waiting-list">{t("hero.cta")}</a>
            <span>{t("home.invite")}</span>
          </div>
          <div className="source" aria-hidden="true">
            <p>{t("home.example")}</p>
            {items.map((_, i) => <div key={i}>{t(`home.line${i + 1}`)}</div>)}
          </div>
          <Offer />
        </section>
        <Phone />
        <Sheets />
        <section className="split" id="waiting-list">
          <div><h2>{t("beta.title")}</h2><p>{t("beta.body")}</p></div>
          <div className="mx-auto w-full max-w-lg"><WaitingListForm /></div>
        </section>
      </main>
      <footer>
        <a href={login}>{t("footer.signIn")}</a>
        <Link href="/privacy">{t("footer.privacy")}</Link>
        <form action={switchLocale}>
          {t("footer.languageLabel")} <b>{t("home.current")}</b>
          <input type="hidden" name="locale" value={other} />
          <button lang={other}>{t("footer.otherLanguage")}</button>
        </form>
        <span>{t("footer.rights", { year: "2026" })}</span>
      </footer>
    </div>
  );
}
