# Pubky Swap: an Umbrel community app store

Run a self-hosted **Lightning to on-chain swap provider** on your own node.

[Pubky Swap](https://github.com/coreyphillips/pubky-swap) advertises **submarine** (on-chain to
Lightning) and **reverse** (Lightning to on-chain) swaps at the rates you set, and facilitates them
using **your Umbrel's own LND node and Electrs**. There is no central swap server: discovery and
negotiation ride on the [Pubky](https://pubky.org) network.

> ⚠️ **Early software, not yet audited.** The swap engine is implemented and tested end-to-end on
> regtest against real LND, and every fund-touching path has regression tests that fail without
> their fix. It has **not** had a third-party security review. Atomic-swap bugs can lose funds.
> Start with small limits and only risk what you can afford to lose.
>
> You run your own swap service, independently of Synonym. You are responsible for your funds, your
> node and complying with the laws where you live. Provided “as is” under the MIT license.

## Install

The community store installs version `0.2.7` for AMD64 and ARM64. See
[the integration record](docs/DURABLE_INTEGRATION.md) for the matching Bitkit and Ring builds
and the funded regtest results.

In umbrelOS, go to the App Store, open the menu (top right), choose **Community App Stores**, and
add:

```
https://github.com/coreyphillips/pubky-swap-umbrel
```

Then install **Pubky Swap** from the Pubky store that appears.

## Update an existing installation

This development update introduces separate data directories for each Bitcoin network. Old flat
swap data requires an explicit migration into its verified network directory before startup. The
app refuses to start when it finds that data, preserving the original files for recovery.

Before updating an existing flat store, follow the [storage migration guide](docs/STORAGE_MIGRATION.md).
It covers stopping all writers, verifying the original network, making a complete private backup,
and moving the intact stores. Completed records also require migration.

After the community store has synchronized, use **Update** on the existing Pubky Swap app.
Finish active swaps first and keep a current backup of the app data. The update retains the
`/data` volume containing settings, identity, funding-wallet state, and swap recovery records.
Do not uninstall or reset the app to update it.

Reopen or reload the dashboard after the update, confirm the expected provider pubky and network,
and use **Overview > Connect**. The diagnostic report shows the installed dashboard version.

## Paykit discovery

When setting up a provider with a Pubky homeserver, choose **Publish Paykit identity** to
let wallets discover your public offer. The app registers Pubky Swap, authorizes your
routing key and delegates signing on your homeserver. **Set up later** keeps direct
connections available. Taker-only and homeserver-free setups skip this step.

Existing providers can use **Settings > Identity > Publish Paykit identity**. The running
provider checks again after a minute. Allow another 30 seconds for **Paykit discovery**
to show **published**. No restart is needed. If the homeserver is unavailable, retry
publication when it recovers.

## Electrs, Fulcrum or ElectrumX

Any of the three, and none of them is required to install. Pick yours in the app: there is a
one-click button for each of Umbrel's Electrum apps, or type in a server of your own.

The app deliberately declares no dependency on `electrs`. Fulcrum and ElectrumX both say
`implements: electrs`, and recent umbrelOS will offer them as alternatives, but an older one
refuses to install without Electrs itself. Umbrel's app network is shared, so the app reaches
whichever server you run without needing to declare it.

They do not agree on the port, which is the detail worth knowing if you set one by hand: Electrs
and ElectrumX listen on 50001, Fulcrum on 50002.

The swap engine speaks plain Electrum protocol and nothing beyond it: script history and
unspents, transaction get and broadcast, block headers, and `estimatefee`. The full HTLC engine,
reorg detection and funding-wallet test suites run green against a real Fulcrum as well as
against Electrs.

The app keeps Electrum warnings and errors in the provider log. Set `RUST_LOG=info` on the
app container to include individual Electrum connection attempts during troubleshooting.

## What the app does

A tabbed control panel that supervises the swap daemons.

**Overview** answers three things at a glance: whether the node is healthy, how much of your money
is committed, and whether anything is stuck. **Earn** holds your rates, what you have earned, your
offer rendered the way a counterparty sees it, and the buttons that stop and restart the provider.
**Swap** is the other side of the table: paste someone's pubky, get a quote, and swap your own
funds. **Activity** is every swap, yours and the ones you served. **Settings** holds your identity,
chain access, the same provider controls, the diagnostics report and the daemon's log.

Stopping is never silent about what it costs you. A stopped provider is not driving the swaps it
has already committed to, so a refund that comes due is not broadcast until you start it again. If
anything is in flight the button says exactly that, with the count, before you confirm.

Setting it up:

1. Open the app. It asks what you want to use this for **before** anything else. If you only want
   to swap your own funds, nothing is ever advertised on your behalf.
2. Load your **Pubky identity**: paste its recovery phrase, or upload its `.pkarr` recovery file.
   It has to be an identity that already exists, created in
   [Pubky Ring or pubky.app](https://pubky.app): the app signs in to your identity's homeserver
   and cannot create one, so a phrase you make up has no account behind it.
3. It loads the identity offline, then **checks your node** before anything starts, and shows you
   the pubky you just loaded so you can recognise it. A wrong passphrase does not fail; it quietly derives a different identity,
   and that screen is the only place you would notice.
4. Set your fees and limits, and share the pubky with anyone who wants to swap with you.

Your fee is `base_fee + amount x fee_ppm / 1_000_000`, with an estimated on-chain allowance
quoted on top. That allowance includes reserves and a safety margin.

### Connect Bitkit with one scan

Use a Bitkit build that supports Pubky Swap connection links, such as the matching demo APK.

Once the provider is running, **Overview > Connect** shows a QR code. Open Bitkit's scanner and
scan it to save this provider and enable Pubky Swap. If you are viewing the dashboard on the same
phone, tap **Open in Bitkit**, or use **Copy connection link** to share the connection. Authorize
your swap identity through Pubky Ring when Bitkit prompts for it, then use the Savings transfer
or supported payment flow. Both wallets need the funds or channel liquidity for that direction.

The code contains only the public provider pubky and its Bitcoin network:
`pubkyswap://connect?pubky=<52-character-pubky>&network=bitcoin`. Supported network values are
`bitcoin`, `testnet`, `signet`, and `regtest`; Umbrel's `mainnet` is encoded as `bitcoin`. The
current Bitkit integration supports mainnet and regtest swaps and must use the same network.
The code is generated locally with a bundled QR encoder and contains
no recovery phrase, macaroon, API token, or Umbrel address. The card waits for the daemon's live
identity and network before offering a connection.

### Control who can use your provider

Open **Earn > Who can swap with you** to manage provider access:

- **Open to everyone except blocked Pubkys** preserves the existing public-service default.
- **Only approved Pubkys** requires the caller to be on your approved list. An empty list
  denies all new quotes and swaps.
- The blocked list takes precedence in either mode. Each list accepts up to 256 Pubkys,
  entered one per line or separated by commas. `pubky://` prefixes are accepted.

For Bitkit, approve the owning Pubky account authorized through Ring. Activity shows this account
and the device key separately. Blocking either denies new requests.
Changes apply without restarting the provider. Existing accepted swaps keep running and remain
recoverable; a previously issued quote cannot start a new swap after that account is blocked.
An admission already past its access check may finish while the policy is saved.

The lists are stored in `/data/access-policy.json` at owner-only permissions and are readable
and editable only through the dashboard's admin access guard. Keep this file in your backups.
A separate `/data/access-policy.initialized` marker preserves this protection across identity
resets and missing or corrupt settings. Back up that marker with the policy.
If the policy becomes missing or invalid after initialization, new requests are denied until a valid
policy is saved. The dashboard validates keys with the native provider before saving.

This controls authenticated swap admission. Offers remain discoverable, and it does not block
network connections. Someone can create another Pubky to evade a block; use approved-only mode
for a private service.

### Channel purchasing

Channel purchases and incoming-payment channel creation are planned separately in
[tracking issue #84](https://github.com/coreyphillips/pubky-swap/issues/84). It covers the provider,
Umbrel, and Bitkit work, including funding and refund recovery, mainnet and regtest testing, and
the remaining requirements for replacing Blocktank. Ordinary swaps use the provider's existing liquidity.

### The advertised minimum is not always the one you set

The engine never advertises a swap smaller than ten times its on-chain allowance, because below
that the fee is most of the trade. That floor is re-priced against a live fee estimate, so at
5 sat/vB it is around 13,950 sat and at 45 sat/vB it is over 100,000. The panel shows the number
actually being advertised, and says so when your configured minimum is not it.

### Where your swap records live

`${APP_DATA_DIR}/data/networks/<network>/client/swaps` holds the records for swaps **you** took.
Each Bitcoin network has a separate provider and client store. These records hold the taker's
submarine refund key. Losing them can permanently remove your ability to refund an unsuccessful
swap. The app preserves those records, resumes any it finds still open when it starts, and says
so before you do anything that would remove them.

Delivery journals also live on the persistent volume. Keep the full `/data` directory in backups,
including `networks`, settings, and identity files. Quote checks reuse the client journals;
the engine separates them further by identity and provider. Expired read-only resources are cleaned
up when that provider is used again. Changing a provider or finishing one swap does not clear a
conversation used by another swap.

## Two things worth knowing

**Your seed never reaches a command line.** The recovery phrase is written to a file inside the
app's own data volume, readable only by the app, and the daemon is told the path rather than the
value. Anything that can read the process table on a node can read a process's arguments, so a
seed passed as one is a seed shared with every other app on the box.

**Another app on your Umbrel cannot change your settings.** Every app on an Umbrel shares one
Docker network, so any of them can reach this app's port. The guard here used to accept the whole
private range, which is every one of them: I put two of these containers on a network and had the
second POST `{"action":"clear"}` at the first, and the first app's Pubky identity was gone.

Changes are now accepted only from loopback and the gateway umbrelOS proxies through, which is not
an address another container can present as its own. Reading is deliberately left open: the status
view holds no secret, and gating it would mean that if the allow list were ever wrong you would
meet a blank page instead of the message telling you what to fix. Set `CONTROL_PLANE_ALLOW` on the
container if your setup proxies from somewhere else; the app names the address for you.

**The dashboard asks the daemon, it does not read its logs.** The provider serves a read-only
status API on loopback, and the panel calls it. Deciding whether a daemon is healthy by matching
patterns against its log output works until a message is reworded, and then fails quietly in
whichever direction happens to be wrong.

## Repository layout

```
umbrel-app-store.yml     the community store itself (id: pubky)
pubky-swap/              the app: manifest, compose file, icon
docker/                  Dockerfile and entrypoint for the published image
web/                     the control panel this image runs
  server.js              wiring: env, routes, listen, shut down
  lib/                   everything with a decision in it
  public/                the panel itself: one stylesheet, ES modules, no build step
  test/                  node --test, no dependencies
.github/workflows/       multi-arch image build, and the release guard
```

## Releasing

The app is installed straight from `main`, so `main` must never name an image that does not exist:
an Umbrel that syncs the store would try to pull it, fail, and hang on "Starting" with nothing to
explain why. `check-release.yml` enforces that by requiring the compose file to name the image by
digest, which cannot be known before the build publishes it.

So a release is three steps:

1. Merge the code, leaving `version` in `umbrel-app.yml` and the image line alone.
2. Push a tag (`v0.2.7`). `build-image.yml` uses the reviewed upstream pin in the Dockerfile, builds
   each architecture on a runner of that architecture, stitches them into one manifest list, and prints the exact
   `image:` line to use, digest included, alongside the pubky-swap commit it was built from.
3. Open a second PR bumping `version` and the image tag and digest together. That is the only
   commit that changes what Umbrel installs, and it cannot merge until the thing it names is real.

## Building locally

```bash
docker build -f docker/Dockerfile -t pubky-swap-app:dev .
```

The image compiles `swap-provider` and `swap-client` from
[pubky-swap](https://github.com/coreyphillips/pubky-swap) with `--features full,beignet,iroh`, so an
operator can point the provider at a [beignet](https://github.com/coreyphillips/beignet) daemon
instead of LND without a different image. `iroh` is the doorbell someone handed only your pubky
rings, and what lets a provider serve clients holding a scoped Pubky session rather than an
account key, which is how the mobile apps sign in. `PUBKY_SWAP_REF` selects the upstream commit.
The Dockerfile pins [`d813549`](https://github.com/coreyphillips/pubky-swap/commit/d813549b553ffe7a75448d16581c46e7f81c5776)
and uses Rust 1.95.0 with the upstream lockfile. The image also includes `swap-identity`,
an offline helper using the same recovery implementation. It prints the public key without
opening a network connection or creating a swap.

## Running the tests

```bash
cd web && npm test
```

No dependencies and no runner to install. The suite is deliberately small: it locks the handful of
behaviours where a regression would cost money or leak a secret, rather than aiming at coverage.

## License

MIT. See [LICENSE](LICENSE).

You run your own swap service, independently of Synonym. You are responsible for your funds, your
node and complying with the laws where you live. Provided “as is” under the MIT license.
