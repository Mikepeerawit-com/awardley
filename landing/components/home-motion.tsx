"use client";

import { useEffect, useRef } from "react";

// The server draws the finished example. Cancelling every animation therefore
// also handles Stop, a change of motion preference and crossing the breakpoint.
function useMotion<T extends HTMLElement>(setup: (node: T, wide: boolean) => () => void) {
  const ref = useRef<T>(null);
  useEffect(() => {
    if (!window.matchMedia || !window.IntersectionObserver || !Element.prototype.animate) return;
    const node = ref.current!;
    const reduce = matchMedia("(prefers-reduced-motion: reduce)");
    const desktop = matchMedia("(min-width: 1200px)");
    let dispose: (() => void) | undefined;
    function sync() {
      dispose?.();
      dispose = reduce.matches ? undefined : setup(node, desktop.matches);
    }
    sync();
    reduce.addEventListener("change", sync);
    desktop.addEventListener("change", sync);
    return () => {
      dispose?.();
      reduce.removeEventListener("change", sync);
      desktop.removeEventListener("change", sync);
    };
  }, [setup]);
  return ref;
}

function watch(target: Element, animations: Animation[]) {
  let visible = false;
  function sync() {
    for (const animation of animations) {
      if (animation.playState === "finished" || animation.playState === "idle") continue;
      if (visible && !document.hidden) animation.play();
      else animation.pause();
    }
  }
  const observer = new IntersectionObserver(([entry]) => {
    visible = entry.isIntersecting;
    sync();
  });
  observer.observe(target);
  document.addEventListener("visibilitychange", sync);
  return () => {
    observer.disconnect();
    document.removeEventListener("visibilitychange", sync);
    animations.forEach(animation => animation.cancel());
  };
}

const hidden = { opacity: 0 };
const shown = { opacity: 1 };

function sequence() {
  const animations: Animation[] = [];
  function move(node: Element, start: number, duration: number, frames: Keyframe[]) {
    const animation = node.animate(frames, {
      delay: start, duration, fill: "both", easing: "ease-in-out",
    });
    animation.pause();
    animations.push(animation);
    return animation;
  }
  return { animations, move };
}

function offerMotion(button: HTMLButtonElement, wide: boolean) {
  const root = button.closest(".opening")!;
  const { animations, move } = sequence();
  const lines = root.querySelectorAll(".source div");
  const end = wide ? 11600 : 13600;
  const sell = wide ? 9400 : 11200;
  let playing = false;
  function stop() {
    playing = false;
    button.textContent = button.dataset.again!;
    animations.splice(0).forEach(animation => animation.cancel());
  }
  function play() {
    if (playing) return stop();
    playing = true;
    button.textContent = button.dataset.stop!;
    const rows = root.querySelectorAll<HTMLElement>("[data-item]");
    const height = rows[0].offsetHeight;
    const step = { transform: `translateY(${height}px)` };
    let arrival = 4000;
    rows.forEach((row, i) => {
      // On a phone the lowest line leaves first, clearing the way for the next.
      const start = 900 + 360 * (wide ? i : rows.length - i - 1);
      const product = row.querySelector(".product")!;
      const from = lines[i].getBoundingClientRect();
      const to = product.getBoundingClientRect();
      const x = to.left - from.left;
      const y = to.top - from.top;
      move(lines[i], start, 1000, [
        { transform: "none" }, { transform: `translate(${x}px, ${y}px)` },
      ]).effect!.updateTiming({ fill: "backwards" });
      move(lines[i], start + 1000, wide ? 350 : 3100 - start, [
        hidden, { ...hidden, offset: wide ? 0 : 0.75 }, { opacity: 0.85 },
      ]).effect!.updateTiming({ fill: "forwards" });
      move(product, start, 1000, [
        { transform: `translate(${-x}px, ${-y}px)` }, { transform: "none" },
      ]);
      if (!wide && i > 0) {
        move(row, 4100, 5200, [
          { transform: "none", easing: "ease-in-out" }, { ...step, offset: 0.1 },
          { ...step, offset: 0.9, easing: "ease-in-out" }, { transform: "none" },
        ]).effect!.updateTiming({ easing: "linear" });
      }
      row.querySelectorAll<HTMLElement>("[data-price]").forEach((price, j) => {
        if (!wide && i && j) return;
        const at = wide ? arrival : i ? 9500 + (i - 1) * 220 : 4700 + j * 900;
        arrival += 200;
        const choose = wide ? 7400 + i * 200 : i ? at + 400 : 8100;
        const enter = wide ? 600 : i ? 400 : 500;
        const length = choose + 450 - at;
        const edge = { ...hidden, transform: wide ? "translateX(14px)" : "translateX(60px)" };
        if (wide && !j && price.nextElementSibling) {
          move(price.lastElementChild!, choose, 350, [hidden, shown]);
        }
        move(price, at, length, [
          { ...edge, easing: "ease-out" },
          { ...shown, transform: "none", offset: enter / length },
          { ...shown, transform: "none", offset: (choose - at) / length },
          j ? edge : shown,
        ]).effect!.updateTiming({ easing: "linear" });
        if (!j) move(price.firstElementChild!, choose, 180, [{ fontWeight: 400 }, { fontWeight: 650 }]);
      });
      move(row.querySelector(".sale")!, sell + 150 * i, 450, [hidden, shown]);
    });
    const times = wide ? [0, 3800, 7100, 9200, 11000] : [0, 3900, 7600, 11000, 13100];
    root.querySelectorAll(".caption b").forEach((label, i) => {
      move(label, times[i], (times[i + 1] ?? end) - times[i], [
        hidden, { ...shown, offset: 0.08 }, { ...shown, offset: 0.92 }, i === 4 ? shown : hidden,
      ]);
    });
    const clock = move(root.querySelector(".amounts")!, end - 1000, 1000, [
      { ...hidden, transform: "translateY(8px)" }, { ...shown, offset: 0.5 }, shown,
    ]);
    clock.onfinish = stop;
    animations.forEach(animation => animation.play());
  }
  button.hidden = false;
  button.addEventListener("click", play);
  play();
  const release = watch(root, animations);
  return () => {
    stop();
    release();
    button.hidden = true;
    button.removeEventListener("click", play);
  };
}

