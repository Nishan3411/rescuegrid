import type { Metadata } from "next";
import { REPO } from "~/components/repo";

export const metadata: Metadata = { title: "Install", description: "Install RescueGrid, run a first exercise, reset it." };
const SET: [string, string][] = [
  ["RESCUEGRID_HOST", "Where it listens. Only this computer, unless you change it."], ["RESCUEGRID_PORT", "7550 unless you change it."], ["RESCUEGRID_DATA_DIR", "The folder with the database, uploaded clips and reports."],
  ["RESCUEGRID_ALLOWED_HOSTS", "The names it answers to, when others reach it through a proxy."], ["RESCUEGRID_SECURE_COOKIE", "Set to true behind HTTPS."],
];

export default function Docs() {
  return (
    <article className="page">
      <header><h1>Install</h1><p className="lede">You need uv, Python 3.12 and Node 24 or later. The model is a download of 36 MB, checked against a fixed fingerprint.</p></header>
      <section>
        <h2>On your computer</h2>
        <div>
          <pre tabIndex={0} aria-label="Commands to install and start">{`git clone ${REPO}.git
cd rescuegrid
uv venv --python 3.12 .venv
uv pip install -r requirements.txt
.venv/bin/python scripts/fetch_model.py
(cd frontend && npm ci && npm run build)
PYTHONPATH=backend .venv/bin/python -m rescuegrid`}</pre>
          <p>Open <code>http://127.0.0.1:7550</code>. The first start prints passwords for <code>observer</code>, <code>operator</code>, <code>commander</code> and <code>admin</code>.</p>
        </div>
      </section>
      <section>
        <h2>Your first exercise</h2>
        <div>
          <ul className="dots">
            <li>Sign in as <code>operator</code>. In Camera Feeds, scan the synthetic flight. It takes a minute or two.</li>
            <li>In Detection Review, confirm, reject or join each candidate.</li>
            <li>In Resource Allocation, make a plan and send it for approval.</li>
            <li>In a private window, sign in as <code>commander</code> and approve it in Mission Approvals.</li>
            <li>Back as <code>operator</code>, start the missions and watch them in Mission Control.</li>
          </ul>
        </div>
      </section>
      <section>
        <h2>An exercise that is already running</h2>
        <div>
          <pre tabIndex={0} aria-label="Command for a sample exercise">{`.venv/bin/python scripts/demo.py --stage busy`}</pre>
          <p>This starts a second, disposable server with people found, missions under way and messages waiting. It does not touch your own data.</p>
        </div>
      </section>
      <section>
        <h2>For other people</h2>
        <div>
          <p>Put a proxy with HTTPS in front, and set these:</p>
          <dl className="pairs">{SET.map(([a, b]) => <div key={a}><dt>{a}</dt><dd>{b}</dd></div>)}</dl>
          <p>The <a href={`${REPO}/blob/main/docs/DEPLOYMENT.md`}>deployment guide</a> covers containers, backups and accounts.</p>
        </div>
      </section>
      <section>
        <h2>What it does not do</h2>
        <div>
          <ul className="dots">
            <li>It does not fly drones, call teams or send messages. All of that is simulated.</li>
            <li>It does not predict the flood. You choose how high the river rises.</li>
            <li>It knows one city, Vadodara, in 6.0 by 6.6 km.</li>
            <li>Its flood has no flow speed, no drains and no ponds.</li>
            <li>It runs as one process for one exercise at a time.</li>
          </ul>
        </div>
      </section>
    </article>
  );
}
