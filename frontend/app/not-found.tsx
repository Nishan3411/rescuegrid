import { Mark } from "@/components/icons";

export default function NotFound() {
  return <main className="boot"><Mark size={44} /><h1>There is no page here</h1><p>The address may be old or mistyped.</p><a className="btn" href="/">Go to mission control</a></main>;
}
