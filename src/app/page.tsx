import { redirect } from "next/navigation";

// Middleware guarantees a session here; the track list is home.
export default function Home() {
  redirect("/tracks");
}
