# apack consumers of object identity

**apack must migrate its permission checks before switching runtimes.** Decision 10 and row 18 can proceed
independently. No shipping handler, snapshot reader or Vue component was found to require stored data to be
the caller's original object. Eight host handlers depend on the original **input** as a key. Copying would
refuse legitimate requests. Two test handlers would also lose the link to the delivered message.
Reusing a copy on every subsequent send cannot make it the key that the caller registered before the first send.

These are apack paths at `1b6afd41079c0b685e53afa3e97e6a70fb277ae6`, relative to `packages/`.
Below, `host` means `apack-host/src`, `sdk` means `apack-sdk/src` and `features` means
`default-setup/src/features`.

## Handlers

| Site in `host/features` | What the handler looks up today | With a copy |
|---|---|---|
| `settings/be/system.ts:198,207,215` | Admin for recover, replace and reset all | Refused |
| `settings/be/system.ts:203,211` | Service for update and reset | Refused |
| `settings/be/system.ts:240` via line 142 | Admin for the `RESET_APP` event | Reset denied |
| `packs/be/system.ts:1008,1032` | Permission for `DEV_RELOAD` and `DEV_INSTALL` | Forbidden |

- **Settings.** `server/src/transport/tool-server.ts:113` and `host/packs/service-binding.ts:49` associate
  a resolver with an event. `host/features/settings/be/access.ts:10–31` uses `requests.get(event)`.
  `host/bus/bus.ts:332,721` transfers the association when the bus itself changes the object. The next copy
  at `port.ask` or `port.tell` (lines 276, 724) has no association. Keep the resolver with the individual
  delivery and resolve the current service when the handler runs, retaining the host versus pack check and
  checks for revocation and runtime replacement.
- **Development asks.** `server/src/transport/tool-server.ts:148` marks the arguments in
  `host/features/packs/be/dev-access.ts:5–13`. They pass through `host/bus/bus.ts:748,276`.
  `authorizedDevRequests.has(args)` misses the copy. Keep the permission with the individual trusted control
  request through dispatch and check it at entry alongside the environment check.

**Migration decision.** The five settings asks and two development asks will read permission from their own
trusted delivery. Convert `RESET_APP` to an ask inside the host. This conversion remains to be built.
Bind authority to the receiver, operation and individual request. Reject missing or mismatched authority even
when the arguments match a permitted request or the same source was authorised earlier. Keep the resolver and
permission outside the payload. Bind it before the bus copies the payload, including when it builds
`incomingEvent` from the arguments in `host/bus/bus.ts:746–748`. Preserve that context through queueing.
Neither an ID in the payload nor a mark on a reusable snapshot identifies a trusted delivery.

The following app expressions are pseudocode. They assume no new kernel API.

| Current expression | Read from the host adapter |
|---|---|
| `settingsRequestAdmin(args)` or `settingsRequestAdmin(event)` | `delivery.settingsAdmin()` |
| `settingsRequestAccess(args).service` | `delivery.settingsService()` |
| `isDevPackRequestAuthorized(args)` | `delivery.allowsDevPackRequest()` |

The adapter and direct tests need extra work. Application handlers should have one place to ask for access.
The migration review must show the before and after at the real call sites and verify the bus paths below.

### What the current runtime can carry

Use the `port.ask` delivery argument and the host's `deliver` wrapper in apack-state
`runtime/index.ts:115–145,218–222,713–725,916–925` and `host/index.ts:990–998,1638–1657`.
Preserve the origin.
Pass an explicit neutral delivery for unprivileged calls so they cannot inherit an enclosing permission.
A plain event or an ask without its own delivery must never gain authority from the surrounding scope.
The wrapper runs a whole step. Verify that raised events, forwarded messages and nested asks get no implicit
permission, and restore the enclosing delivery on return or throw. Work can run later outside the wrapper.

The bus sets and restores a variable around dispatch in `host/bus/delivery.ts:54–56` and
`sdk/events/delivery.ts:157–174`. In a control using those SDK helpers and both kernels at `4d5a51db`, a
subscriber queued messages in an inner delivery while handling an outer one. The inner scope returned before
the queue drained. Both kernels observed the same results.

