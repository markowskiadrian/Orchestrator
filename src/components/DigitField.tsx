import { useEffect, useRef } from "react";

const SEQUENCES = [
  "018390274650123786490275103846927150638492071563840927615038492710638492075163840927",
  "739105826403197285601492837650129473860192847350612983746501928374650192837465019283",
  "406192837501928346750192837460192837501928346750192837460192837501928346750192837460",
  "927461038502719364801927463850192736401829375640192837501928346750192837460192837501",
  "502837461902837465019283746501928374650192837465019283746501928374650192837465019283"
];

/** Subtle drifting monospace digit band; pauses when the window is hidden or reduced motion is preferred. */
export function DigitField({ className = "" }: { className?: string }) {
  const ref = useRef<HTMLDivElement | null>(null);

  useEffect(() => {
    const node = ref.current;
    if (!node) return;
    const pref = window.matchMedia("(prefers-reduced-motion: reduce)");

    const sync = () => {
      node.dataset.running = String(!document.hidden && !pref.matches);
    };
    sync();
    document.addEventListener("visibilitychange", sync);
    pref.addEventListener("change", sync);
    return () => {
      document.removeEventListener("visibilitychange", sync);
      pref.removeEventListener("change", sync);
    };
  }, []);

  return (
    <div ref={ref} className={`digit-field ${className}`} aria-hidden="true">
      <div className="digit-field__rows">
        {SEQUENCES.map((digits, index) => (
          <div
            className="digit-field__row"
            key={index}
            style={{ "--duration": `${74 + index * 9}s` } as React.CSSProperties}
          >
            <span>{digits}</span>
            <span>{digits}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