export function Playback({ stop, again }: { stop: string; again: string }) {
  const ref = useMotion(offerMotion);
  return (
    <button
      hidden
      type="button"
      aria-describedby="example-story"
      ref={ref}
      data-again={again}
      data-stop={stop}
    >
      {again}
    </button>
  );
}

function phoneMotion(marker: HTMLElement) {
  const section = marker.parentElement!;
  const { animations, move } = sequence();
  const save = section.querySelector(".save")!;
  const price = section.querySelector(".option:last-child")!;
  const start = save.getBoundingClientRect();
  const end = price.getBoundingClientRect();
  move(save, 450, 360, [{ transform: "none" }, { transform: "scale(.96)" }, { transform: "none" }]);
  move(price, 730, 1100, [
    { ...hidden, transform: `translate(${start.left - end.left}px, ${start.top - end.top}px) scale(.6)` },
    shown,
  ]);
  move(section.querySelector(".count span")!, 1550, 180, [shown, hidden]);
  move(section.querySelector(".count span:last-child")!, 1550, 180, [hidden, shown]);
  return watch(section.querySelector(".choices")!, animations);
}

export function PriceArrival() {
  return <span hidden ref={useMotion(phoneMotion)} />;
}

function sheetMotion(marker: HTMLElement, wide: boolean) {
  const section = marker.parentElement!;
  const file = section.querySelector<HTMLElement>("[data-client]")!;
  const internal = section.querySelector(".internal")!;
  // Measure the stationary half so the moving sheet cannot feed back into its own progress.
  function position() {
    const box = internal.getBoundingClientRect();
    const remaining = Math.min(1, Math.max(0, (box.top / innerHeight - 0.48) * 3));
    const travel = wide ? box.left - section.getBoundingClientRect().left - file.offsetLeft : 158;
    file.style.transform = `translate${wide ? "X" : "Y"}(${remaining * travel}px)`;
  }
  position();
  window.addEventListener("scroll", position, { passive: true });
  window.addEventListener("resize", position);
  return () => {
    window.removeEventListener("scroll", position);
    window.removeEventListener("resize", position);
    file.style.removeProperty("transform");
  };
}

export function SheetTransfer() {
  return <span hidden ref={useMotion(sheetMotion)} />;
}
