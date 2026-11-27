import { trackKind } from "@/db/schema";

import { TrackForm } from "./track-form";

export default function NewTrackPage() {
  return (
    <div className="flex flex-col gap-4">
      <h1 className="text-xl font-semibold">New track</h1>
      {/* Kinds come from the schema enum, passed down so the client form
          never imports server code. */}
      <TrackForm kinds={[...trackKind.enumValues]} />
    </div>
  );
}
