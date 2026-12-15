import { useMutation } from "@tanstack/react-query";
import { phoneInviteSchema, ruaRequest } from "hebbian-rua";
import { PlusIcon } from "lucide-react";
import { type FormEvent, useState } from "react";
import { Button } from "@/components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "@/components/ui/dialog";
import { Field, FieldLabel } from "@/components/ui/field";
import { Input } from "@/components/ui/input";
import { SERVER_URL } from "../robot/server-url.js";
import { CopyButton } from "../ui/copy-button.js";
import { Segments } from "../ui/segments.js";
import { useCameras } from "./camera-provider.js";
import { readRoomGrant, readViewerLink } from "./feed.js";

const WAYS = [
  { value: "invite", label: "Phone or laptop" },
  { value: "room", label: "LiveKit room" },
] as const;

/** Two ways to get another LiveKit camera onto the page. */
export function AddCamera() {
  const { serverHasLiveKit } = useCameras();
  const [way, setWay] = useState<"invite" | "room">("invite");
  return (
    <Dialog>
      <DialogTrigger render={<Button variant="outline" />}>
        <PlusIcon data-icon="inline-start" />
        Add camera
      </DialogTrigger>
      <DialogContent className="sm:max-w-md">
        <DialogHeader>
          <DialogTitle>Add a camera</DialogTitle>
          <DialogDescription>
            Cameras on the RUA server show up by themselves. Use this for any
            other LiveKit camera.
          </DialogDescription>
        </DialogHeader>
        <Segments
          label="Kind of camera"
          options={WAYS}
          value={way}
          onChange={setWay}
        />
        {way === "room" ? (
          <RoomForm />
        ) : serverHasLiveKit === false ? (
          <p>
            This RUA server runs without LiveKit, so it cannot invite cameras.
            Configure LiveKit on the server, or join a room instead.
          </p>
        ) : (
          <InviteForm />
        )}
      </DialogContent>
    </Dialog>
  );
}

function ErrorText({ error }: { error: Error | string | null }) {
  if (!error) return null;
  return (
    <p role="alert" className="text-destructive">
      {error instanceof Error ? error.message : error}
    </p>
  );
}

function InviteForm() {
  const { feeds } = useCameras();
  const [place, setPlace] = useState("");
  const invite = useMutation({
    mutationFn: async (name: string) => {
      const label = name
        .trim()
        .toLowerCase()
        .replaceAll(/[\s-]+/g, "_");
      return phoneInviteSchema.parse(
        await ruaRequest(`${SERVER_URL}/media/phone-invites`, {
          method: "POST",
          headers: { "Content-Type": "application/json" },
          body: JSON.stringify({ label }),
        }),
      );
    },
  });
  if (invite.data) {
    const { camera_name, qr_code_image, url } = invite.data;
    const live = feeds.some(({ name }) => name === camera_name);
    return (
      <div className="flex gap-4">
        <img
          className="size-40 shrink-0 rounded-md border bg-white"
          src={qr_code_image}
          alt="QR code with the invite link"
        />
        <div className="grid content-start justify-items-start gap-3">
          <p>
            Scan this on a phone, or open the link on a laptop, and start
            streaming.
          </p>
          <CopyButton text={url} label="Copy link" variant="default" />
          <p role="status" className="text-muted-foreground">
            {live ? "Connected." : "Waiting for the camera to start."}
          </p>
          <Button
            variant="link"
            className="h-auto p-0"
            onClick={() => invite.reset()}
          >
            Invite another
          </Button>
        </div>
      </div>
    );
  }
  return (
    <form
      className="grid gap-4"
      onSubmit={(event) => {
        event.preventDefault();
        if (!invite.isPending) invite.mutate(place);
      }}
    >
      <Field>
        <FieldLabel htmlFor="camera-place">Where will it be?</FieldLabel>
        <Input
          id="camera-place"
          value={place}
          onChange={(event) => setPlace(event.currentTarget.value)}
          placeholder="Overhead"
          autoComplete="off"
          required
        />
      </Field>
      <ErrorText error={invite.error} />
      <Button type="submit" size="lg" disabled={invite.isPending}>
        {invite.isPending ? "Creating invite" : "Create invite"}
      </Button>
    </form>
  );
}

function RoomForm() {
  const { addedRoom, addRoom, removeRoom } = useCameras();
  const [address, setAddress] = useState("");
  const [token, setToken] = useState("");
  const [mistake, setMistake] = useState<string | null>(null);

  // A viewer link carries its token, which an agent watching the screen would
  // see. Move it to the hidden field as soon as the link is pasted.
  function readAddress(text: string): void {
    const link = readViewerLink(text);
    setAddress(link?.server_url ?? text);
    if (link) setToken(link.token);
  }

  function join(event: FormEvent<HTMLFormElement>): void {
    event.preventDefault();
    try {
      addRoom(readRoomGrant(address, token));
      setMistake(null);
    } catch (error: unknown) {
      setMistake(error instanceof Error ? error.message : String(error));
    }
  }

  if (addedRoom.status === "joined")
    return (
      <>
        <p role="status">Joined. The room's cameras are on the page.</p>
        <Button variant="outline" size="lg" onClick={removeRoom}>
          Leave room
        </Button>
      </>
    );
  const joining = addedRoom.status === "joining";
  return (
    <form className="grid gap-4" onSubmit={join}>
      <Field>
        <FieldLabel htmlFor="room-address">
          Server address or viewer link
        </FieldLabel>
        <Input
          id="room-address"
          type="url"
          value={address}
          onChange={(event) => readAddress(event.currentTarget.value)}
          placeholder="wss://your-project.livekit.cloud"
          autoComplete="off"
          required
        />
      </Field>
      <Field>
        <FieldLabel htmlFor="room-token">Token</FieldLabel>
        {/* Hidden, because an agent may be watching the screen. */}
        <Input
          id="room-token"
          type="password"
          value={token}
          onChange={(event) => setToken(event.currentTarget.value)}
          placeholder="Filled in by a viewer link"
          autoComplete="off"
        />
      </Field>
      <p className="text-muted-foreground">
        A token that can only watch is enough. Skyfall forgets it when the page
        reloads.
      </p>
      <ErrorText
        error={
          mistake ??
          (addedRoom.status === "failed"
            ? `The room is not connected. ${addedRoom.reason}`
            : null)
        }
      />
      <Button type="submit" size="lg" disabled={joining}>
        {joining ? "Joining" : "Join room"}
      </Button>
    </form>
  );
}
