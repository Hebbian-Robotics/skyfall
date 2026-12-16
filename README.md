# Skyfall

This branch requires a sibling RUA checkout at `../RUA` at `556972d2b58a410336a8f5431340fa27ec4eb9ec`.
Run `pnpm install && pnpm --dir typescript-client build` there before installing Skyfall.
Use the matching RUA server.

Robot arm controls that a computer-use agent can see and press.

Some agents work by watching a screen and using the keyboard and mouse. Skyfall
gives them one page with everything needed to drive an arm: live cameras, a 3D
view of the robot, a key for every movement and a plain sentence about what each
press did. Any agent that can use a browser can use it, and so can a person.

![Skyfall with one arm and its wrist camera](docs/one-arm.png)

![Picking up a block and dropping it in a tray, in simulation](docs/demo.gif)

It runs next to a [RUA](https://github.com/Hebbian-Robotics/rua) server, which
plans and checks every movement.

## Start

You need Node 22.22 or newer, [pnpm](https://pnpm.io) and a running RUA server,
version 0.2.4.

```sh
pnpm install
pnpm build
pnpm start
```

Open the link it prints. The link holds a key that changes every time Skyfall
starts, so finding the port is not enough to send commands through it. RUA's own
port is separate, and open to local programs unless the server asks for a token.

### Use a robot on RUA Cloud

Install the [RUA CLI](https://github.com/Hebbian-Robotics/rua/blob/main/cli/README.md#install-and-run-the-cli),
sign in once and look up the robots you can use:

```sh
rua auth login
rua arms robots
```

Then start Skyfall with one of them, by ID, alias or location:

```sh
pnpm start --api-url https://api.hebbianrobotics.com --robot picker
```

Skyfall uses the CLI's saved sign-in and renews it by itself. With a single robot
you can leave out `--robot`. Each page drives one robot. To keep these choices,
copy `.env.example` to `.env`.

### No robot at hand?

Run RUA's
[simulation](https://github.com/Hebbian-Robotics/rua/blob/main/docs/simulation.md).

## Hand it to an agent

1. Clear the space around the arm and keep the power cutoff within reach.
2. Open the link in the browser the agent uses.
3. Give the agent its goal, such as "put the orange block in the tray". The page
   shows the keys.

The agent can switch the motors on and off itself. Switching them off takes each
arm back to where it was switched on first. If that fails, the page offers **Turn
off here, arm drops**.

| Keys                         | One arm, or the left one | Right arm       |
| ---------------------------- | ------------------------ | --------------- |
| Up, forward, down            | `Q` `W` `E`              | `U` `I` `O`     |
| Left, back, right            | `A` `S` `D`              | `J` `K` `L`     |
| Close, narrower, wider, open | `Z` `X` `C` `V`          | `N` `M` `,` `.` |

Hold `Shift` to turn the gripper instead of moving it. `-` and `=` change the step
size, the number keys switch cameras, and `Space` or `Escape` stops every arm.

The default step is 10 mm, 10° or 10 percentage points of gripper opening.

| Move (mm)                           | 1   | 2   | 5   | 10  | 25  | 50  | 100 |
| ----------------------------------- | --- | --- | --- | --- | --- | --- | --- |
| Turn (degrees)                      | 1   | 2   | 5   | 10  | 15  | 30  | 45  |
| Grip adjustment (percentage points) | 1   | 2   | 5   | 10  | 15  | 20  | 25  |

Tap for a single step on release. Hold a movement or turn key for 120 ms to
follow continuously. Combine keys to steer diagonally (W + D moves forward and right).
Opposite directions cancel. Release one key to continue along the remaining
axes. Release the last key to brake and hold. The interactive job keeps the arm across gestures.
Choose **Release control** to finish without turning off the motors. A single
step or rehome ends that arm's interactive job before starting its plan.
Press Space to stop. Gripper keys
always act once. Small steps can be below the arm's positioning accuracy.

Directions are the robot's own. The 3D view shows where each key takes the
gripper, because a wrist camera can show them turned around.

## Cameras

Cameras on the RUA server show up by themselves. With
[LiveKit set up](https://github.com/Hebbian-Robotics/rua/blob/main/docs/cameras.md)
they are live video. A camera that is not in the LiveKit room falls back to
snapshots and is labelled that way. Each camera keeps its number, even after it
stops sending.

**Add camera** invites a phone or laptop as another view. The server needs a
`wss://` LiveKit address that the phone can reach.

## What keeps it safe

- A held key can travel farther than one step. Repeats stop on loss of focus or a failed step.
- Each press sends one target directly. RUA can move partway toward an unreachable target. Check the video and step result before pressing again. Rehome returns to rest with motors on.
- Presses during a step are dropped, not saved up, so none of them runs later on
  a picture that has changed.
- Stop cancels the step in progress, or one still on its way to RUA. It is always
  on screen and keeps working when the robot's live state is lost. The page says
  "Stopped" only once the arm reads as still.
- An arm that stops reporting its position takes no new steps.
- A step that was cut short or ended more than 15 mm or 6° off is shown as a problem.
- Keys typed into a form never move an arm.
- The page only opens on this computer and needs the printed link. Other websites
  cannot send commands through it.

None of this replaces a person at the power cutoff. RUA does not know about the
table, other objects or people unless you configure them.

## Change it

```sh
pnpm dev     # the page on http://localhost:5173, reloading as you edit, no key
pnpm check   # lint, types, unused code and tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md).

## Request timing

When the connected RUA server requests timing, the local relay reports how
many milliseconds it took to receive response headers from that server.
Set `OTEL_SDK_DISABLED=true` in the relay's environment to opt out.
