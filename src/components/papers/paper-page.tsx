import type { ReactNode } from "react";

import {
  acrossColor,
  paperWords,
  type Paper,
  type PaperPictures,
  type PaperSigner,
  type Words,
} from "@/lib/papers/paper";

/**
 * **A finished paper as a page**, beside the form it is filled in on. It draws what it is handed
 * and works nothing out, so it says what the file says.
 *
 * Every length is in `em` of a size that follows the page's own width, so it is one drawing at
 * every width, like a photograph of the sheet. White in the dark setting too: it is paper.
 */
export function PaperPage({
  paper,
  pictures,
  label,
}: {
  paper: Paper;
  pictures: PaperPictures<string>;
  label: string;
}) {
  const { company, to, copies, payTo, signers } = paper;
  const words = paper.words ?? paperWords;
  const signing = signers[signers.length - 1];
  const across = paper.across ?? (paper.sample ? words.sample : null);
  const isOfInvoices = paper.lists === "invoices";

  return (
    <div className="@container">
      <article
        aria-label={label}
        lang={paper.title.en === "" ? "en" : "th"}
        className="relative flex min-h-[141.4cqw] flex-col overflow-hidden border border-[#dcdcdf] bg-white p-[5em] text-[1.52cqw] leading-[1.55] wrap-anywhere text-[#1d1d1f]"
      >
        {across ? (
          <p
            aria-hidden
            className="absolute inset-0 flex rotate-[-28deg] flex-col items-center justify-center text-[9em] leading-tight font-bold text-[#ebecef]"
            style={paper.across ? { color: acrossColor } : undefined}
          >
            <span>{across.th}</span>
            <span>{across.en}</span>
          </p>
        ) : null}
        <div className="relative flex flex-1 flex-col">
          <header
            className={`grid gap-x-[5em] ${copies ? "grid-cols-[minmax(0,1fr)_44%]" : "grid-cols-[minmax(0,1fr)_38%]"}`}
          >
            <div>
              {pictures.logo ? (
                <Picture src={pictures.logo} className="mb-[1.5em] h-[6em]" />
              ) : null}
              <p>
                <b className="font-semibold">{company.nameTh || company.nameEn}</b>
                {company.branch ? ` (${company.branch})` : null}
              </p>
              {company.nameTh && company.nameEn ? <Small>{company.nameEn}</Small> : null}
              <p className="whitespace-pre-line">{company.addressTh || company.addressEn}</p>
              {company.addressTh && company.addressEn ? (
                <Small>{company.addressEn}</Small>
              ) : null}
              <TaxNumber words={words.taxNumber} number={company.taxNumber} />
              <p className="mt-[1.5em] text-[#6b6b70]">{both(to.label)}</p>
              <p>
                <b className="font-semibold">{to.name}</b>
                {to.branch ? ` (${to.branch})` : null}
              </p>
              <p className="whitespace-pre-line">{to.address}</p>
              <TaxNumber words={words.taxNumber} number={to.taxNumber} />
            </div>
            <div>
              {copies ? (
                <p className="text-right font-semibold">{both(copies[0])}</p>
              ) : null}
              <h3
                className={`leading-tight font-semibold whitespace-pre-line ${copies ? "text-[1.45em]" : "text-[2.1em]"}`}
              >
                {paper.title.th}
              </h3>
              <p className="border-b border-current pb-[0.7em] text-[1.1em] text-[#6b6b70]">
                {paper.title.en}
              </p>
              <dl className="mt-[0.7em] grid grid-cols-[auto_minmax(0,1fr)] gap-x-[1.5em]">
                <Fact label={words.number}>{paper.number ?? "–"}</Fact>
                {paper.facts.map((fact) => (
                  <Fact key={fact.label.th} label={fact.label}>
                    {fact.value}
                  </Fact>
                ))}
              </dl>
            </div>
          </header>

          <table className="mt-[2em] w-full border-t border-current tabular-nums">
            <thead>
              <tr className="border-b border-[#b9b9bf] text-left align-bottom">
                {paper.words ? (
                  <Head words={words.line} className="w-[9%]" />
                ) : (
                  <th className="w-[5%] py-[0.5em]">{words.line.th}</th>
                )}
                <Head words={words.item} />
                {isOfInvoices ? null : <Head words={words.quantity} right />}
                <Head words={words.unit} right={isOfInvoices} className="pl-[1em]" />
                {isOfInvoices ? null : <Head words={words.price} right />}
                <Head words={words.amount} right />
              </tr>
            </thead>
            <tbody>
              {paper.lines.map((line, index) => (
                <tr key={index} className="border-b border-[#dfdfe3] align-top">
                  <td className="py-[0.6em]">{line.number}</td>
                  <td className="py-[0.6em]">
                    {line.name}
                    {line.theirs ? <Small>{line.theirs}</Small> : null}
                    {line.instead === null ? null : (
                      <Small>{`${both(words.instead)}: ${line.instead}`}</Small>
                    )}
                  </td>
                  {isOfInvoices ? null : (
                    <td className="py-[0.6em] text-right whitespace-nowrap">{line.quantity}</td>
                  )}
                  <td className={`py-[0.6em] pl-[1em] ${isOfInvoices ? "text-right" : ""}`}>
                    {line.unit}
                  </td>
                  {isOfInvoices ? null : (
                    <td className="py-[0.6em] pl-[1em] text-right whitespace-nowrap">{line.price}</td>
                  )}
                  <td className="py-[0.6em] pl-[1em] text-right whitespace-nowrap">{line.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-[1.5em] ml-auto w-[47%] tabular-nums">
            {paper.totals.map(({ label, amount }) => (
              <p key={label.th} className="flex justify-between gap-[1em] pb-[0.5em]">
                <span>
                  {label.th} <span className="text-[#6b6b70]">{label.en}</span>
                </span>
                <span>{amount}</span>
              </p>
            ))}
          </div>
          <div className="flex items-baseline justify-between tabular-nums">
            <p className="w-[50%]">{paper.inWords === null ? null : `(${paper.inWords})`}</p>
            <p className="flex w-[47%] justify-between gap-[1em] border-t border-current pt-[0.5em] text-[1.1em]">
              <span>
                <b className="font-semibold">{paper.total.label.th}</b>{" "}
                <span className="text-[#6b6b70]">{paper.total.label.en}</span>
              </span>
              <b className="font-semibold">{paper.total.amount}</b>
            </p>
          </div>
          {paper.madeOf ? (
            <div className="ml-auto w-[47%] tabular-nums">
              {paper.madeOf.map(({ label, amount }) => (
                <p key={label.th} className="flex justify-between gap-[1em] pt-[0.5em]">
                  <span>
                    {label.th} <span className="text-[#6b6b70]">{label.en}</span>
                  </span>
                  <span>{amount}</span>
                </p>
              ))}
            </div>
          ) : null}

          {payTo ? (
            <div className="mt-[2em]">
              <p className="text-[#6b6b70]">{both(payTo.label)}</p>
              <p className="whitespace-pre-line">{payTo.text}</p>
            </div>
          ) : null}
          {paper.note === "" ? null : (
            <div className="mt-[2em]">
              <p className="text-[#6b6b70]">{both(words.note)}</p>
              <p className="whitespace-pre-line">{paper.note}</p>
            </div>
          )}

          {signers.length !== 2 ? (
            <div className="mt-auto pt-[4em]">
              {signing.onBehalfOf === "" ? null : (
                <p className="text-right">
                  {words.onBehalfOf.th} {signing.onBehalfOf}
                </p>
              )}
              <div className="grid grid-cols-3 gap-x-[4em] *:last:col-start-3">
                {signers.map((signer) => (
                  <div key={signer.role.th}>
                    <Signed pictures={signer === signing ? pictures : null} />
                    <div className="border-t border-[#85858c] pt-[0.4em] text-center text-[0.9em]">
                      <p>{both(signer.role)}</p>
                      <p>{both(words.date)} ......../......../........</p>
                    </div>
                  </div>
                ))}
              </div>
            </div>
          ) : (
            <div className="mt-auto grid grid-cols-2 gap-x-[8em] pt-[4em]">
              {signers.map((signer) => (
                <Signer
                  key={signer.role.th}
                  signer={signer}
                  words={words}
                  pictures={signer === signing ? pictures : null}
                />
              ))}
            </div>
          )}
          <p className="mt-[2em] text-right text-[0.9em] text-[#6b6b70]">{paper.number}</p>
        </div>
      </article>
    </div>
  );
}

function both({ th, en }: Words): string {
  return en === "" ? th : `${th} / ${en}`;
}

function Small({ children }: { children: ReactNode }) {
  return <p className="text-[0.9em] whitespace-pre-line text-[#6b6b70]">{children}</p>;
}

function TaxNumber({ words, number }: { words: Words; number: string }) {
  return number === "" ? null : (
    <p>
      {words.th} {number}
    </p>
  );
}

function Fact({ label, children }: { label: Words; children: ReactNode }) {
  return (
    <>
      <dt className="text-[#6b6b70]">{both(label)}</dt>
      <dd>{children}</dd>
    </>
  );
}

function Head({
  words,
  right,
  className = "",
}: {
  words: Words;
  right?: boolean;
  className?: string;
}) {
  return (
    <th className={`py-[0.5em] font-semibold whitespace-nowrap ${right ? "text-right" : ""} ${className}`}>
      {words.th}
      <span className="block text-[0.85em] font-normal text-[#6b6b70]">{words.en}</span>
    </th>
  );
}

/** Somebody who signs for one of the two, with the day beside it. */
function Signer({
  signer,
  words,
  pictures,
}: {
  signer: PaperSigner;
  words: typeof paperWords;
  pictures: PaperPictures<string> | null;
}) {
  return (
    <div>
      <p>
        {words.onBehalfOf.th} {signer.onBehalfOf}
      </p>
      <Signed pictures={pictures} />
      <div className="grid grid-cols-2 gap-x-[2em] text-center text-[0.9em]">
        <p className="border-t border-[#85858c] pt-[0.4em]">{both(signer.role)}</p>
        <p className="border-t border-[#85858c] pt-[0.4em]">{both(words.date)}</p>
      </div>
    </div>
  );
}

/** Room to sign in, or the pictures that stand there. */
function Signed({ pictures }: { pictures: PaperPictures<string> | null }) {
  return (
    <div className="relative grid h-[7em] grid-cols-2 items-end gap-x-[2em]">
      {pictures?.signature ? <Picture src={pictures.signature} className="h-[5em]" /> : null}
      {pictures?.stamp ? (
        <Picture src={pictures.stamp} className="absolute right-[20%] bottom-0 h-[6.5em]" />
      ) : null}
    </div>
  );
}

function Picture({ src, className }: { src: string; className: string }) {
  // A signed address, good for the hour: nothing for the image optimiser to keep.
  return (
    // eslint-disable-next-line @next/next/no-img-element
    <img
      src={src}
      alt=""
      className={`block max-w-full object-contain object-left ${className}`}
    />
  );
}