| Queued message | Scope seen on entry |
|---|---|
| Plain event | Outer |
| Ask without a delivery | Outer |
| Ask with its own delivery | Inner |
| Ask with an explicit neutral delivery | Neutral |

In a separate control with no enclosing scope, two queued asks shared an argument object but had different
deliveries. On both kernels `prepare` saw contexts 1 then 2 and `done` saw 1 then 2. An ordinary event in
between saw neither. These controls exercise scope, without the application's permission checks.

Keep the renderer's reset request and the existing completion and failure broadcasts
(`renderer/src/runtime/settings.ts:45–46`, `host/features/settings/fe/machine.ts:352–356`). Translate the
request at the bus boundary. Start only when idle and authorised, refuse during data replacement, ignore
duplicates during reset and preserve busy and partial failure handling. Check `APP_RESET_COMPLETE` and
`APP_RESET_FAILED` without an extra reply (`host/features/settings/be/system.ts:239–315`).

### Migration checks

An outside reviewer reported four failures after copying every payload through apack's real bus. All four
passed when permission came from the existing delivery scope. The reviewer also identified five tests that
bypass the bus and need updating. Those counts have not been independently rerun here. Give direct tests
their own delivery or exercise the bus. Keep negative cases for calls with no authority.

Use `apack-host/tests/features/settings/be/system.spec.ts:159–285`,
`apack-host/tests/features/packs/be/system.spec.ts:1492–1549`,
`apack-host/tests/services/write-ownership.spec.ts:434–444,518–522` and
`server/tests/transport/tool-server.spec.ts:722`. Exercise queued requests, cancellation, revocation,
replacement of a pack runtime and repeated equal payloads with different permissions. Include a queued reset
that loses permission before dispatch.

### Comparisons inside handlers

Other handler comparisons retain their result.

- **Acknowledgements.** `features/threads/fe/chat/chat.vue:219–222` and
  `features/code/fe/canvas/canvas.vue:148–151` send the failures the component displayed.
  `features/threads/fe/state/active-chat.ts:661` and `features/code/fe/features/terminal/state.ts:559`
  use `told.includes(failure)`. Preserve each owned element through the Vue mirror and a newly built list.
  A second failure with the same message must survive acknowledgement of the first. Keep
  `default-setup/tests/features/threads/fe/send-failures.spec.ts:48–59` and
  `default-setup/tests/features/code/fe/terminal-opens-for-the-asker.spec.ts:138–151` and repeat through Vue.
- **Catalog declaration.** `host/features/application/fe/entity-opening.ts:167,229` stores the selected
  declaration. Line 120 compares it with the live catalog on lines 201, 274, 296 and 319, including the child
  read at `machine.ts:900`. For the same catalog entry the `a === b` shortcut at
  `host/features/settings/document.ts:16` can turn false. Keep the existing comparison by value on lines 17–22.
  Binding keys on lines 29–56 of `entity-opening.ts` stay outside the state. Only a token and scalar fields cross.
- **Other comparisons.** `features/threads/fe/state/shared.ts:152–153` checks for reuse within one projection.
  `sdk/fe/nav-history.ts:13` gets scalar entries from its callers. The brain's
  `features/brain/be/system.ts:245` compares against a newly constructed error or `undefined`.
  The existing plain data migration for errors is separate. No comparison to the original
  `EMPTY_FORM_DATA` or `defaultChatThread` was found. Returning those objects still requires sharing.

## Callers of `system.read`

No caller needs a substitute for a direct comparison with an outside source. Keep the identity checks in
`sdk/fe/shell.ts:94–98,154–157`. Visibility, commands and panel sizes compare one snapshot with the next.
Surface objects on both sides come from the registry. `host/bus/bus.ts:549–567,916` compares handles or
reads the current state. `host/features/application/fe/machine.ts:1290,1358,1364,1512,1543,1555,1654–1678`,
`sdk/commands/index.ts:69`, `sdk/fe/navigation.ts:61`, `sdk/fe/surface-data.ts:14` and
`renderer/src/views/WebApp.vue:136` check presence, read fields, select data or pass snapshots on.
If a new caller needs to match an outside item, compare its stable key or retain the item from the first read.

