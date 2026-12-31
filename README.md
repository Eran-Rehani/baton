# Baton

**One window for your AI coding agents.** See what Claude Code, Codex, Antigravity and OpenCode are doing, answer them, and hand work from one to
another, on a Mac or on Linux.

![Baton](docs/images/now.png)

## Install

```sh
curl -fsSL https://raw.githubusercontent.com/MuzzyBear54/baton/main/install.sh | bash
```

Paste this line into a terminal. The same line updates Baton later, and Baton itself says when there is a new version.

| Your computer | What the line does |
|---|---|
| **Mac** with Apple silicon, macOS 14 or later | Puts `Baton.app` into the Applications folder of your home |
| **Ubuntu 22.04 or later, Debian** | Installs a package with `apt`, which asks for your password |
| **Arch, Fedora, openSUSE and other Linux** | Installs Baton for you alone, without root. If something is missing, it says which command brings it |

There is no version for Windows or for Macs with an Intel processor.

## Your first session

1. **Open Baton.** It shows which agents it has found on your computer.
2. **Get one ready**, if none is. Baton shows the command that installs it, and *Sign in* opens the agent's own sign-in. One agent is enough.
3. **Start a first session**, choose a folder, and say what should be done. When the agent wants to change something, Baton asks you first.

That is all you need. Your phone, other machines, connected accounts and schedules can wait; they are in *Settings*.
The [guide](docs/USER_GUIDE.md) explains everything, and it is also in Baton, under *Help*.

## Your accounts

- **Use your own accounts only, and share them with nobody.** The makers of the agents forbid sharing, and can close an account for it.
- **Baton has no login of its own for them.** You sign in with each agent's own program, and Baton never reads that login. It starts the programs as
  their makers publish them.
- **A subscription or an API key:** both work. Baton uses the sign-in of the agent, and an API key of your shell only after you switch that on.
- **Nothing is approved without you,** and nothing is sent, shared or deleted in a connected account without your yes.

Baton is free, open source and independent. Anthropic, OpenAI and Google have not made, approved or endorsed it. Their terms hold for what you do with
their agents, also in Baton.

## Something is wrong?

| | |
|---|---|
| **"No agent can be used here yet"** | Install one as Baton shows you, sign in once, and press *Look again* |
| **An agent is signed out** | *Sign in* on the first page opens its own sign-in |
| **macOS asks for folders again and again** | *Settings › Agents › Use all folders* |
| **The window stays empty on Linux**, mostly with NVIDIA | Start it with `baton --safe-graphics` |
| **macOS says that Baton cannot be opened** | It was loaded with a browser. Install it with the line above |

More is in the guide under [If something is wrong](docs/USER_GUIDE.md#if-something-is-wrong). Otherwise choose *Report a problem* in Baton (in the *Help* menu, on Linux
at the end of *Settings*), or [write it here](https://github.com/MuzzyBear54/baton/issues/new/choose).

## More

- [What Baton can do](docs/OVERVIEW.md), with pictures, and what it cannot
- [Who may do what](docs/SECURITY.md): agents, phones, other machines, connected accounts
- [Linux](docs/LINUX.md) · [A Mac that is always on](docs/MAC_MINI_SETUP.md) · [What is new](CHANGELOG.md)
- [Build it yourself](docs/BUILD.md) · [Architecture](docs/ARCHITECTURE.md) · [Bring it to another system](PORTING.md)

To remove Baton, put `Baton.app` into the Trash. On Linux: `sudo apt remove baton`, or `~/.local/lib/baton/install --remove`. The conversations of your
agents stay.

MIT, see [LICENSE](LICENSE).
