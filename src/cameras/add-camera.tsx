import { useMutation } from "@tanstack/react-query";
import { PlusIcon } from "lucide-react";
import { useState } from "react";
import { Button } from "../components/ui/button";
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from "../components/ui/dialog";
import { Field, FieldLabel } from "../components/ui/field";
import { Input } from "../components/ui/input";
import { cameraClient } from "../robot/server.js";
import { CopyButton } from "../ui/copy-button.js";
import { useCameras } from "./camera-provider.js";

/** Invites a phone or laptop to be a camera in the robot's LiveKit room. */
export function AddCamera() {
  const { serverHasLiveKit } = useCameras();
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
            Use a phone or laptop as another view. Cameras on the RUA server
            show up by themselves.
          </DialogDescription>
        </DialogHeader>
        {serverHasLiveKit === false ? (
          <p>
            This RUA server runs without LiveKit, so it cannot invite cameras.
            Configure LiveKit on the server first.
          </p>
        ) : (
          <InviteForm />
        )}
      </DialogContent>
    </Dialog>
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
      return (await cameraClient()).cameraInvite(label);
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
      {invite.error && (
        <p role="alert" className="text-destructive">
          {invite.error.message}
        </p>
      )}
      <Button type="submit" size="lg" disabled={invite.isPending}>
        {invite.isPending ? "Creating invite" : "Create invite"}
      </Button>
    </form>
  );
}
