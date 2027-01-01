"use client";

import { useEffect, useRef, useState } from "react";
import { Compass, Eye, Pause, Play, X } from "lucide-react";
import styles from "./LunaPurpose.module.css";

const statements = [
  {
    title: "Our Vision",
    icon: Eye,
    text: "A thriving Africa where sustainable, homegrown technologies and innovations transform lives, creates opportunities, and drives lasting community impact.",
  },
  {
    title: "Our Mission",
    icon: Compass,
    text: "To locally engineer globally impactful solutions for Africa’s growth needs.",
  },
];

export default function LunaPurpose() {
  const dialog = useRef<HTMLDialogElement>(null);
  const [paused, setPaused] = useState(false);
  const [reduced, setReduced] = useState(false);
  useEffect(() => {
    const preference = window.matchMedia("(prefers-reduced-motion: reduce)");
    const update = () => {
      setReduced(preference.matches);
      setPaused(preference.matches);
    };
    update();
    try {
      const saved = localStorage.getItem("luna.purpose.motion");
      if (saved === "play" || saved === "pause") setPaused(saved === "pause");
    } catch { /* Motion controls still work without browser storage. */ }
    preference.addEventListener("change", update);
    return () => preference.removeEventListener("change", update);
  }, []);
  function toggleScroll() {
    setPaused(!paused);
    try { localStorage.setItem("luna.purpose.motion", paused ? "play" : "pause"); }
    catch { /* Keep the choice for this page. */ }
  }
  const control = paused ? "Resume scrolling" : "Pause scrolling";

  return <footer data-motion={reduced && !paused ? "play" : undefined} className={styles.footer} aria-label="Luna vision and mission">
    <button type="button" className={styles.reader} aria-haspopup="dialog"
      aria-label="Read Luna’s vision and mission" onClick={() => dialog.current?.showModal()}>
      <span className={styles.brand}>LUNA</span>
      <span className={styles.window} aria-hidden="true">
        <span className={styles.track} style={{ animationPlayState: paused ? "paused" : "running" }}>
          {[0, 1].map(copy => <span key={copy} className={styles.group}>
            {statements.map(({title, icon: Icon, text}) =>
              <span className={styles.statement} key={title}>
                <strong><Icon size={16}/>{title}</strong>
                <span>{text}</span>
              </span>
            )}
          </span>)}
        </span>
        <span className={styles.staticLabel}>Our Vision &amp; Mission</span>
      </span>
    </button>
    <button type="button" className={styles.control} aria-label={control} title={control}
      onClick={toggleScroll}>
      {paused ? <Play size={15} fill="currentColor"/> : <Pause size={15} fill="currentColor"/>}
    </button>
    <dialog ref={dialog} className={styles.dialog} aria-label="Luna’s vision and mission">
      <div className={styles.header}>
        <span className={styles.brand}>LUNA</span>
        <button type="button" aria-label="Close" onClick={() => dialog.current?.close()}><X size={20}/></button>
      </div>
      {statements.map(({title, icon: Icon, text}) => <section key={title}>
        <h2><Icon size={20}/>{title}</h2>
        <p>{text}</p>
      </section>)}
    </dialog>
  </footer>;
}
