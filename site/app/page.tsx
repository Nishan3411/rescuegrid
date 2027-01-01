import Link from "next/link";
import { Find } from "~/components/find";
import { BASE, REPO } from "~/components/repo";
import { River } from "~/components/river";
import { Seen } from "~/components/seen";
import { Sign } from "~/components/sign";
import { Story } from "~/components/story";
import { Table } from "~/components/table";

const DOES: [string, string][] = [
  ["Live twin", "the city in 3D or flat, with layers, a timeline and playback up to 600 times faster"], ["Detection review", "every candidate with its picture, its error circle and the people already counted near it"],
  ["Rescue priority", "seven visible factors, with weights the commander can change"], ["Routes", "for trucks and boats over flooded roads, with the depth along the way"],
  ["Teams", "seats, medical kits and stops, planned beside a simple method to compare"], ["Drone fleet", "lanes, battery, wind and separation, simulated before anyone approves"],
  ["Messages", "drafts to teams and shelters that need a second person too. Nothing is ever sent"], ["Reports", "as a page or PDF, from a log in which every entry seals the one before"],
];
const SEEN: [string, number][] = [["under 16", 0.007], ["16 to 32", 0.232], ["32 to 64", 0.615], ["64 and more", 0.85]];

export default function Home() {
  return (
    <>
      <Story />
      <Find />
      <River />
      <Sign />
      <section className="app-site" id="app" aria-labelledby="app-h">
        <header className="head"><h2 id="app-h">The control room.</h2><p className="lede">The map stays in the middle. What you decide next opens beside it.</p></header>
        <Table><picture><source media="(width < 640px)" srcSet={`${BASE}/app-phone.webp`} width={780} height={1688} /><img src={`${BASE}/app.webp`} width={1600} height={1000} loading="lazy" alt="The mission control page of RescueGrid. In the middle a 3D map of the flooded city with teams, drones and routes, beside it a panel with what needs a decision, and below it a timeline of the river’s height." /></picture></Table>
        <dl>{DOES.map(([name, what]) => <div key={name}><dt>{name}</dt><dd>{what}</dd></div>)}</dl>
      </section>
      <section className="limits" id="limits" aria-labelledby="limits-h">
        <div className="limits-body">
          <div>
            <h2 id="limits-h">It misses two of three people.</h2>
            <p className="lede">On real drone photographs of dry city streets, the model found 33 % of the people. The smaller they are in the picture, the fewer it finds. So RescueGrid never tells you that an area is clear.</p>
            <p>Nobody has measured it on real flood footage, because no such labelled footage was found.</p>
            <p className="after"><Link className="btn" href="/measurements/">All measurements</Link></p>
          </div>
          <figure>
            <figcaption>People found, by their height in the picture in pixels</figcaption>
            <ol>{SEEN.map(([t, v]) => <li key={t}><span>{t}</span><i style={{ "--v": v } as React.CSSProperties} /><b>{v < 0.01 ? "0.7" : Math.round(v * 100)} %</b></li>)}</ol>
            <p>2,462 people in 100 photographs of the VisDrone set, score 0.35 or higher.</p>
          </figure>
        </div>
        <Seen ranks={SEEN} />
      </section>
      <section className="run-site" id="run" aria-labelledby="run-h">
        <header className="head"><h2 id="run-h">Practise on your own computer.</h2></header>
        <div className="run-body">
          <pre tabIndex={0} aria-label="Commands to install and start RescueGrid">{`git clone ${REPO}.git
cd rescuegrid
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
.venv/bin/python scripts/fetch_model.py
(cd frontend && npm ci && npm run build)
PYTHONPATH=backend .venv/bin/python -m rescuegrid`}</pre>
          <div>
            <p>The city, the flood and the clip are in the repository. After the setup it needs no internet, no account and no graphics card.</p>
            <p>The first start makes four users and prints their passwords. Sign in as two of them, in two windows: alone you will not get far.</p>
            <p className="after"><Link className="btn go" href="/docs/">Install it</Link><a className="btn" href={`${REPO}/blob/main/README.md#limitations`}>All known limits</a></p>
          </div>
        </div>
      </section>
    </>
  );
}
