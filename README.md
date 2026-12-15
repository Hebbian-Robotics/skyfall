# Skyfall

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
version 0.2.3.

```sh
pnpm install
pnpm build
pnpm start
```

Open <http://127.0.0.1:8795>. Copy `.env.example` to `.env` if your RUA server is
not on `http://127.0.0.1:8792`, or if it needs a token.

No robot at hand? Run RUA's
[simulation](https://github.com/Hebbian-Robotics/rua/blob/main/docs/simulation.md).

## Hand it to an agent

1. Clear the space around the arm and keep the power cutoff within reach.
2. Switch the motors on.
3. Select **Copy agent brief** and paste it into the agent's chat. It lists the
   keys for your robot and how to read the page.
4. Add your goal, such as "put the orange block in the tray".

| Keys                    | One arm, or the left one | Right arm       |
| ----------------------- | ------------------------ | --------------- |
| Up, forward, down       | `Q` `W` `E`              | `U` `I` `O`     |
| Left, back, right       | `A` `S` `D`              | `J` `K` `L`     |
| Close, −10%, +10%, open | `Z` `X` `C` `V`          | `N` `M` `,` `.` |

Hold `Shift` to turn the gripper instead of moving it. `-` and `=` change the step
size, the number keys switch cameras, and `Space` or `Escape` stops every arm.

Directions are the robot's own. The 3D view shows where each key takes the
gripper, because a wrist camera can show them turned around.

## Cameras

Cameras on the RUA server show up by themselves. With
[LiveKit set up](https://github.com/Hebbian-Robotics/rua/blob/main/docs/cameras.md)
they are live video. A camera that is not in the LiveKit room falls back to
snapshots and is labelled that way.

**Add camera** brings in more:

- **Phone or laptop** creates an invite for RUA's camera page. The server needs a
  `wss://` LiveKit address that the phone can reach.
- **LiveKit room** watches another room. Paste its address and a token, or a viewer
  link from [livekit-cameras](https://github.com/Hebbian-Robotics/livekit-cameras).

## What keeps it safe

- One press is one step of at most 100 mm or 45°. Holding a key does nothing more.
- RUA checks each step first. One that is out of reach does not start.
- Presses during a step are dropped, not saved up, so the arm never acts on an old
  picture.
- Stop cancels the step in progress and is always on screen.
- Keys typed into a form never move an arm.
- The page only opens on this computer, and other websites cannot send commands
  through it.

None of this replaces a person at the power cutoff. RUA does not know about the
table, other objects or people unless you configure them.

## Change it

```sh
pnpm dev     # the page on http://localhost:5173, reloading as you edit
pnpm check   # lint, types, unused code and tests
```

See [CONTRIBUTING.md](CONTRIBUTING.md).
