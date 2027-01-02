import type { ReactNode } from "react";

import {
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
  const { company, to } = paper;

  return (
    <div className="@container">
      <article
        aria-label={label}
        lang="th"
        className="relative flex min-h-[141.4cqw] flex-col overflow-hidden border border-[#dcdcdf] bg-white p-[5em] text-[1.52cqw] leading-[1.55] wrap-anywhere text-[#1d1d1f]"
      >
        {paper.sample ? (
          <p
            aria-hidden
            className="absolute inset-0 flex rotate-[-28deg] flex-col items-center justify-center text-[9em] leading-tight font-bold text-[#ebecef]"
          >
            <span>{paperWords.sample.th}</span>
            <span>{paperWords.sample.en}</span>
          </p>
        ) : null}
        <div className="relative flex flex-1 flex-col">
          <header className="grid grid-cols-[minmax(0,1fr)_38%] gap-x-[5em]">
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
              <TaxNumber number={company.taxNumber} />
              <p className="mt-[1.5em] text-[#6b6b70]">{both(to.label)}</p>
              <p>
                <b className="font-semibold">{to.name}</b>
                {to.branch ? ` (${to.branch})` : null}
              </p>
              <p className="whitespace-pre-line">{to.address}</p>
              <TaxNumber number={to.taxNumber} />
            </div>
            <div>
              <h3 className="text-[2.1em] leading-tight font-semibold">{paper.title.th}</h3>
              <p className="border-b border-current pb-[0.7em] text-[1.1em] text-[#6b6b70]">
                {paper.title.en}
              </p>
              <dl className="mt-[0.7em] grid grid-cols-[auto_minmax(0,1fr)] gap-x-[1.5em]">
                <Fact label={paperWords.number}>{paper.number ?? "–"}</Fact>
                {paper.facts.map((fact) => (
                  <Fact key={fact.label.en} label={fact.label}>
                    {fact.value}
                  </Fact>
                ))}
              </dl>
            </div>
          </header>

          <table className="mt-[2em] w-full border-t border-current tabular-nums">
            <thead>
              <tr className="border-b border-[#b9b9bf] text-left align-bottom">
                <th className="w-[5%] py-[0.5em]">#</th>
                <Head words={paperWords.item} />
                <Head words={paperWords.quantity} right />
                <Head words={paperWords.unit} className="pl-[1em]" />
                <Head words={paperWords.price} right />
                <Head words={paperWords.amount} right />
              </tr>
            </thead>
            <tbody>
              {paper.lines.map((line) => (
                <tr key={line.number} className="border-b border-[#dfdfe3] align-top">
                  <td className="py-[0.6em]">{line.number}</td>
                  <td className="py-[0.6em]">
                    {line.name}
                    {line.instead === null ? null : (
                      <Small>{`${both(paperWords.instead)}: ${line.instead}`}</Small>
                    )}
                  </td>
                  <td className="py-[0.6em] text-right">{line.quantity}</td>
                  <td className="py-[0.6em] pl-[1em]">{line.unit}</td>
                  <td className="py-[0.6em] text-right">{line.price}</td>
                  <td className="py-[0.6em] text-right">{line.amount}</td>
                </tr>
              ))}
            </tbody>
          </table>

          <div className="mt-[1.5em] ml-auto w-[47%] tabular-nums">
            {paper.totals.map(({ label, amount }) => (
              <p key={label.en} className="flex justify-between gap-[1em] pb-[0.5em]">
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

          {paper.note === "" ? null : (
            <div className="mt-[2em]">
              <p className="text-[#6b6b70]">{both(paperWords.note)}</p>
              <p className="whitespace-pre-line">{paper.note}</p>
            </div>
          )}

          <div className="mt-auto grid grid-cols-2 gap-x-[8em] pt-[4em]">
            <Signer signer={paper.signers[0]} />
            <Signer
              signer={paper.signers[1]}
              signature={pictures.signature}
              stamp={pictures.stamp}
            />
          </div>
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

function TaxNumber({ number }: { number: string }) {
  return number === "" ? null : (
    <p>
      {paperWords.taxNumber.th} {number}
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
    <th className={`py-[0.5em] font-semibold ${right ? "text-right" : ""} ${className}`}>
      {words.th}
      <span className="block text-[0.85em] font-normal text-[#6b6b70]">{words.en}</span>
    </th>
  );
}

/** Empty lines to sign on, or the pictures over them. */
function Signer({
  signer,
  signature = null,
  stamp = null,
}: {
  signer: PaperSigner;
  signature?: string | null;
  stamp?: string | null;
}) {
  return (
    <div>
      <p>
        {paperWords.onBehalfOf.th} {signer.onBehalfOf}
      </p>
      <div className="relative grid h-[7em] grid-cols-2 items-end gap-x-[2em]">
        {signature ? <Picture src={signature} className="h-[5em]" /> : null}
        {stamp ? (
          <Picture src={stamp} className="absolute right-[20%] bottom-0 h-[6.5em]" />
        ) : null}
      </div>
      <div className="grid grid-cols-2 gap-x-[2em] text-center text-[0.9em]">
        <p className="border-t border-[#85858c] pt-[0.4em]">{both(signer.role)}</p>
        <p className="border-t border-[#85858c] pt-[0.4em]">{both(paperWords.date)}</p>
      </div>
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
