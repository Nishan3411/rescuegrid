import type { Metadata } from "next";
import type { ReactNode } from "react";
import { REPO } from "~/components/repo";

export const metadata: Metadata = { title: "Measurements", description: "What RescueGrid finds, what it misses, and how each number was measured." };

function Table({ about, head, rows }: { about: string; head: string[]; rows: ReactNode[][] }) {
  return (
    <div className="wide-t" tabIndex={0} role="region" aria-label={about}>
      <table><caption>{about}</caption><thead><tr>{head.map((h) => <th key={h} scope="col">{h}</th>)}</tr></thead><tbody>{rows.map((r, i) => <tr key={i}>{r.map((c, k) => k ? <td key={k}>{c}</td> : <th key={k} scope="row">{c}</th>)}</tr>)}</tbody></table>
    </div>
  );
}

export default function Measurements() {
  return (
    <article className="page">
      <header><h1>What it finds, and what it misses.</h1><p className="lede">Measured on 30 December 2026 on one Apple M5 without a graphics card. Nobody has measured it on real flood footage: no labelled video of people in a flood, filmed from a drone and free to use, was found.</p></header>
      <section>
        <h2>People in real drone photographs</h2>
        <div>
          <p>100 pictures from the VisDrone set with 2,462 people, most of them tiny, in dry city streets. RescueGrid cuts each picture into tiles before it looks.</p>
          <Table about="Same model, two ways to look, score 0.35 or higher" head={["Method", "AP50", "Marks that are right", "People found", "Time per picture"]} rows={[["Whole picture", "0.150", "81 %", "9 %", "86 ms"], ["In tiles, as RescueGrid does", "0.424", "81 %", "33 %", "401 ms"]]} />
          <Table about="People found, by their height in the picture" head={["Height in pixels", "People", "Found"]} rows={[["under 16", "415", "0.7 %"], ["16 to 32", "1,179", "23 %"], ["32 to 64", "828", "62 %"], ["64 and more", "40", "85 %"]]} />
          <p>Fly low enough that a person is at least 64 pixels tall. Even then some are missed, so the program never calls an area clear.</p>
        </div>
      </section>
      <section>
        <h2>People in everyday photographs</h2>
        <div>
          <p>400 pictures from COCO, the kind of photograph the model was trained on. It finds 66 % of the people there, and 90 % of its marks are right (AP50 0.723).</p>
        </div>
      </section>
      <section>
        <h2>From video to a place on the map</h2>
        <div>
          <Table about="The synthetic flight of 48 seconds, the only clip with known positions" head={["Measure", "Result"]} rows={[["People found", "10 of 10"], ["Counted twice", "2"], ["Distance from the true place, median", "0.73 m"], ["Distance from the true place, largest", "2.01 m"], ["True place inside the circle", "10 of 10"], ["Time to scan", "76 s"]]} />
          <p>This is an easy test. The people are large cut-outs from photographs and nothing hides them. It shows that the steps work together, not that they are accurate in the field.</p>
        </div>
      </section>
      <section>
        <h2>The flood against radar</h2>
        <div>
          <p>Sentinel-1 passed over during the real flood of 28 August 2024. The modelled flood and the water that radar saw overlap by 0.9 %. Radar cannot see water between buildings, and about 80 % of the modelled area is there. So this neither confirms nor refutes the model.</p>
        </div>
      </section>
      <section>
        <h2>The river forecast</h2>
        <div>
          <p>It is better than “tomorrow equals today” on average, and worse when it matters: one day ahead it missed 29 of 43 days of high water, against 24 for the simple guess. That is why it does not move the flood on the map.</p>
          <Table about="Average error in m³/s, June to October of 2019 to 2024" head={["Days ahead", "Same as today", "Forecast", "Better by"]} rows={[["1", "0.712", "0.649", "9 %"], ["2", "0.983", "0.793", "19 %"], ["3", "1.132", "0.870", "23 %"]]} />
        </div>
      </section>
      <section>
        <h2>Who goes where</h2>
        <div>
          <p>In 500 random rounds with too few seats, the planner’s result was worth 5.9 % more on average than always taking the most urgent call next. In the demo both reach everyone.</p>
          <p>Commands and full tables are in the <a href={`${REPO}/blob/main/docs/EVALUATION.md`}>evaluation report</a>.</p>
        </div>
      </section>
    </article>
  );
}
