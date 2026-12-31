# Build Baton yourself

You need this only if you want to change Baton. To use it, take the line in the [README](../README.md).

## On a Mac

Apple silicon, [Bun](https://bun.sh) and Apple's Command Line Tools 26 or later (`xcode-select --install`), because the window knows the glass of macOS 26. The finished
app runs on macOS 14 and later.

```sh
git clone https://github.com/MuzzyBear54/baton
cd baton
scripts/build.sh      # dist/Baton.app, signed with a key that is made on your Mac
scripts/test.sh       # all tests, about two minutes
scripts/demo.sh       # the synthetic world of the pictures, in a browser
scripts/install.sh    # ~/Applications/Baton.app
```

With one Claude and no setup of your own nothing has to be changed. The other accounts, folders and machines in `core/config.ts`,
`core/machines/index.ts` and `core/systems.ts` are an example setup. What is left of a subscription Baton asks Claude Code and Codex itself.
[AI Quota Bar](https://github.com/MuzzyBear54/ai-quota-bar) is optional: it adds a longer history and says when a Claude login ends.

A Baton that you have built does not look for releases, so that yours is never replaced. `git pull` and the same commands bring it up to date. The line in
the README puts the released one in its place; your data stays.

## On Linux

Git, [Bun](https://bun.sh) and what [LINUX.md](LINUX.md) names for your distribution.

```sh
git clone https://github.com/MuzzyBear54/baton
baton/scripts/linux/install.sh
```

With `apt` it makes a package, and apt installs it. Everywhere else it installs Baton for you alone.

## How a release is made

A tag such as `v4.3.0` starts `.github/workflows/release.yml`. It runs all tests on a Mac and on Ubuntu, builds the app, the packages and the archives, and
lays them down as a **draft**. Its text is the part of `CHANGELOG.md` about that version. A person looks at the draft on GitHub and publishes it. From
then on Baton tells its users about it, and `install.sh` takes it.

The app in a release has no signature of Apple's. `install.sh` and Baton compare each file with the checksum of the release, and sign the app with a key that
is made on the user's own Mac, so that macOS remembers what they have allowed.