## Components

No component needs to change a comparison. The two failure lists above must still round trip.
In `renderer/src/views`, `layout/SurfacePane.vue:21`, `layout/ContributionBoundary.vue:42` and
`settings/canvas/components/SettingsEditor.vue:49` compare live registry objects or identities.
The item searches in `settings/canvas/components/GeneralSettings/Projects.vue:48,58,70,90`,
`features/threads/fe/chat/QuickPromptsPopup.vue:55` and `default-setup/src/extensions/steps/switch/form.vue:305`
use entries of the same prop or local list. Other candidates concern DOM nodes, editors, settings operations
and scalar IDs.

## Delivery tests and other consumers

The promise in `sdk/events/delivery.ts:129–134` that the handler sees the very event needs revision.
`host/fe/surface-delivery.ts:25–40` puts the source on the delivery. Two tests inspect it inside a handler.

- `apack-host/tests/fe/surface-delivery.spec.ts:32` uses `delivery.event === event`. Verify the receiver,
  asker, payload and association with this delivery, including restoration of the enclosing delivery.
- `apack-host/tests/features/application/fe/surface-reply.spec.ts:37` uses the comparison to select a reply.
  Match the exact delivery instead. Forwarding it must preserve the reply. An independently raised event,
  even with identical fields, must have none.

The other weak collections showed no dependence on caller identity across this boundary. In particular,
`host/bus/bus.ts:312,333,906` looks up the incoming observer before dispatch and
`sdk/runtime/performance.ts:118–122` associates and reads the same delivery object around the call.
The other envelope producers are `host/bus/delivery.ts:55` and `sdk/fe/navigation.ts:63`.

All 13 `Object.isFrozen` checks concern other owners. `host/fe/frontend-admission.ts:106` guards its own copy.
The rest are in `apack-cli/tests/build/compiler-native-libraries.spec.ts:195,198,199,201,203` and, under
`apack-host/tests`, `fe/declaration-binding.spec.ts:173–174`, `fe/fe-registered-lookups.spec.ts:173`,
`packs/app-sources.spec.ts:104–105` and `packs/catalog.spec.ts:165,266`. Keep their current expectations.

## How this was checked

A TypeScript 5.9.3 syntax and type scan covered all 2,904 tracked JS, TS and Vue files, including tests and
fixtures. It found 66 shipping state definitions in 55 files and 144 shipping `useState` calls. Vue language
tools supplied types for all 341 components. Parsing the scripts and template expressions separately confirmed
coverage. The two extra generated method calls were bare `add` calls in `Secrets.vue`.

| Syntax inspected | Sites | Candidates after excluding scalar operands or keys |
|---|---:|---:|
| `===`, `!==` | 12,610 | 236 |
| `==`, `!=` and switch cases | 587 | 2 |
| `includes`, `indexOf`, `lastIndexOf` | 1,192 | 34 |
| `toBe`, `toContain`, `toBeOneOf`, `equal`, `notEqual` | 8,660 | 342 |
| Calls named `has`, `get`, `set`, `add`, `delete` with a key | 4,175 | 785 |

No `Object.is` call was found. The scan also checked 2,001 collection constructors, including 27 weak maps and
10 weak sets, and 917 calls named `read`, including unrelated APIs. It kept unknown and generic operands.
We followed imports and local aliases and checked candidates against their callers. The counts are source
sites. They cannot establish what dynamically supplied code or untracked third-party packs do.

A small probe ran against the installed `@apackdev/state` release `pkg-67142686` with the real settings,
development and surface delivery helpers, minimal handlers and plain inputs. The settings ask and event,
development ask, both surface event comparisons and a separate caller-versus-readback comparison all succeeded.
Passing a single `structuredClone` of each input to the same ports or system changed all six results to false.
This isolates the identity change. It does not exercise a proposed cache or replace a run of the app suites.

[Return to the row 18 audit](audit.md)
